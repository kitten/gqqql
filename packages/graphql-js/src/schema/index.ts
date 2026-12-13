import { Kind, type SchemaDocument, type TypeSystemDefinition } from '@gqqql/ast';
import {
  extendSchema as extendNativeSchema, introspectSchema, printSchema as printNativeSchema,
  schemaFromIntrospection, schemaFromSDL, validateSchema as validateNativeSchema,
  type IntrospectionObject, type IntrospectionResult, type IntrospectionValue,
} from '@gqqql/schema';
import { Source, toNativeDocument, type DocumentNode } from '../language/index';
import { rethrowSyntaxError } from '../language/syntax';
import { fromErrorRecord, GraphQLError } from '../error';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { GraphQLSchema, selectDirectives, toNativeSchema, wrapExtendedSchema, wrapSchema } from './schema';
import { specifiedDirectives } from './builtins';

export {
  GraphQLSchema, isSchema, toNativeSchema, wrapSchema, doTypesOverlap, type GraphQLSchemaConfig, type TypeMap,
} from './schema';
export {
  DirectiveLocation, GraphQLDirective, GraphQLEnumType, GraphQLInputObjectType, GraphQLInterfaceType,
  GraphQLList, GraphQLNonNull, GraphQLObjectType, GraphQLScalarType, GraphQLUnionType, getNamedType, getNullableType,
  isAbstractType, isCompositeType, isDirective, isEnumType, isInputObjectType, isInputType, isInterfaceType,
  isIntrospectionType, isLeafType, isListType, isNamedType, isNonNullType, isNullableType, isObjectType, isOutputType,
  isScalarType, isType, isUnionType, isWrappingType,
} from './types';
export type {
  Extensions, GraphQLAbstractType, GraphQLArgument, GraphQLArgumentConfig, GraphQLCompositeType, GraphQLDefaultInput,
  GraphQLDirectiveConfig, GraphQLEnumTypeConfig, GraphQLEnumValue, GraphQLEnumValueConfig, GraphQLEnumValueConfigMap,
  GraphQLField, GraphQLFieldConfig, GraphQLFieldConfigArgumentMap, GraphQLFieldConfigMap, GraphQLFieldMap,
  GraphQLInputField, GraphQLInputFieldConfig, GraphQLInputFieldConfigMap, GraphQLInputFieldMap, GraphQLInputObjectTypeConfig,
  GraphQLInputType, GraphQLInterfaceTypeConfig, GraphQLLeafType, GraphQLNamedInputType,
  GraphQLNamedOutputType, GraphQLNamedType, GraphQLNullableInputType, GraphQLNullableOutputType, GraphQLNullableType,
  GraphQLObjectTypeConfig, GraphQLOutputType, GraphQLScalarInputLiteralCoercer,
  GraphQLScalarInputValueCoercer, GraphQLScalarLiteralParser, GraphQLScalarOutputValueCoercer, GraphQLScalarSerializer,
  GraphQLScalarTypeConfig, GraphQLScalarValueParser, GraphQLScalarValueToLiteral, GraphQLType,
  GraphQLUnionTypeConfig, GraphQLWrappingType, Thunk, ThunkObjMap, ThunkReadonlyArray,
} from './types';
export type { GraphQLFieldResolver, GraphQLIsTypeOfFn, GraphQLResolveInfo, GraphQLTypeResolver, ResponsePath } from '../execution';
export { scalarHooks } from './scalar-hooks';
export {
  DEFAULT_DEPRECATION_REASON, GraphQLBoolean, GraphQLDeprecatedDirective, GraphQLFloat, GraphQLID, GraphQLIncludeDirective,
  GraphQLInt, GraphQLOneOfDirective, GraphQLSkipDirective, GraphQLSpecifiedByDirective, GraphQLString, isSpecifiedDirective,
  isSpecifiedScalarType, specifiedDirectives, specifiedScalarTypes,
} from './builtins';

export interface BuildSchemaOptions {
  assumeValid?: boolean;
  assumeValidSDL?: boolean;
  noLocation?: boolean;
}

function schemaDocument(document: DocumentNode): SchemaDocument {
  const native = toNativeDocument(document);
  return {
    kind: Kind.SchemaDocument,
    definitions: native.definitions.filter((definition): definition is TypeSystemDefinition =>
      definition.kind !== Kind.Operation && definition.kind !== Kind.Fragment),
  };
}

function assertBuild(schema: ReturnType<typeof toNativeSchema>, options?: BuildSchemaOptions) {
  if (!options?.assumeValid && !options?.assumeValidSDL && schema.buildErrors.length) {
    throw new GraphQLError(schema.buildErrors.map(error => error.message).join('\n\n'));
  }
}

export function buildSchema(source: string | Source | { readonly body: string }, options?: BuildSchemaOptions): GraphQLSchema {
  const input = typeof source === 'string' ? new Source(source) :
    source instanceof Source ? source : new Source(source.body);
  let document: SchemaDocument;
  try {
    document = parseSchemaExtension(input.body);
  } catch (error) {
    rethrowSyntaxError(error, input);
  }
  const schema = schemaFromSDL(document);
  assertBuild(schema, options);
  return wrapSchema(schema);
}

export function buildASTSchema(document: DocumentNode, options?: BuildSchemaOptions): GraphQLSchema {
  const schema = schemaFromSDL(schemaDocument(document));
  assertBuild(schema, options);
  return wrapSchema(schema);
}

export function extendSchema(schema: GraphQLSchema, document: DocumentNode, options?: BuildSchemaOptions): GraphQLSchema {
  const extension = schemaDocument(document);
  if (!extension.definitions.length) return schema;
  const before = toNativeSchema(schema);
  const native = extendNativeSchema(before, extension);
  assertBuild(native, options);
  const names = new Set(before.directives.keys());
  for (const definition of extension.definitions) {
    if (definition.kind === Kind.DirectiveDefinition && !definition.extension) names.add(definition.name);
  }
  return wrapExtendedSchema(selectDirectives(native, [...names]), schema);
}

export function printSchema(schema: GraphQLSchema): string {
  const native = toNativeSchema(schema);
  const isPrintable = (node: TypeSystemDefinition): boolean => node.kind !== Kind.DirectiveDefinition ||
    !specifiedDirectives.some(directive => directive.name === node.name);
  return printNativeSchema({
    ...native,
    document: { ...native.document, definitions: native.document.definitions.filter(isPrintable) },
    source: { ...native.source, definitions: native.source.definitions.filter(isPrintable) },
  });
}

export type IntrospectionQuery = IntrospectionResult;
export type { IntrospectionDirective, IntrospectionNamedType as IntrospectionType, IntrospectionInput as IntrospectionInputValue, IntrospectionTypeRef } from '@gqqql/schema';

export function buildClientSchema(introspection: IntrospectionQuery, options?: BuildSchemaOptions): GraphQLSchema {
  if (!introspection?.__schema) throw new TypeError('Expected an introspection result containing __schema.');
  const native = schemaFromIntrospection(introspection);
  assertBuild(native, options);
  return wrapSchema(native);
}

export interface IntrospectionOptions {
  descriptions?: boolean;
  specifiedByUrl?: boolean;
  directiveIsRepeatable?: boolean;
  schemaDescription?: boolean;
  inputValueDeprecation?: boolean;
  oneOf?: boolean;
  directiveDeprecation?: boolean;
}

const introspectionFields: Record<string, readonly string[]> = {
  __Schema: ['description', 'queryType', 'mutationType', 'subscriptionType', 'types', 'directives'],
  __Type: ['kind', 'name', 'description', 'specifiedByURL', 'fields', 'interfaces', 'possibleTypes', 'enumValues', 'inputFields', 'ofType', 'isOneOf'],
  __Field: ['name', 'description', 'args', 'type', 'isDeprecated', 'deprecationReason'],
  __InputValue: ['name', 'description', 'type', 'defaultValue', 'isDeprecated', 'deprecationReason'],
  __EnumValue: ['name', 'description', 'isDeprecated', 'deprecationReason'],
  __Directive: ['name', 'description', 'locations', 'args', 'isRepeatable', 'isDeprecated', 'deprecationReason'],
};

const rootSelection = ['name'];
const refSelection = ['kind', 'name', 'ofType'];
const refFields = ['type', 'ofType', 'interfaces', 'possibleTypes'];

export function introspectionFromSchema(schema: GraphQLSchema, options: IntrospectionOptions = {}): IntrospectionQuery {
  function read(value: IntrospectionValue | undefined, selection?: readonly string[]): unknown {
    if (Array.isArray(value)) return value.map(item => read(item, selection));
    if (value === undefined || value === null || typeof value !== 'object') return value;
    const node = value as IntrospectionObject;
    const fields = selection ?? introspectionFields[node.typeName];
    const result: Record<string, unknown> = {};
    for (const field of fields) {
      if (field === 'description' && (node.typeName === '__Schema' ? options.schemaDescription === false : options.descriptions === false)) continue;
      if (field === 'specifiedByURL' && options.specifiedByUrl === false) continue;
      if (field === 'isRepeatable' && options.directiveIsRepeatable === false) continue;
      if (field === 'isOneOf' && options.oneOf === false) continue;
      const deprecated = field === 'isDeprecated' || field === 'deprecationReason';
      if (deprecated && node.typeName === '__InputValue' && options.inputValueDeprecation === false) continue;
      if (deprecated && node.typeName === '__Directive' && options.directiveDeprecation === false) continue;
      const includeDeprecated = field === 'directives' ? options.directiveDeprecation !== false
        : field === 'args' || field === 'inputFields' ? options.inputValueDeprecation !== false : true;
      const value = node.read(field, includeDeprecated);
      const entry = value === undefined && selection && field === 'name' ? null : value;
      const childSelection = node.typeName === '__Schema' && field.endsWith('Type') ? rootSelection
        : refFields.includes(field) ? refSelection : undefined;
      if (entry !== undefined) result[field] = read(entry, childSelection);
    }
    return result;
  }
  return { __schema: read(introspectSchema(toNativeSchema(schema))) as IntrospectionQuery['__schema'] };
}

export function validateSchema(schema: GraphQLSchema) {
  return validateNativeSchema(toNativeSchema(schema)).map(error => fromErrorRecord(error));
}

export function validateSDL(document: DocumentNode, schema?: GraphQLSchema | null): readonly GraphQLError[] {
  const source = schemaDocument(document);
  const native = schema ? extendNativeSchema(toNativeSchema(schema), source) : schemaFromSDL(source);
  return native.buildErrors.map(error => fromErrorRecord(error));
}

export function assertValidSDL(document: DocumentNode): void {
  const errors = validateSDL(document);
  if (errors.length) throw new GraphQLError(errors.map(error => error.message).join('\n\n'));
}

export function assertValidSDLExtension(document: DocumentNode, schema: GraphQLSchema): void {
  const errors = validateSDL(document, schema);
  if (errors.length) throw new GraphQLError(errors.map(error => error.message).join('\n\n'));
}

export function assertValidSchema(schema: GraphQLSchema): void {
  const errors = validateNativeSchema(toNativeSchema(schema));
  if (errors.length) throw new GraphQLError(errors.map(error => error.message).join('\n\n'));
}

export { getIntrospectionQuery, lexicographicSortSchema } from './utilities';
export { SchemaMetaFieldDef, TypeMetaFieldDef, TypeNameMetaFieldDef } from './meta-fields';
