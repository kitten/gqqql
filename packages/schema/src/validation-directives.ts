import { Kind, type ConstValue, type Directive as DirectiveUse, type DirectiveDefinition, type TypeSystemDefinition } from '@gqqql/ast';
import { standardDirectives } from './definitions';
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

type Visitor = (directives: readonly DirectiveUse<ConstValue>[], location: string, member?: string, argument?: string) => boolean;

export function siteCoordinate(node: TypeSystemDefinition, member?: string, argument?: string): string | undefined {
  if (node.kind === Kind.Schema) return;
  const owner = node.kind === Kind.DirectiveDefinition ? '@' + node.name : node.name;
  const coordinate = member === undefined ? owner : owner + '.' + member;
  return argument === undefined ? coordinate : coordinate + '(' + argument + ':)';
}

export function visitDirectives(node: TypeSystemDefinition, visit: Visitor, childFirst = false): boolean {
  if (!childFirst && node.directives.length && visit(node.directives, locations[node.kind])) return true;
  switch (node.kind) {
    case Kind.DirectiveDefinition:
      for (const arg of node.arguments) {
        if (arg.directives.length && visit(arg.directives, 'ARGUMENT_DEFINITION', undefined, arg.name)) return true;
      }
      break;
    case Kind.ObjectType:
    case Kind.InterfaceType:
      for (const field of node.fields) {
        if (!childFirst && field.directives.length && visit(field.directives, 'FIELD_DEFINITION', field.name)) return true;
        for (const arg of field.arguments) {
          if (arg.directives.length && visit(arg.directives, 'ARGUMENT_DEFINITION', field.name, arg.name)) return true;
        }
        if (childFirst && field.directives.length && visit(field.directives, 'FIELD_DEFINITION', field.name)) return true;
      }
      break;
    case Kind.EnumType:
      for (const value of node.values) {
        if (value.directives.length && visit(value.directives, 'ENUM_VALUE', value.name)) return true;
      }
      break;
    case Kind.InputObjectType:
      for (const field of node.fields) {
        if (field.directives.length && visit(field.directives, 'INPUT_FIELD_DEFINITION', field.name)) return true;
      }
      break;
  }
  return childFirst && node.directives.length > 0 && visit(node.directives, locations[node.kind]);
}

export function directiveArgumentsFit(schema: Schema, definition: Directive, use: DirectiveUse<ConstValue>): boolean {
  const supplied = use.arguments.length > 1 ? new Set<string>() : undefined;
  for (const arg of use.arguments) {
    const expected = definition.argumentMap.get(arg.name);
    if (!expected || supplied?.has(arg.name) || !acceptsConstant(schema, expected.type, arg.value)) return false;
    supplied?.add(arg.name);
  }
  for (const arg of definition.arguments) {
    if (isRequired(arg) && !(supplied ? supplied.has(arg.name) : use.arguments[0]?.name === arg.name)) return false;
  }
  return true;
}

type Definition = NamedType | DirectiveDefinition;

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

export function directiveReachability(schema: Schema, declarations?: readonly TypeSystemDefinition[]) {
  let definitions: ReadonlyMap<string, DirectiveDefinition> = schema.directives;
  if (declarations) {
    const declared = new Map<string, DirectiveDefinition>();
    definitions = declared;
    for (const node of declarations) {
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
    visitDirectives(node, uses => {
      for (const use of uses) {
        const directive = definitions.get(use.name);
        if (directive) edges.push(directive);
      }
      return false;
    });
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
