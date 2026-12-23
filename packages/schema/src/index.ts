import * as model from './model';
import {
  createSchemaPointer as pointer,
  getField as lookupField,
  resolveCoordinate as resolve,
} from './reference';
import * as introspection from './introspection';
import { schemaForUse } from './build';

export type {
  CompositeType,
  Directive,
  Enum,
  Field,
  InputObject,
  InputType,
  Interface,
  NamedType,
  Object as ObjectType,
  FieldPolicy,
  OutputType,
  Schema,
  SourceSchema,
  SchemaConfig,
  SchemaError,
  TypeDefinition,
} from './model';
export { isCompositeType, isInputType, isOutputType, unwrapType } from './model';

/** Looks up the named input type beneath any list or non-null wrappers. */
export const inputType: typeof model.inputType = (schema, type) =>
  model.inputType(schemaForUse(schema), type);
/** Looks up the named output type beneath any list or non-null wrappers. */
export const outputType: typeof model.outputType = (schema, type) =>
  model.outputType(schemaForUse(schema), type);
/** Looks up the root object for an operation kind. */
export const rootType: typeof model.rootType = (schema, operation) =>
  model.rootType(schemaForUse(schema), operation);
/** Lists the concrete object types a named type can represent. */
export const possibleTypes: typeof model.possibleTypes = (schema, name) =>
  model.possibleTypes(schemaForUse(schema), name);
/** Checks whether two composite types are identical or share a possible object type. */
export const typesOverlap: typeof model.typesOverlap = (schema, first, second) => {
  const graph = schemaForUse(schema);
  const a = graph.types.get(first.name),
    b = graph.types.get(second.name);
  return model.isCompositeType(a) && model.isCompositeType(b) && model.typesOverlap(graph, a, b);
};
/** Looks up a field on a parent type, including applicable GraphQL meta-fields. */
export const getField: typeof lookupField = (schema, type, name) => {
  const graph = schemaForUse(schema);
  const parent = type && graph.types.get(type.name);
  return model.isOutputType(parent) ? lookupField(graph, parent, name) : undefined;
};

export { typeRef } from './builtins';
export { extendSchema, schemaFromConfig, schemaFromSDL, validateSchema } from './build';
export type { ResolvedCoordinate, SchemaPointer } from './reference';
/** Starts a schema traversal at an operation root or type condition. */
export const createSchemaPointer: typeof pointer = (schema, root) =>
  pointer(schemaForUse(schema), root);
/** Resolves a coordinate to a schema element or `null` and throws for an invalid container. */
export const resolveCoordinate: typeof resolve = (schema, coordinate) =>
  resolve(schemaForUse(schema), coordinate);
export { printSchema } from './print';
export type { IntrospectionOptions } from './introspection';
/** Builds an introspection result with the requested schema details. */
export const materializeIntrospection: typeof introspection.materializeIntrospection = (
  schema,
  options,
) => introspection.materializeIntrospection(schemaForUse(schema), options);
export {
  schemaFromIntrospection,
  type IntrospectionDirective,
  type IntrospectionField,
  type IntrospectionInput,
  type IntrospectionNamedType,
  type IntrospectionResult,
  type IntrospectionTypeRef,
} from './from-introspection';
export { schemaValidationRules, type SchemaValidationRule } from './validate';
