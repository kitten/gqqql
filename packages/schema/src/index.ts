import * as model from './model';
import { createSchemaPointer as pointer, getField as lookupField, resolveCoordinate as resolve } from './reference';
import * as introspection from './introspection';
import { schemaForUse } from './build';

export type {
  CompositeType, Directive, Enum, Field, InputObject, InputType, Interface, NamedType,
  Object, OutputType, Schema, SourceSchema, SchemaConfig, SchemaError, TypeDefinition,
} from './model';
export { isCompositeType, isInputType, isOutputType, unwrapType } from './model';

export const inputType: typeof model.inputType = (schema, type) => model.inputType(schemaForUse(schema), type);
export const outputType: typeof model.outputType = (schema, type) => model.outputType(schemaForUse(schema), type);
export const rootType: typeof model.rootType = (schema, operation) => model.rootType(schemaForUse(schema), operation);
export const possibleTypes: typeof model.possibleTypes = (schema, name) => model.possibleTypes(schemaForUse(schema), name);
export const typesOverlap: typeof model.typesOverlap = (schema, first, second) => {
  const graph = schemaForUse(schema);
  const a = graph.types.get(first.name), b = graph.types.get(second.name);
  return model.isCompositeType(a) && model.isCompositeType(b) && model.typesOverlap(graph, a, b);
};
export const getField: typeof lookupField = (schema, type, name) => {
  const graph = schemaForUse(schema);
  const parent = type && graph.types.get(type.name);
  return model.isOutputType(parent) ? lookupField(graph, parent, name) : undefined;
};

export { typeRef } from './builtins';
export { extendSchema, schemaFromConfig, schemaFromSDL, validateSchema } from './build';
/** @internal */
export { profileSchemaFromSDL, profileSchemaFromConfig, schemaProfile, withIncrementalDirectives, withoutIncrementalDirectives } from './build';
/** @internal */
export { profileSchemaFromIntrospection } from './from-introspection';
export type { ResolvedCoordinate, SchemaPointer } from './reference';
export const createSchemaPointer: typeof pointer = (schema, root) => pointer(schemaForUse(schema), root);
export const resolveCoordinate: typeof resolve = (schema, coordinate) => resolve(schemaForUse(schema), coordinate);
export { printSchema } from './print';
export type { IntrospectionObject, IntrospectionValue } from './introspection';
export const introspectSchema: typeof introspection.introspectSchema = schema => introspection.introspectSchema(schemaForUse(schema));
export const introspectType: typeof introspection.introspectType = (schema, name) => introspection.introspectType(schemaForUse(schema), name);
export {
  schemaFromIntrospection, type IntrospectionDirective, type IntrospectionField, type IntrospectionInput,
  type IntrospectionNamedType, type IntrospectionResult, type IntrospectionTypeRef,
} from './from-introspection';
export { schemaValidationRules, type SchemaValidationRule } from './validate';
