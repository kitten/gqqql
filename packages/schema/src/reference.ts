// @ref LLP 0007#schema-pointer
import { Kind, type OperationKind, type SchemaCoordinate } from '@gqqql/ast';
import { metaFields } from './builtins';
import {
  isCompositeType,
  nameIndex,
  outputType,
  rootType,
  type Directive,
  type Field,
  type NamedType,
  type OutputType,
  type Schema,
  type SchemaError,
} from './model';

const [typename, schemaField, typeField] = metaFields.map(field => ({
  ...field,
  argumentMap: nameIndex(field.arguments),
}));

export function getField(
  schema: Schema,
  type: OutputType | undefined,
  name: string,
): Field | undefined {
  if (!isCompositeType(type)) return undefined;
  if (name === '__typename') return typename;
  if ((name === '__schema' || name === '__type') && type === rootType(schema, 'query')) {
    return name === '__schema' ? schemaField : typeField;
  }
  if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
    return type.fieldMap.get(name);
  }
  return undefined;
}

/** A cursor that tracks the current output type through field selections and type conditions. */
export interface SchemaPointer {
  readonly current: OutputType | undefined;
  selectField(name: string): Field | undefined;
  selectCondition(name: string | null): OutputType | undefined;
  leave(): OutputType | undefined;
}

const cursorTypes = new WeakMap<Schema, WeakMap<Field, OutputType | undefined>>();

export function createSchemaPointer(
  schema: Schema,
  root: OperationKind | string | { readonly typeCondition: string },
): SchemaPointer {
  const stack: (OutputType | undefined)[] = [];
  let types = cursorTypes.get(schema);
  if (!types) cursorTypes.set(schema, (types = new WeakMap()));
  const transitions = types;
  const condition = (name: string) => {
    const type = schema.types.get(name);
    return isCompositeType(type) ? type : undefined;
  };
  let current: OutputType | undefined =
    typeof root !== 'string'
      ? condition(root.typeCondition)
      : root === 'query' || root === 'mutation' || root === 'subscription'
        ? rootType(schema, root)
        : condition(root);

  return {
    get current() {
      return current;
    },
    selectField(name) {
      const field = getField(schema, current, name);
      stack.push(current);
      if (field) {
        current = transitions.get(field);
        if (current === undefined && !transitions.has(field)) {
          current = outputType(schema, field.type);
          transitions.set(field, current);
        }
      } else current = undefined;
      return field;
    },
    selectCondition(name) {
      stack.push(current);
      current = name === null ? current : condition(name);
      return current;
    },
    leave() {
      if (stack.length) current = stack.pop();
      return current;
    },
  };
}

type Resolution<K extends string, T> = {
  readonly kind: K;
  readonly path: readonly string[];
  readonly value: T;
};
type Input = import('@gqqql/ast').InputValueDefinition;
type EnumValue = import('@gqqql/ast').EnumValueDefinition;
/** A schema element identified by a coordinate, with its kind and path. */
export type ResolvedCoordinate =
  | Resolution<'type', NamedType>
  | Resolution<'field', Field>
  | Resolution<'enumValue', EnumValue>
  | Resolution<'inputField' | 'argument' | 'directiveArgument', Input>
  | Resolution<'directive', Directive>;

function result<K extends string, T>(
  kind: K,
  value: T | undefined,
  ...path: string[]
): Resolution<K, T> | null {
  return value === undefined ? null : { kind, value, path };
}

function missing(name: string, kind: string): never {
  const error: SchemaError = {
    code: 'coordinateMissingContainer',
    message: 'No ' + kind + ' named ' + name + ' exists in this schema.',
  };
  throw error;
}

function invalidKind(name: string): never {
  const error: SchemaError = {
    code: 'coordinateContainerKind',
    message: name + ' cannot contain the referenced schema element.',
  };
  throw error;
}

export function resolveCoordinate(
  schema: Schema,
  coordinate: SchemaCoordinate,
): ResolvedCoordinate | null {
  if (typeof coordinate === 'string') {
    throw new TypeError(
      'resolveCoordinate requires a parsed coordinate. Use parseSchemaCoordinate first.',
    );
  }
  switch (coordinate.kind) {
    case Kind.TypeCoordinate:
      return result('type', schema.types.get(coordinate.name), coordinate.name);
    case Kind.DirectiveCoordinate:
      return result('directive', schema.directives.get(coordinate.name), coordinate.name);
    case Kind.DirectiveArgumentCoordinate: {
      const directive =
        schema.directives.get(coordinate.name) ?? missing(coordinate.name, 'directive');
      return result(
        'directiveArgument',
        directive.argumentMap.get(coordinate.argument),
        coordinate.name,
        coordinate.argument,
      );
    }
    case Kind.MemberCoordinate:
    case Kind.ArgumentCoordinate: {
      const { type: name, member } = coordinate;
      const type = schema.types.get(name) ?? missing(name, 'type');
      if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
        const field = type.fieldMap.get(member);
        if (coordinate.kind === Kind.MemberCoordinate) return result('field', field, name, member);
        if (!field) return missing(name + '.' + member, 'field');
        return result(
          'argument',
          field.argumentMap.get(coordinate.argument),
          name,
          member,
          coordinate.argument,
        );
      }
      if (coordinate.kind === Kind.MemberCoordinate) {
        if (type.kind === Kind.EnumType) {
          return result('enumValue', type.valueMap.get(member), name, member);
        }
        if (type.kind === Kind.InputObjectType) {
          return result('inputField', type.fieldMap.get(member), name, member);
        }
      }
      return invalidKind(name);
    }
  }
}
