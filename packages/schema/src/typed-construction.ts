// @ref LLP 0019#builder-composition-and-native-bundle
import { Kind, type InputValueDefinition } from '@gqqql/ast';
import { isImplicit } from './definitions';
import type { Interface, Schema } from './model';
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

function checkInterfaces(schema: Schema): void {
  const visited = new Set<Interface>(),
    active = new Set<Interface>();
  function visit(type: Interface): void {
    if (active.has(type)) invalid('Interface inheritance contains a cycle at ' + type.name + '.');
    if (visited.has(type)) return;
    active.add(type);
    for (const name of type.interfaces) {
      const parent = schema.types.get(name);
      if (parent?.kind === Kind.InterfaceType) visit(parent);
    }

    active.delete(type);
    visited.add(type);
  }
  for (const [name, implementations] of schema.interfaceImplementations) {
    const parent = schema.types.get(name);
    if (parent?.kind !== Kind.InterfaceType) invalid(name + ' must be an interface.');
    visit(parent);
    for (const type of implementations) {
      for (const ancestor of parent.interfaces) {
        if (!type.interfaces.includes(ancestor)) {
          invalid(type.name + ' must also implement ' + ancestor + '.');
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
