// @ref LLP 0007#scope
import {
  EMPTY,
  Kind,
  type ConstValue,
  type DirectiveDefinition,
  type EnumType,
  type FieldDefinition,
  type InputValueDefinition,
  type ObjectType,
  type ScalarType,
  type StringValue,
  type TypeRef,
} from '@gqqql/ast';
import { sharedArray } from '@gqqql/ast/internal';
import { parseType } from '@gqqql/query-parser';

export const scalarNames: ReadonlySet<string> = new Set([
  'Int',
  'Float',
  'String',
  'Boolean',
  'ID',
]);
export const directiveLocations = [
  'QUERY',
  'MUTATION',
  'SUBSCRIPTION',
  'FIELD',
  'FRAGMENT_DEFINITION',
  'FRAGMENT_SPREAD',
  'INLINE_FRAGMENT',
  'VARIABLE_DEFINITION',
  'SCHEMA',
  'SCALAR',
  'OBJECT',
  'FIELD_DEFINITION',
  'ARGUMENT_DEFINITION',
  'INTERFACE',
  'UNION',
  'ENUM',
  'ENUM_VALUE',
  'INPUT_OBJECT',
  'INPUT_FIELD_DEFINITION',
  'DIRECTIVE_DEFINITION',
] as const;

export function string(value: string): StringValue {
  return { kind: Kind.String, value, block: false };
}

function argument(
  name: string,
  source: string,
  defaultValue: ConstValue | null = null,
): InputValueDefinition {
  return {
    kind: Kind.InputValueDefinition,
    name,
    description: null,
    type: parseType(source),
    defaultValue,
    directives: EMPTY,
  };
}

function field(
  name: string,
  type: string,
  args: readonly InputValueDefinition[] = EMPTY,
): FieldDefinition {
  return {
    kind: Kind.FieldDefinition,
    name,
    description: null,
    type: parseType(type),
    arguments: args,
    directives: EMPTY,
  };
}

function object(name: string, fields: readonly FieldDefinition[]): ObjectType {
  return {
    kind: Kind.ObjectType,
    name,
    description: null,
    extension: false,
    interfaces: EMPTY,
    fields,
    directives: EMPTY,
  };
}

function enumeration(name: string, names: readonly string[]): EnumType {
  return {
    kind: Kind.EnumType,
    name,
    description: null,
    extension: false,
    directives: EMPTY,
    values: names.map(name => ({
      kind: Kind.EnumValueDefinition,
      name,
      description: null,
      directives: EMPTY,
    })),
  };
}

function directive(
  name: string,
  locations: readonly string[],
  args: readonly InputValueDefinition[] = EMPTY,
): DirectiveDefinition {
  return {
    kind: Kind.DirectiveDefinition,
    name,
    description: null,
    extension: false,
    directives: EMPTY,
    repeatable: false,
    locations: sharedArray(locations),
    arguments: args,
  };
}

const condition = [argument('if', 'Boolean!')];
const executableLocations = ['FIELD', 'FRAGMENT_SPREAD', 'INLINE_FRAGMENT'];
const includeDeprecated = [
  argument('includeDeprecated', 'Boolean!', { kind: Kind.Boolean, value: false }),
];

export const defaultDeprecationReason = 'No longer supported';
export const builtinDirectives: readonly DirectiveDefinition[] = [
  directive('skip', executableLocations, condition),
  directive('include', executableLocations, condition),
  directive(
    'deprecated',
    [
      'FIELD_DEFINITION',
      'ARGUMENT_DEFINITION',
      'INPUT_FIELD_DEFINITION',
      'ENUM_VALUE',
      'DIRECTIVE_DEFINITION',
    ],
    [argument('reason', 'String!', string(defaultDeprecationReason))],
  ),
  directive('specifiedBy', ['SCALAR'], [argument('url', 'String!')]),
  directive('oneOf', ['INPUT_OBJECT']),
];

const incrementalArguments = [
  argument('if', 'Boolean!', { kind: Kind.Boolean, value: true }),
  argument('label', 'String'),
];
export const incrementalDirectiveDefinitions = [
  directive('defer', ['FRAGMENT_SPREAD', 'INLINE_FRAGMENT'], incrementalArguments),
  directive(
    'stream',
    ['FIELD'],
    [...incrementalArguments, argument('initialCount', 'Int!', { kind: Kind.Int, value: '0' })],
  ),
];

export const builtinScalars: readonly ScalarType[] = Array.from(scalarNames, name => ({
  kind: Kind.ScalarType,
  name,
  description: null,
  extension: false,
  directives: EMPTY,
}));

export const introspectionTypes = [
  object('__Schema', [
    field('description', 'String'),
    field('types', '[__Type!]!'),
    field('queryType', '__Type!'),
    field('mutationType', '__Type'),
    field('subscriptionType', '__Type'),
    field('directives', '[__Directive!]!', includeDeprecated),
  ]),
  object('__Type', [
    field('kind', '__TypeKind!'),
    field('name', 'String'),
    field('description', 'String'),
    field('specifiedByURL', 'String'),
    field('fields', '[__Field!]', includeDeprecated),
    field('interfaces', '[__Type!]'),
    field('possibleTypes', '[__Type!]'),
    field('enumValues', '[__EnumValue!]', includeDeprecated),
    field('inputFields', '[__InputValue!]', includeDeprecated),
    field('ofType', '__Type'),
    field('isOneOf', 'Boolean'),
  ]),
  enumeration('__TypeKind', [
    'SCALAR',
    'OBJECT',
    'INTERFACE',
    'UNION',
    'ENUM',
    'INPUT_OBJECT',
    'LIST',
    'NON_NULL',
  ]),
  object('__Field', [
    field('name', 'String!'),
    field('description', 'String'),
    field('args', '[__InputValue!]!', includeDeprecated),
    field('type', '__Type!'),
    field('isDeprecated', 'Boolean!'),
    field('deprecationReason', 'String'),
  ]),
  object('__InputValue', [
    field('name', 'String!'),
    field('description', 'String'),
    field('type', '__Type!'),
    field('defaultValue', 'String'),
    field('isDeprecated', 'Boolean!'),
    field('deprecationReason', 'String'),
  ]),
  object('__EnumValue', [
    field('name', 'String!'),
    field('description', 'String'),
    field('isDeprecated', 'Boolean!'),
    field('deprecationReason', 'String'),
  ]),
  object('__Directive', [
    field('name', 'String!'),
    field('description', 'String'),
    field('isRepeatable', 'Boolean!'),
    field('locations', '[__DirectiveLocation!]!'),
    field('args', '[__InputValue!]!', includeDeprecated),
    field('isDeprecated', 'Boolean!'),
    field('deprecationReason', 'String'),
  ]),
  enumeration('__DirectiveLocation', directiveLocations),
] as const;

export const metaFields = [
  field('__typename', 'String!'),
  field('__schema', '__Schema!'),
  field('__type', '__Type', [argument('name', 'String!')]),
] as const;

/** Parses a GraphQL type expression such as `[ID!]!` into a type reference. */
export function typeRef(source: string): TypeRef {
  return parseType(source);
}

export const ordinaryIntrospection = introspectionTypes.map(type =>
  type.kind === Kind.ObjectType && type.name === '__Type'
    ? { ...type, fields: type.fields.filter(field => field.name !== 'isOneOf') }
    : type,
);
