import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { extendSchema, introspectType, schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseDocument, parseSchemaExtension } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { expect } from 'vitest';
import { specCases, specFixture } from './helpers.mjs';

const defaultRoot = 'type Query { ready: Boolean }';

function build(sdl) {
  return schemaFromSDL(parseSchemaExtension(sdl));
}

function checked(sdl) {
  const schema = build(sdl);
  expect(validateSchema(schema)).toEqual([]);
  return schema;
}

function excerpt(source, context = defaultRoot) {
  return checked(context + '\n' + source);
}

function extendsWith(base, extension) {
  const merged = extendSchema(excerpt(base), parseSchemaExtension(extension));
  expect(validateSchema(merged)).toEqual([]);
  return merged;
}

function rejectSchema(code, rule, coordinate) {
  const schema = build(defaultRoot + '\n' + code);
  expect(validateSchema(schema)).toContainEqual(expect.objectContaining({ code: rule, coordinate }));
}

function validDocument(schema, code) {
  expect(validate(schema, parse(code))).toEqual([]);
}

function invalidDocument(schema, code, coordinate, message) {
  expect(validate(schema, parse(code))).toContainEqual({ coordinate, message });
}

const person = {
  name: 'Mark Zuckerberg', age: 30, picture: 'http://some.cdn/picture.jpg',
  relationship: { name: 'Priscilla Chan' },
};
const pictureScalar = 'scalar Url';
const scalars = new Map([['Url', { coerceResult: value => new URL(value).href }]]);
const personRoot = number => checked('schema { query: Person }\n' + pictureScalar + '\n' + specFixture(number));
const orderedRoot = checked('type Query { foo: Int, bar: Int, baz: Int, qux: Int }');
const contacts = () => checked('schema { query: Contact }\n' + specFixture(66) + specFixture(67));
const search = () => checked('schema { query: SearchQuery }\n' + specFixture(76));
const nonNull = checked('type Query { fieldWithNonNullArg(nonNullArg: String!): String }');
const pictureRoot = { ...person, picture: ({ size }) => `http://some.cdn/picture_${size}.jpg` };

function orderedData(schema, query, expected, root, validateRequest = true) {
  const result = execute({ schema, document: parse(query), root, scalars, validate: validateRequest });
  expect(result).toEqual({ data: JSON.parse(expected) });
  expect(JSON.stringify(result.data)).toBe(JSON.stringify(JSON.parse(expected)));
}

function fragmentOrder(query, response) {
  // This field collection illustration is deliberately isolated from document validation.
  expect(validate(orderedRoot, parse(query))).toContainEqual({
    message: 'Unknown fragment condition type UnknownType.',
  });
  orderedData(orderedRoot, query, response, { foo: 1, bar: 2, qux: 3 }, false);
}

function conditionalDirective(code, whenPresent) {
  const schema = checked('type Query { experimentalField: String }');
  const document = parse(code);
  const root = { experimentalField: 'included' };
  expect(execute({ schema, document, root, validate: true, variables: { someTest: whenPresent } }))
    .toEqual({ data: { experimentalField: 'included' } });
  expect(execute({ schema, document, root, validate: true, variables: { someTest: !whenPresent } }))
    .toEqual({ data: {} });
}

specCases('3', {
  36: ({ code }) => {
    const schema = checked(code);
    expect(schema.description).toContain('well described');
    expect(schema.types.get('Query').fieldMap.get('translate').argumentMap.get('text').description.value)
      .toBe('The text to be translated.');
    expect(schema.types.get('Language').valueMap.get('FR').description.value).toBe('French');
  },
  37: ({ code }) => validDocument(checked(specFixture(38)), code),
  38: ({ code }) => expect(checked(code).roots).toEqual({ query: 'Query' }),
  39: ({ code }) => validDocument(checked(`
    type Query { ready: Boolean }
    type Mutation { setName(name: String): SetNameResult }
    type SetNameResult { newName: String }
  `), code),
  40: ({ code }) => expect(checked(code).roots).toEqual({ query: 'MyQueryRootType', mutation: 'MyMutationRootType' }),
  41: ({ code }) => expect(checked(code).roots).toEqual({ query: 'Query' }),
  42: ({ code }) => {
    const schema = checked(code);
    expect(schema.roots).toEqual({ query: 'Query' });
    expect(schema.types.get('Mutation').fieldMap.has('name')).toBe(true);
  },
  43: ({ code }) => {
    const schema = checked(code);
    expect(schema.description).toBe('Example schema');
    expect(schema.roots).toEqual({ query: 'Query', mutation: 'Mutation' });
  },
  44: ({ code }) => {
    const schema = excerpt(code);
    expect(introspectType(schema, 'UUID').read('specifiedByURL')).toContain('rfc4122');
    expect(introspectType(schema, 'URL').read('specifiedByURL')).toContain('rfc3986');
    expect(introspectType(schema, 'DateTime').read('specifiedByURL')).toBe('https://scalars.graphql.org/andimarek/date-time');
  },
  45: ({ code }) => expect(excerpt(code, defaultRoot + '\n' + pictureScalar).types.get('Person').fields
    .map(field => [field.name, field.type.name])).toEqual([['name', 'String'], ['age', 'Int'], ['picture', 'Url']]),
  46: ({ code }) => orderedData(personRoot(45), code, specFixture(47), person),
  47: ({ code }) => orderedData(personRoot(45), specFixture(46), code, person),
  48: ({ code }) => orderedData(personRoot(45), code, specFixture(49), person),
  49: ({ code }) => orderedData(personRoot(45), specFixture(48), code, person),
  50: ({ code }) => expect(excerpt(code, defaultRoot + '\n' + pictureScalar).types.get('Person')
    .fieldMap.get('relationship').type.name).toBe('Person'),
  51: ({ code }) => invalidDocument(personRoot(50), code, 'Person.relationship', 'Field relationship requires a selection set.'),
  52: ({ code }) => orderedData(personRoot(50), code, specFixture(53), person),
  53: ({ code }) => orderedData(personRoot(50), specFixture(52), code, person),
  54: ({ code }) => orderedData(orderedRoot, code, specFixture(55), { foo: 1, bar: 2, baz: 3, qux: 4 }),
  55: ({ code }) => orderedData(orderedRoot, specFixture(54), code, { foo: 1, bar: 2, baz: 3, qux: 4 }),
  56: ({ code }) => fragmentOrder(code, specFixture(57)),
  57: ({ code }) => fragmentOrder(specFixture(56), code),
  58: ({ code }) => orderedData(orderedRoot, code, specFixture(59), { bar: 1, foo: 2 }),
  59: ({ code }) => orderedData(orderedRoot, specFixture(58), code, { bar: 1, foo: 2 }),
  60: ({ code }) => expect(excerpt(code, defaultRoot + '\n' + pictureScalar).types.get('Person')
    .fieldMap.get('picture').argumentMap.get('size').type.name).toBe('Int'),
  61: ({ code }) => orderedData(personRoot(60), code, specFixture(62), pictureRoot),
  62: ({ code }) => orderedData(personRoot(60), specFixture(61), code, pictureRoot),
  63: ({ code }) => {
    const field = introspectType(excerpt(code), 'ExampleType').read('fields', true)[0];
    expect(field.read('isDeprecated')).toBe(true);
    expect(field.read('deprecationReason')).toBe('No longer supported');
  },
  64: ({ code }) => expect(extendsWith('type Story { id: ID }', code).types.get('Story').fields
    .map(field => [field.name, field.type.name])).toEqual([['id', 'ID'], ['isHiddenLocally', 'Boolean']]),
  65: ({ code }) => expect(extendsWith('directive @addedDirective on OBJECT\ntype User { id: ID }', code)
    .types.get('User').directives.map(directive => directive.name)).toEqual(['addedDirective']),
  66: ({ code }) => {
    const schema = excerpt(code);
    expect(schema.possibleTypes.get('NamedEntity').map(type => type.name)).toEqual(['Person', 'Business']);
    expect(schema.possibleTypes.get('ValuedEntity').map(type => type.name)).toEqual(['Business']);
  },
  67: ({ code }) => expect(excerpt(specFixture(66) + code).types.get('Contact').fieldMap.get('entity').type.name)
    .toBe('NamedEntity'),
  68: ({ code }) => validDocument(contacts(), code),
  69: ({ code }) => invalidDocument(contacts(), code, 'NamedEntity', 'Field age is not defined on NamedEntity.'),
  70: ({ code }) => validDocument(contacts(), code),
  71: ({ code }) => expect(excerpt(code).types.get('Resource').interfaces).toEqual(['Node']),
  72: ({ code }) => expect(excerpt(code).types.get('Image').interfaces).toEqual(['Resource', 'Node']),
  73: ({ code }) => rejectSchema(code, 'implementsItself', 'Node'),
  74: ({ code }) => {
    const schema = extendsWith(specFixture(66), code);
    for (const type of ['NamedEntity', 'Person', 'Business']) {
      expect(schema.types.get(type).fieldMap.get('nickname').type.name).toBe('String');
    }
  },
  75: ({ code }) => expect(extendsWith('directive @addedDirective on INTERFACE\n' + specFixture(66), code)
    .types.get('NamedEntity').directives.map(directive => directive.name)).toEqual(['addedDirective']),
  76: ({ code }) => expect(excerpt(code).types.get('SearchResult').members).toEqual(['Photo', 'Person']),
  77: ({ code }) => {
    const schema = search();
    invalidDocument(schema, code, 'SearchResult', 'Field name is not defined on SearchResult.');
    invalidDocument(schema, code, 'SearchResult', 'Field height is not defined on SearchResult.');
  },
  78: ({ code }) => validDocument(search(), code),
  79: ({ code }) => expect(excerpt(code, defaultRoot + '\ntype Photo { width: Int } type Person { name: String }')
    .types.get('SearchResult').members).toEqual(['Photo', 'Person']),
  80: ({ code }) => expect([...excerpt(code).types.get('Direction').valueMap.keys()]).toEqual(['NORTH', 'EAST', 'SOUTH', 'WEST']),
  81: ({ code }) => expect(excerpt(code).types.get('Point2D').fields.map(field => [field.name, field.type.name]))
    .toEqual([['x', 'Float'], ['y', 'Float']]),
  82: ({ code }) => {
    const schema = excerpt(code, 'type Query { test(value: Example): Boolean }');
    expect(execute({ schema, document: parse('{ test(value: { self: null }) }'), validate: true, root: { test: true } }))
      .toEqual({ data: { test: true } });
  },
  83: ({ code }) => {
    const schema = excerpt(code, 'type Query { test(value: Example): Boolean }');
    expect(execute({ schema, document: parse('{ test(value: { self: [] }) }'), validate: true, root: { test: true } }))
      .toEqual({ data: { test: true } });
  },
  84: ({ code }) => rejectSchema(code, 'inputObjectUnbreakableCycle', 'Example'),
  85: ({ code }) => rejectSchema(code, 'inputObjectUnbreakableCycle', 'First'),
  86: ({ code }) => rejectSchema(code, 'inputObjectUnbreakableCycle', 'First'),
  87: ({ code }) => {
    const schema = excerpt(code);
    expect(schema.types.get('ExampleInputObject').fieldMap.get('b').type).toMatchObject({
      kind: Kind.NonNullType, type: { kind: Kind.NamedType, name: 'Int' },
    });
  },
  88: ({ code }) => expect(introspectType(excerpt(code), 'ExampleOneOfInputObject').read('isOneOf')).toBe(true),
  89: ({ code }) => invalidDocument(nonNull, code, 'Query.fieldWithNonNullArg(nonNullArg:)',
    'Required argument nonNullArg must have a non-null value.'),
  90: ({ code }) => invalidDocument(nonNull, code, 'Query.fieldWithNonNullArg(nonNullArg:)',
    'Required argument nonNullArg must have a non-null value.'),
  // This block is labeled Example, but the surrounding text explicitly requires rejection.
  91: ({ code }) => {
    expect(validate(nonNull, parse(code))).toContainEqual(expect.objectContaining({
      coordinate: 'Query.fieldWithNonNullArg(nonNullArg:)',
      message: expect.stringContaining('Variable $var'),
    }));
  },
  92: ({ code }) => {
    const [directive, fragment] = parseDocument(code).definitions;
    expect(directive.locations).toEqual(['FIELD']);
    const schema = excerpt('type SomeType { field: String }\ndirective @example on FIELD',
      'type Query { node: SomeType }');
    expect(fragment.name).toBe('SomeFragment');
    validDocument(schema, '{ node { ...SomeFragment } }\n' + code.slice(code.indexOf('fragment ')));
  },
  93: ({ code }) => expect(excerpt(code).directives.get('example').locations)
    .toEqual(['FIELD', 'FRAGMENT_SPREAD', 'INLINE_FRAGMENT']),
  94: ({ code }) => {
    const field = excerpt(code).types.get('SomeType').fieldMap.get('field');
    expect(field.directives.map(directive => directive.name)).toEqual(['example']);
    expect(field.argumentMap.get('arg').directives.map(directive => directive.name)).toEqual(['example']);
  },
  95: ({ code }) => {
    const schema = excerpt(code);
    expect(schema.directives.get('delegateField').repeatable).toBe(true);
    expect(schema.types.get('Book').directives.map(directive => directive.arguments[0].value.value))
      .toEqual(['pageCount', 'author', 'index']);
  },
  96: ({ code }) => rejectSchema(code, 'directiveUsesItself', '@invalidExample'),
  97: ({ code }) => conditionalDirective(code, false),
  98: ({ code }) => conditionalDirective(code, true),
  99: ({ code }) => {
    const fields = introspectType(excerpt(code), 'ExampleType').read('fields', true);
    const oldField = fields.find(field => field.read('name') === 'oldField');
    const anotherField = fields.find(field => field.read('name') === 'anotherField');
    expect(oldField.read('deprecationReason')).toBe('Use `newField`.');
    expect(anotherField.read('args').map(arg => arg.read('name'))).toEqual(['newArg']);
    expect(anotherField.read('args', true)[1].read('deprecationReason')).toBe('Use `newArg`.');
  },
  100: ({ code }) => rejectSchema(code, 'requiredArgNotDeprecated', 'ExampleType.invalidField(oldArg:)'),
  101: ({ code }) => expect(introspectType(excerpt(code), 'UUID').read('specifiedByURL'))
    .toBe('https://tools.ietf.org/html/rfc4122'),
  102: ({ code }) => {
    const schema = excerpt(code, defaultRoot + '\ninput OrganizationAndEmailInput { organization: String, email: String }');
    expect(introspectType(schema, 'UserUniqueCondition').read('isOneOf')).toBe(true);
    expect(schema.types.get('UserUniqueCondition').fieldMap.get('organizationAndEmail').type.name)
      .toBe('OrganizationAndEmailInput');
  },
});
