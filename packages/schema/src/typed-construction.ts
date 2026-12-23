// @ref LLP 0019#builder-composition-and-native-bundle
import { Kind, type InputValueDefinition } from '@gqqql/ast';
import { isImplicit } from './definitions';
import type { Interface, Object as ObjectType, Schema } from './model';
import { isSubtype, sameType } from './validate';
import {
  acceptsConstant,
  cyclicDefaults,
  hasDirective,
  isRequired,
  uninhabitableInputs,
} from './validation-values';

function invalid(message: string): never {
  throw new TypeError('Invalid GraphQL schema: ' + message);
}

export function assertTypedSchema(
  schema: Schema,
  literalDefaults?: readonly InputValueDefinition[],
): void {
  const { query, mutation, subscription } = schema.roots;
  if (
    (mutation !== undefined && mutation === query) ||
    (subscription !== undefined && (subscription === query || subscription === mutation))
  ) {
    invalid(
      (mutation === query ? mutation : subscription) + ': root operation types must be different.',
    );
  }
  let inputs = false;
  for (const type of schema.types.values()) {
    if (isImplicit(schema, type)) continue;
    if (
      type.kind === Kind.ObjectType ||
      type.kind === Kind.InterfaceType ||
      type.kind === Kind.InputObjectType
    ) {
      if (!type.fields.length) invalid(type.name + ' must define at least one field.');
      if (type.kind === Kind.InputObjectType) inputs = true;
    }
    if (type.kind === Kind.UnionType && !type.members.length) {
      invalid(type.name + ' must define at least one union member.');
    }
    if (type.kind === Kind.EnumType && !type.values.length) {
      invalid(type.name + ' must define at least one enum value.');
    }
  }

  if (schema.interfaceImplementations.size) checkInterfaces(schema);
  if (inputs) {
    for (const type of uninhabitableInputs(schema)) {
      invalid(type.name + ' has no finite input value.');
    }
  }
  if (literalDefaults?.length) {
    for (const field of literalDefaults) {
      if (field.defaultValue !== null && !acceptsConstant(schema, field.type, field.defaultValue)) {
        invalid(inputCoordinate(schema, field) + ': incompatible defaultLiteral.');
      }
    }
    if (inputs) {
      for (const coordinate of cyclicDefaults(schema)) {
        invalid('Input defaults contain a cycle at ' + coordinate + '.');
      }
    }
  }
}

function indexAncestors(schema: Schema) {
  const owners: (ObjectType | Interface)[] = [];
  for (const type of schema.types.values()) {
    if (
      (type.kind === Kind.InterfaceType || type.kind === Kind.ObjectType) &&
      type.interfaces.length
    ) {
      owners.push(type);
    }
  }

  owners.sort((a, b) => a.interfaces.length - b.interfaces.length);
  const indexed = new Map<ObjectType | Interface, Set<string>>();
  const proven = new Set<ObjectType | Interface>();
  for (const type of owners) {
    const names = new Set(type.interfaces);
    indexed.set(type, names);
    let widest: Interface | undefined;
    for (const name of names) {
      const parent = schema.types.get(name);
      if (parent?.kind !== Kind.InterfaceType || !parent.interfaces.length) continue;
      if (!widest || parent.interfaces.length > widest.interfaces.length) widest = parent;
    }

    if (widest) {
      // NOTE(@kitten): A proven parent and its ancestors can cover the whole declaration.
      if (!proven.has(widest)) continue;

      const required = indexed.get(widest)!;
      if (required.size + 1 !== names.size) continue;

      let complete = true;
      for (const ancestor of required) {
        if (!names.has(ancestor)) {
          complete = false;
          break;
        }
      }

      if (!complete) continue;
    }
    proven.add(type);
  }

  return { indexed, proven };
}

function checkInterfaces(schema: Schema): void {
  const visited = new Set<Interface>();
  let ancestry: ReturnType<typeof indexAncestors> | undefined;
  function visit(root: Interface): void {
    if (visited.has(root)) return;
    if (!root.interfaces.length) {
      visited.add(root);
      return;
    }

    const active = new Set([root]);
    const stack = [{ type: root, index: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.index === frame.type.interfaces.length) {
        active.delete(frame.type);
        visited.add(frame.type);
        stack.pop();
        continue;
      }
      const parent = schema.types.get(frame.type.interfaces[frame.index++]);
      if (parent?.kind !== Kind.InterfaceType || visited.has(parent)) continue;
      if (active.has(parent)) {
        invalid('Interface inheritance contains a cycle at ' + parent.name + '.');
      }
      active.add(parent);
      stack.push({ type: parent, index: 0 });
    }
  }
  for (const [name, implementations] of schema.interfaceImplementations) {
    const parent = schema.types.get(name);
    if (parent?.kind !== Kind.InterfaceType) invalid(name + ' must be an interface.');
    visit(parent);
    if (parent.interfaces.length) ancestry ??= indexAncestors(schema);
    for (const type of implementations) {
      if (parent.interfaces.length && !ancestry!.proven.has(type)) {
        const names = ancestry!.indexed.get(type)!;
        for (const ancestor of ancestry!.indexed.get(parent)!) {
          if (!names.has(ancestor)) invalid(type.name + ' must also implement ' + ancestor + '.');
        }
      }

      for (const expected of parent.fields) {
        const field = type.fieldMap.get(expected.name);
        if (!field) {
          invalid(
            type.name +
              '.' +
              expected.name +
              ' must implement ' +
              parent.name +
              '.' +
              expected.name +
              '.',
          );
        }
        if (!isSubtype(schema, field.type, expected.type)) {
          invalid(type.name + '.' + field.name + ' must return an interface subtype.');
        }
        for (const argument of expected.arguments) {
          const actual = field.argumentMap.get(argument.name);
          if (!actual || !sameType(actual.type, argument.type)) {
            invalid(
              type.name +
                '.' +
                field.name +
                '(' +
                argument.name +
                ':) must preserve its interface argument type.',
            );
          }
        }

        for (const argument of field.arguments) {
          if (!expected.argumentMap.has(argument.name) && isRequired(argument)) {
            invalid(type.name + '.' + field.name + '(' + argument.name + ':) must be optional.');
          }
        }

        if (hasDirective(field, 'deprecated') && !hasDirective(expected, 'deprecated')) {
          invalid(type.name + '.' + field.name + ' must preserve interface deprecation.');
        }
      }
    }
  }
}

function inputCoordinate(schema: Schema, field: InputValueDefinition): string {
  for (const type of schema.types.values()) {
    if (type.kind === Kind.InputObjectType && type.fields.includes(field)) {
      return type.name + '.' + field.name;
    }
    if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      for (const owner of type.fields) {
        if (owner.arguments.includes(field)) {
          return type.name + '.' + owner.name + '(' + field.name + ':)';
        }
      }
    }
  }
  return field.name;
}
