import { parseSchemaExtension } from '@gqqql/schema-parser';
import { expect, it } from 'vitest';
import { schemaFromSDL, validateSchema } from '../index';

const examples: readonly (readonly [string, string, string | null])[] = [
  [
    'described schema',
    '"""\nA simple GraphQL schema which is well described.\n"""\nschema {\n  query: Query\n}\n\n"""\nRoot type for all your query operations\n"""\ntype Query {\n  """\n  Translates a string from a given language into a different language.\n  """\n  translate(\n    "The original language that `text` is provided in."\n    fromLanguage: Language\n\n    "The translated language to be returned."\n    toLanguage: Language\n\n    "The text to be translated."\n    text: String\n  ): String\n}\n\n"""\nThe set of languages supported by `translate`.\n"""\nenum Language {\n  "English"\n  EN\n\n  "French"\n  FR\n\n  "Chinese"\n  CH\n}',
    null,
  ],
  ['implicit query root', 'type Query {\n  myName: String\n}', null],
  [
    'explicit operation roots',
    'schema {\n  query: MyQueryRootType\n  mutation: MyMutationRootType\n}\n\ntype MyQueryRootType {\n  someField: String\n}\n\ntype MyMutationRootType {\n  setSomeField(to: String): String\n}',
    null,
  ],
  ['conventional query root', 'type Query {\n  someField: String\n}', null],
  [
    'unreferenced mutation-named object',
    'schema {\n  query: Query\n}\n\ntype Query {\n  latestVirus: Virus\n}\n\ntype Virus {\n  name: String\n  mutations: [Mutation]\n}\n\ntype Mutation {\n  name: String\n}',
    null,
  ],
  [
    'described explicit roots',
    '"""\nExample schema\n"""\nschema {\n  query: Query\n  mutation: Mutation\n}\n\ntype Query {\n  someField: String\n}\n\ntype Mutation {\n  someMutation: String\n}',
    null,
  ],
  [
    'specified scalar URLs',
    'type Query { ok: Boolean }\n\nscalar UUID @specifiedBy(url: "https://example.test/scalars/uuid")\nscalar URL @specifiedBy(url: "https://example.test/scalars/url")\nscalar DateTime\n  @specifiedBy(url: "https://example.test/scalars/date-time")',
    null,
  ],
  [
    'scalar field types',
    'type Query { ok: Boolean }\nscalar Url\ntype Person {\n  name: String\n  age: Int\n  picture: Url\n}',
    null,
  ],
  [
    'self-referencing output type',
    'type Query { ok: Boolean }\nscalar Url\ntype Person {\n  name: String\n  age: Int\n  picture: Url\n  relationship: Person\n}',
    null,
  ],
  [
    'field arguments',
    'type Query { ok: Boolean }\nscalar Url\ntype Person {\n  name: String\n  picture(size: Int): Url\n}',
    null,
  ],
  [
    'deprecated field',
    'type Query { ok: Boolean }\n\ntype ExampleType {\n  oldField: String @deprecated\n}',
    null,
  ],
  [
    'object field extension',
    'type Query { ok: Boolean }\ntype Story { id: ID }\nextend type Story {\n  isHiddenLocally: Boolean\n}',
    null,
  ],
  [
    'object directive extension',
    'type Query { ok: Boolean }\ntype User { name: String } directive @addedDirective on OBJECT\nextend type User @addedDirective',
    null,
  ],
  [
    'multiple interface implementations',
    'type Query { ok: Boolean }\n\ninterface NamedEntity {\n  name: String\n}\n\ninterface ValuedEntity {\n  value: Int\n}\n\ntype Person implements NamedEntity {\n  name: String\n  age: Int\n}\n\ntype Business implements NamedEntity & ValuedEntity {\n  name: String\n  value: Int\n  employeeCount: Int\n}',
    null,
  ],
  [
    'interface-valued field',
    'type Query { ok: Boolean }\ninterface NamedEntity { name: String }\ntype Contact {\n  entity: NamedEntity\n  phoneNumber: String\n  address: String\n}',
    null,
  ],
  [
    'interface inheritance',
    'type Query { ok: Boolean }\n\ninterface Node {\n  id: ID!\n}\n\ninterface Resource implements Node {\n  id: ID!\n  url: String\n}',
    null,
  ],
  [
    'transitive interface inheritance',
    'type Query { ok: Boolean }\n\ninterface Node {\n  id: ID!\n}\n\ninterface Resource implements Node {\n  id: ID!\n  url: String\n}\n\ninterface Image implements Resource & Node {\n  id: ID!\n  url: String\n  thumbnail: String\n}',
    null,
  ],
  [
    'self-implementing interfaces',
    'type Query { ok: Boolean }\n\ninterface Node implements Named & Node {\n  id: ID!\n  name: String\n}\n\ninterface Named implements Node & Named {\n  id: ID!\n  name: String\n}',
    'implementsItself',
  ],
  [
    'interface field extensions',
    'type Query { ok: Boolean }\ninterface NamedEntity { name: String } type Person implements NamedEntity { name: String } type Business implements NamedEntity { name: String }\nextend interface NamedEntity {\n  nickname: String\n}\n\nextend type Person {\n  nickname: String\n}\n\nextend type Business {\n  nickname: String\n}',
    null,
  ],
  [
    'interface directive extension',
    'type Query { ok: Boolean }\ninterface NamedEntity { name: String } directive @addedDirective on INTERFACE\nextend interface NamedEntity @addedDirective',
    null,
  ],
  [
    'union member types',
    'type Query { ok: Boolean }\n\nunion SearchResult = Photo | Person\n\ntype Person {\n  name: String\n  age: Int\n}\n\ntype Photo {\n  height: Int\n  width: Int\n}\n\ntype SearchQuery {\n  firstSearchResult: SearchResult\n}',
    null,
  ],
  [
    'leading-pipe union syntax',
    'type Query { ok: Boolean }\ntype Photo { id: ID } type Person { id: ID }\nunion SearchResult =\n  | Photo\n  | Person',
    null,
  ],
  [
    'enum values',
    'type Query { ok: Boolean }\n\nenum Direction {\n  NORTH\n  EAST\n  SOUTH\n  WEST\n}',
    null,
  ],
  [
    'input object fields',
    'type Query { ok: Boolean }\n\ninput Point2D {\n  x: Float\n  y: Float\n}',
    null,
  ],
  [
    'nullable input recursion',
    'type Query { ok: Boolean }\n\ninput Example {\n  self: Example\n  value: String\n}',
    null,
  ],
  [
    'list input recursion',
    'type Query { ok: Boolean }\n\ninput Example {\n  self: [Example!]!\n  value: String\n}',
    null,
  ],
  [
    'non-null input recursion',
    'type Query { ok: Boolean }\n\ninput Example {\n  self: Example!\n  value: String\n}',
    'inputObjectUnbreakableCycle',
  ],
  [
    'mutual non-null input recursion',
    'type Query { ok: Boolean }\n\ninput First {\n  second: Second!\n  value: String\n}\n\ninput Second {\n  first: First!\n  value: String\n}',
    'inputObjectUnbreakableCycle',
  ],
  [
    'OneOf input recursion',
    'type Query { ok: Boolean }\n\ninput First @oneOf {\n  second: Second\n}\n\ninput Second {\n  first: First!\n}',
    'inputObjectUnbreakableCycle',
  ],
  [
    'required input field',
    'type Query { ok: Boolean }\n\ninput ExampleInputObject {\n  a: String\n  b: Int!\n}',
    null,
  ],
  [
    'OneOf input fields',
    'type Query { ok: Boolean }\n\ninput ExampleOneOfInputObject @oneOf {\n  a: String\n  b: Int\n}',
    null,
  ],
  [
    'leading-pipe directive locations',
    'type Query { ok: Boolean }\n\ndirective @example on\n  | FIELD\n  | FRAGMENT_SPREAD\n  | INLINE_FRAGMENT',
    null,
  ],
  [
    'field and argument directives',
    'type Query { ok: Boolean }\n\ndirective @example on FIELD_DEFINITION | ARGUMENT_DEFINITION\n\ntype SomeType {\n  field(arg: Int @example): String @example\n}',
    null,
  ],
  [
    'repeatable directives across extensions',
    'type Query { ok: Boolean }\n\ndirective @delegateField(name: String!) repeatable on OBJECT | INTERFACE\n\ntype Book @delegateField(name: "pageCount") @delegateField(name: "author") {\n  id: ID!\n}\n\nextend type Book @delegateField(name: "index")',
    null,
  ],
  [
    'self-using directive',
    'type Query { ok: Boolean }\n\ndirective @invalidExample(arg: String @invalidExample) on ARGUMENT_DEFINITION',
    'directiveUsesItself',
  ],
  [
    'deprecated field and argument reasons',
    'type Query { ok: Boolean }\n\ntype ExampleType {\n  newField: String\n  oldField: String @deprecated(reason: "Use `newField`.")\n\n  anotherField(\n    newArg: String\n    oldArg: String @deprecated(reason: "Use `newArg`.")\n  ): String\n}',
    null,
  ],
  [
    'deprecated required argument',
    'type Query { ok: Boolean }\n\ntype ExampleType {\n  invalidField(\n    newArg: String\n    oldArg: String! @deprecated(reason: "Use `newArg`.")\n  ): String\n}',
    'requiredArgNotDeprecated',
  ],
  [
    'specified scalar URL',
    'type Query { ok: Boolean }\n\nscalar UUID @specifiedBy(url: "https://example.test/scalars/uuid")',
    null,
  ],
  [
    'nested OneOf input',
    'type Query { ok: Boolean }\ninput OrganizationAndEmailInput { organization: String email: String }\ninput UserUniqueCondition @oneOf {\n  id: ID\n  username: String\n  organizationAndEmail: OrganizationAndEmailInput\n}',
    null,
  ],
];

it.each(examples)('validates %s in its schema context', (_name, source, expected) => {
  const errors = validateSchema(schemaFromSDL(parseSchemaExtension(source)));
  if (expected === null) expect(errors).toEqual([]);
  else expect(errors.map(error => error.code)).toContain(expected);
});
