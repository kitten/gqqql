import { Kind, type ConstValue, type Directive as DirectiveUse, type DirectiveDefinition, type TypeSystemDefinition } from '@gqqql/ast';
import { builtinDirectives } from './builtins';
import { unwrapType, type NamedType, type Schema } from './model';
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

function* directiveSites(node: TypeSystemDefinition, childrenFirst = false): Iterable<{
  readonly directives: readonly DirectiveUse<ConstValue>[];
  readonly location: string;
  readonly coordinate?: string;
}> {
  const coordinate = node.kind === Kind.Schema ? undefined
    : node.kind === Kind.DirectiveDefinition ? '@' + node.name : node.name;
  const own = node.directives.length && { directives: node.directives, location: locations[node.kind], coordinate };
  if (own && !childrenFirst) yield own;
  switch (node.kind) {
    case Kind.DirectiveDefinition:
      for (const arg of node.arguments) {
        if (arg.directives.length) yield { directives: arg.directives, location: 'ARGUMENT_DEFINITION', coordinate: coordinate + '(' + arg.name + ':)' };
      }
      break;
    case Kind.ObjectType:
    case Kind.InterfaceType:
      for (const field of node.fields) {
        if (!field.directives.length && !field.arguments.length) continue;
        const member = node.name + '.' + field.name;
        const site = field.directives.length && { directives: field.directives, location: 'FIELD_DEFINITION', coordinate: member };
        if (site && !childrenFirst) yield site;
        for (const arg of field.arguments) {
          if (arg.directives.length) yield { directives: arg.directives, location: 'ARGUMENT_DEFINITION', coordinate: member + '(' + arg.name + ':)' };
        }
        if (site && childrenFirst) yield site;
      }
      break;
    case Kind.EnumType:
      for (const value of node.values) {
        if (value.directives.length) yield { directives: value.directives, location: 'ENUM_VALUE', coordinate: node.name + '.' + value.name };
      }
      break;
    case Kind.InputObjectType:
      for (const field of node.fields) {
        if (field.directives.length) yield { directives: field.directives, location: 'INPUT_FIELD_DEFINITION', coordinate: node.name + '.' + field.name };
      }
      break;
  }
  if (own && childrenFirst) yield own;
}

export function* schemaDirectiveSites(schema: Schema) {
  for (const node of schema.source.definitions) yield* directiveSites(node);
}

export function directiveArgumentsFit(schema: Schema, use: DirectiveUse<ConstValue>): boolean {
  const definition = schema.directives.get(use.name);
  if (!definition) return true;
  const supplied = new Set<string>();
  for (const arg of use.arguments) {
    const expected = definition.argumentMap.get(arg.name);
    if (!expected || supplied.has(arg.name) || !acceptsConstant(schema, expected.type, arg.value)) return false;
    supplied.add(arg.name);
  }
  return definition.arguments.every(arg => supplied.has(arg.name) || !isRequired(arg));
}

type Definition = NamedType | DirectiveDefinition;

export function* appliedNames(node: TypeSystemDefinition, childrenFirst = false): Iterable<string> {
  for (const site of directiveSites(node, childrenFirst)) {
    for (const use of site.directives) yield use.name;
  }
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
  const definitions = new Map<string, DirectiveDefinition>();
  if (includeExtensions) {
    for (const [name, node] of schema.directives) definitions.set(name, node);
  } else {
    for (const node of schema.source.definitions) {
      if (node.kind === Kind.DirectiveDefinition && !node.extension && !definitions.has(node.name)) {
        definitions.set(node.name, node);
      }
    }
    for (const node of builtinDirectives) {
      if (!definitions.has(node.name)) definitions.set(node.name, node);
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
