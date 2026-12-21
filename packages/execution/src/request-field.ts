// @ref LLP 0009#field-plans
import { Kind } from '@gqqql/ast';
import {
  unwrapType,
  type Field as SchemaField,
  type Object as ObjectType,
  type Schema,
} from '@gqqql/schema/internal';
import type { FieldPlan } from './plan';

export type FieldShape = Pick<FieldPlan, 'namedReturnType' | 'coordinate' | 'nullable'>;
type TypeFields = WeakMap<ObjectType, WeakMap<SchemaField, FieldShape>>;
const shapesBySchema = new WeakMap<Schema, TypeFields>();

export function fieldShapes(schema: Schema, type: ObjectType): WeakMap<SchemaField, FieldShape> {
  let types = shapesBySchema.get(schema);
  if (!types) shapesBySchema.set(schema, (types = new WeakMap()));
  let fields = types.get(type);
  if (!fields) types.set(type, (fields = new WeakMap()));
  return fields;
}

export function fieldShape(
  cache: WeakMap<SchemaField, FieldShape>,
  schema: Schema,
  type: ObjectType,
  definition: SchemaField,
): FieldShape {
  let shape = cache.get(definition);
  if (!shape) {
    cache.set(
      definition,
      (shape = {
        namedReturnType: schema.types.get(unwrapType(definition.type)),
        coordinate: definition.name.startsWith('__')
          ? undefined
          : type.name + '.' + definition.name,
        nullable: definition.type.kind !== Kind.NonNullType,
      }),
    );
  }
  return shape;
}
