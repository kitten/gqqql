import { Kind, type ConstValue, type Directive as DirectiveUse, type DirectiveDefinition, type TypeSystemDefinition } from '@gqqql/ast';
import { declarations, declarationSites, standardDirectives } from './definitions';
import { unwrapType, type Directive, type NamedType, type Schema } from './model';
import { acceptsConstant, isRequired } from './validation-values';

const locations = {
  [Kind.Schema]: 'SCHEMA',
  [Kind.ScalarType]: 'SCALAR',
  [Kind.ObjectType]: 'OBJECT',
  [Kind.InterfaceType]: 'INTERFACE',
  [Kind.UnionType]: 'UNION',
  [Kind.EnumType]: 'ENUM',
  [Kind.InputObjectType]: 'INPUT_OBJECT',
  [Kind.DirectiveDefinition]: 'DIRECTIVE_DEFINITION',
} as const;

export interface DirectiveSite {
  readonly directives: readonly DirectiveUse<ConstValue>[];
  readonly location: string;
  readonly node: TypeSystemDefinition;
  readonly member?: string;
  readonly argument?: string;
}

export function siteCoordinate({ node, member, argument }: DirectiveSite): string | undefined {
  if (node.kind === Kind.Schema) return;
  const owner = node.kind === Kind.DirectiveDefinition ? '@' + node.name : node.name;
  const coordinate = member === undefined ? owner : owner + '.' + member;
  return argument === undefined ? coordinate : coordinate + '(' + argument + ':)';
}

function* memberSites(node: TypeSystemDefinition, childFirst = false): Iterable<DirectiveSite> {
  switch (node.kind) {
    case Kind.DirectiveDefinition:
      for (const arg of node.arguments) {
        if (arg.directives.length) yield { directives: arg.directives, location: 'ARGUMENT_DEFINITION', node, argument: arg.name };
      }
      break;
    case Kind.ObjectType:
    case Kind.InterfaceType:
      for (const field of node.fields) {
        if (!field.directives.length && !field.arguments.length) continue;
        const site = field.directives.length && { directives: field.directives, location: 'FIELD_DEFINITION', node, member: field.name };
        if (!childFirst && site) yield site;
        for (const arg of field.arguments) {
          if (arg.directives.length) yield { directives: arg.directives, location: 'ARGUMENT_DEFINITION', node, member: field.name, argument: arg.name };
        }
        if (childFirst && site) yield site;
      }
      break;
    case Kind.EnumType:
      for (const value of node.values) {
        if (value.directives.length) yield { directives: value.directives, location: 'ENUM_VALUE', node, member: value.name };
      }
      break;
    case Kind.InputObjectType:
      for (const field of node.fields) {
        if (field.directives.length) yield { directives: field.directives, location: 'INPUT_FIELD_DEFINITION', node, member: field.name };
      }
      break;
  }
}

export function* schemaDirectiveSites(schema: Schema) {
  for (const node of declarationSites(schema)) {
    if (node.directives.length) yield { directives: node.directives, location: locations[node.kind], node };
    yield* memberSites(node);
  }
}

export function directiveArgumentsFit(schema: Schema, definition: Directive, use: DirectiveUse<ConstValue>): boolean {
  const supplied = new Set<string>();
  for (const arg of use.arguments) {
    const expected = definition.argumentMap.get(arg.name);
    if (!expected || supplied.has(arg.name) || !acceptsConstant(schema, expected.type, arg.value)) return false;
    supplied.add(arg.name);
  }
  return definition.arguments.every(arg => supplied.has(arg.name) || !isRequired(arg));
}

type Definition = NamedType | DirectiveDefinition;

export function* appliedNames(node: TypeSystemDefinition): IterableIterator<string> {
  for (const site of memberSites(node, true)) for (const use of site.directives) yield use.name;
  for (const use of node.directives) yield use.name;
}

function* referencedTypes(node: Definition): Iterable<string> {
  switch (node.kind) {
    case Kind.DirectiveDefinition:
      for (const arg of node.arguments) yield unwrapType(arg.type);
      break;
    case Kind.ObjectType:
    case Kind.InterfaceType:
      yield* node.interfaces;
      for (const field of node.fields) {
        yield unwrapType(field.type);
        for (const arg of field.arguments) yield unwrapType(arg.type);
      }
      break;
    case Kind.InputObjectType:
      for (const field of node.fields) yield unwrapType(field.type);
      break;
    case Kind.UnionType:
      yield* node.members;
      break;
  }
}

export function directiveReachability(schema: Schema, includeExtensions: boolean) {
  let definitions: ReadonlyMap<string, DirectiveDefinition> = schema.directives;
  if (!includeExtensions) {
    const declared = new Map<string, DirectiveDefinition>();
    definitions = declared;
    for (const node of declarations(schema)) {
      if (node.kind === Kind.DirectiveDefinition && !definitions.has(node.name)) {
        declared.set(node.name, node);
      }
    }
    for (const [name, node] of standardDirectives) {
      if (schema.directives.has(name) && !definitions.has(name)) declared.set(name, node);
    }
  }
  const adjacency = new Map<Definition, readonly Definition[]>();
  function references(node: Definition): readonly Definition[] {
    const cached = adjacency.get(node);
    if (cached) return cached;
    const edges: Definition[] = [];
    for (const name of appliedNames(node)) {
      const directive = definitions.get(name);
      if (directive) edges.push(directive);
    }
    for (const name of referencedTypes(node)) {
      const type = schema.types.get(name);
      if (type) edges.push(type);
    }
    adjacency.set(node, edges);
    return edges;
  }

  return (from: string, to: string, excludeDirect: boolean): boolean => {
    const source = definitions.get(from);
    const target = definitions.get(to);
    if (!source || !target) return false;
    const queue = references(source).filter(node => !excludeDirect || node !== target);
    const seen = new Set<Definition>(queue);
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i];
      if (node === target) return true;
      for (const edge of references(node)) {
        if (!seen.has(edge)) {
          seen.add(edge);
          queue.push(edge);
        }
      }
    }
    return false;
  };
}
