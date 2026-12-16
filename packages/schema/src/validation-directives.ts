import {
  Kind,
  type ConstValue,
  type Directive as DirectiveUse,
  type DirectiveDefinition,
  type TypeSystemDefinition,
} from '@gqqql/ast';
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

type Visitor = (
  directives: readonly DirectiveUse<ConstValue>[],
  location: string,
  member?: string,
  argument?: string,
) => boolean;

export function siteCoordinate(
  node: TypeSystemDefinition,
  member?: string,
  argument?: string,
): string | undefined {
  if (node.kind === Kind.Schema) return;
  const owner = node.kind === Kind.DirectiveDefinition ? '@' + node.name : node.name;
  const coordinate = member === undefined ? owner : owner + '.' + member;
  return argument === undefined ? coordinate : coordinate + '(' + argument + ':)';
}

export function visitDirectives(
  node: TypeSystemDefinition,
  visit: Visitor,
  childFirst = false,
): boolean {
  if (!childFirst && node.directives.length && visit(node.directives, locations[node.kind])) {
    return true;
  }
  switch (node.kind) {
    case Kind.DirectiveDefinition:
      for (const arg of node.arguments) {
        if (
          arg.directives.length &&
          visit(arg.directives, 'ARGUMENT_DEFINITION', undefined, arg.name)
        ) {
          return true;
        }
      }
      break;
    case Kind.ObjectType:
    case Kind.InterfaceType:
      for (const field of node.fields) {
        if (
          !childFirst &&
          field.directives.length &&
          visit(field.directives, 'FIELD_DEFINITION', field.name)
        ) {
          return true;
        }
        for (const arg of field.arguments) {
          if (
            arg.directives.length &&
            visit(arg.directives, 'ARGUMENT_DEFINITION', field.name, arg.name)
          ) {
            return true;
          }
        }
        if (
          childFirst &&
          field.directives.length &&
          visit(field.directives, 'FIELD_DEFINITION', field.name)
        ) {
          return true;
        }
      }
      break;
    case Kind.EnumType:
      for (const value of node.values) {
        if (value.directives.length && visit(value.directives, 'ENUM_VALUE', value.name)) {
          return true;
        }
      }
      break;
    case Kind.InputObjectType:
      for (const field of node.fields) {
        if (
          field.directives.length &&
          visit(field.directives, 'INPUT_FIELD_DEFINITION', field.name)
        ) {
          return true;
        }
      }
      break;
  }
  return childFirst && node.directives.length > 0 && visit(node.directives, locations[node.kind]);
}

export function directiveArgumentsFit(
  schema: Schema,
  definition: Directive,
  use: DirectiveUse<ConstValue>,
): boolean {
  const supplied = use.arguments.length > 1 ? new Set<string>() : undefined;
  for (const arg of use.arguments) {
    const expected = definition.argumentMap.get(arg.name);
    if (
      !expected ||
      supplied?.has(arg.name) ||
      !acceptsConstant(schema, expected.type, arg.value)
    ) {
      return false;
    }
    supplied?.add(arg.name);
  }

  for (const arg of definition.arguments) {
    if (
      isRequired(arg) &&
      !(supplied ? supplied.has(arg.name) : use.arguments[0]?.name === arg.name)
    ) {
      return false;
    }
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

export function directiveCycles(schema: Schema, declarations?: readonly TypeSystemDefinition[]) {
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
  function references(node: Definition): readonly Definition[] {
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
    return edges;
  }

  // NOTE(@kitten): An extension already supplies the forward edge.
  type Vertex = { index: number; low: number; component?: number };
  type Frame = { vertex: Vertex; edges: readonly Definition[]; next: number };
  const vertices = new Map<Definition, Vertex>();
  const active: Vertex[] = [];
  const stack: Frame[] = [];

  function enter(node: Definition) {
    const vertex: Vertex = { index: vertices.size, low: vertices.size };
    vertices.set(node, vertex);
    active.push(vertex);
    stack.push({ vertex, edges: references(node), next: 0 });
  }

  function component(node: Definition) {
    if (!vertices.has(node)) enter(node);
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const vertex = frame.vertex;
      if (frame.next < frame.edges.length) {
        const edge = frame.edges[frame.next++];
        const child = vertices.get(edge);
        if (!child) enter(edge);
        else if (child.component === undefined) vertex.low = Math.min(vertex.low, child.index);
        continue;
      }
      stack.pop();
      if (vertex.low === vertex.index) {
        const id = active[active.length - 1] === vertex ? -1 : vertex.index;
        let member: Vertex;
        do {
          member = active.pop()!;
          member.component = id;
        } while (member !== vertex);
      } else {
        const parent = stack[stack.length - 1].vertex;
        parent.low = Math.min(parent.low, vertex.low);
      }
    }
    return vertices.get(node)!.component!;
  }

  return (name: string, applied?: string): boolean => {
    const node = definitions.get(name);
    if (!node) return false;

    const id = component(node);
    if (id === -1 || applied === undefined) return id !== -1;

    const target = definitions.get(applied);
    return !!target && vertices.get(target)?.component === id;
  };
}
