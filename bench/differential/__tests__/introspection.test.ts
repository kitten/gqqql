// @ref LLP 0004#seeded-differential-corpus
import assert from 'node:assert/strict';
import { Kind, resolveFeatures } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse, parseConstValue } from '@gqqql/query-parser';
import { print } from '@gqqql/printer';
import { extendSchema, schemaFromSDL, validateSchema } from '@gqqql/schema';
import { profileSchemaFromNativeTypes } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import * as stock from 'graphql';
import { test } from 'vitest';
import { differentialSeeds } from '../seeds';

let typeRef = 'kind name';
for (let depth = 0; depth < 9; depth++) typeRef = `kind name ofType { ${typeRef} }`;

const source = `
  query Introspection($show: Boolean! = false) {
    __schema {
      description
      queryType { name }
      mutationType { name }
      subscriptionType { name }
      types { ...FullType }
      directives(includeDeprecated: $show) {
        name description isRepeatable locations isDeprecated deprecationReason
        args(includeDeprecated: $show) { ...InputValue }
      }
    }
    lookup: __type(name: "Root") { ...FullType fieldsByDefault: fields { name } }
    optionalScalar: __type(name: "Float") { name kind }
    missing: __type(name: "Missing") { name }
  }
  fragment FullType on __Type {
    kind name description specifiedByURL isOneOf
    fields(includeDeprecated: $show) {
      name description isDeprecated deprecationReason
      args(includeDeprecated: $show) { ...InputValue }
      type { ...TypeRef }
    }
    inputFields(includeDeprecated: $show) { ...InputValue }
    enumValues(includeDeprecated: $show) { name description isDeprecated deprecationReason }
    interfaces { ...TypeRef }
    possibleTypes { ...TypeRef }
  }
  fragment InputValue on __InputValue {
    name description defaultValue isDeprecated deprecationReason
    type { ...TypeRef }
  }
  fragment TypeRef on __Type { ${typeRef} }
`;

type Data = stock.IntrospectionQuery & {
  lookup: stock.IntrospectionObjectType & { fieldsByDefault: readonly { name: string }[] };
  optionalScalar: { name: 'Float'; kind: 'SCALAR' } | null;
  missing: null;
};

function fixture(seed: number) {
  const usesFloat = !!(seed & 4096);
  const tokenDescription = seed & 2048 ? "A scalar token" : null;
  const schemaDescription = seed & 1 ? `Schema ${seed}\n第二行` : null;
  const description = seed & 2 ? '' : `Read "${seed}"`;
  const reason = seed & 4 ? `Use current ${seed}` : 'No longer supported';
  const deprecated = seed & 4 ? `@deprecated(reason: ${JSON.stringify(reason)})` : '@deprecated';
  const specifiedByURL = seed & 8 ? `https://example.test/scalars/${seed}` : null;
  const isOneOf = !(seed & 16);
  const repeatable = !!(seed & 32);
  const mutation = !!(seed & 64);
  const subscription = !!(seed & 128);
  const members = seed & 256 ? ['Article', 'Note'] : ['Note', 'Article'];
  const wrappers = seed & 512 ? ['NON_NULL', 'LIST', 'NON_NULL', 'LIST', 'NON_NULL'] : ['LIST', 'NON_NULL'];
  const returnType = seed & 512 ? '[[Hit!]!]!' : '[Hit!]';
  const limit = (seed % 19) + 1;
  const options = `{modes: [NEW, OTHER], limit: ${limit}}`;
  const locations = seed & 1024 ? ['FIELD_DEFINITION', 'OBJECT'] : ['OBJECT', 'FIELD_DEFINITION'];

  const sdl = `
    ${schemaDescription === null ? '' : JSON.stringify(schemaDescription)}
    schema { query: Root ${mutation ? 'mutation: Write' : ''} ${subscription ? 'subscription: Events' : ''} }
    ${mutation ? 'type Write { save: Boolean }' : ''}
    ${subscription ? 'type Events { event: Hit }' : ''}
    directive @label("Human label" text: String = "text ${seed}", old: Boolean = null ${deprecated})
      ${repeatable ? 'repeatable' : ''} on ${locations.join(' | ')}
    directive @retired ${deprecated} on FIELD
    ${tokenDescription ? JSON.stringify(tokenDescription) : ''}
    scalar Token ${specifiedByURL ? `@specifiedBy(url: "${specifiedByURL}")` : ''}
    interface Named { id: ID! }
    interface Node implements Named { id: ID! }
    type Article implements Node & Named { id: ID! token: Token }
    type Note implements Named & Node { id: ID! ${usesFloat ? 'score: Float' : ''} }
    union Hit = ${members.join(' | ')}
    enum Mode { NEW OLD ${deprecated} OTHER }
    input Choice ${isOneOf ? '@oneOf' : ''} { id: ID token: Token }
    input Options { modes: [Mode!] = [NEW, OTHER] legacy: Boolean ${deprecated} limit: Int = ${limit} }
    type Root {
      ${JSON.stringify(description)}
      hits(options: Options = ${options}, legacy: Mode = OLD ${deprecated}, choice: Choice): ${returnType}
      old: Token ${deprecated}
      node: Node
    }
  `;
  return {
    sdl, schemaDescription, description, reason, specifiedByURL, isOneOf, repeatable,
    mutation, subscription, members, wrappers, options, locations, usesFloat, tokenDescription, limit,
  };
}

function named<T extends { name: string }>(items: readonly T[], name: string): T {
  const item = items.find(item => item.name === name);
  assert.ok(item, `Missing introspection entry ${name}`);
  return item;
}

function names(items: readonly { name: string }[]) {
  return items.map(item => item.name);
}

function byName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name));
}

const builtins = new Set([
  'Int', 'Float', 'String', 'Boolean', 'ID',
  '__Schema', '__Type', '__TypeKind', '__Field', '__InputValue', '__EnumValue', '__Directive', '__DirectiveLocation',
]);
const builtinDirectives = new Set(['skip', 'include', 'deprecated', 'specifiedBy', 'oneOf']);

function defaultLiteral(value: string) {
  return print(parseConstValue(value));
}

function normalizeMetadata(value: unknown, builtin: boolean): unknown {
  if (Array.isArray(value)) return value.map(item => normalizeMetadata(item, builtin));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    if (builtin && key === 'description') {
      assert.ok(entry === null || typeof entry === 'string');
      return [key, null];
    }
    if (key === 'defaultValue' && typeof entry === 'string') return [key, defaultLiteral(entry)];
    return [key, normalizeMetadata(entry, builtin)];
  }));
}

// @ref LLP 0007#introspection-and-coordinates
function normalize(data: Data, engine: string) {
  const types = byName(data.__schema.types).map(type => {
    if (engine === 'stock' && type.name === '__DirectiveLocation' && type.kind === 'ENUM') {
      type = { ...type, enumValues: type.enumValues.filter(value => value.name !== 'FRAGMENT_VARIABLE_DEFINITION') };
    }
    if (type.kind === 'INTERFACE') type = { ...type, possibleTypes: byName(type.possibleTypes) };
    return normalizeMetadata(type, builtins.has(type.name));
  });
  const directives = [
    ...data.__schema.directives.filter(directive => !builtinDirectives.has(directive.name))
      .map(directive => normalizeMetadata(directive, false)),
    ...byName(data.__schema.directives.filter(directive => builtinDirectives.has(directive.name)))
      .map(directive => normalizeMetadata(directive, true)),
  ];
  return {
    ...data,
    lookup: normalizeMetadata(data.lookup, false),
    __schema: { ...data.__schema, types, directives },
  };
}

function checkFacts(data: Data, expected: ReturnType<typeof fixture>, show: boolean) {
  const { __schema: schema, lookup, missing } = data;
  assert.equal(schema.description, expected.schemaDescription);
  assert.deepEqual(schema.queryType, { name: 'Root' });
  assert.deepEqual(schema.mutationType, expected.mutation ? { name: 'Write' } : null);
  assert.deepEqual(schema.subscriptionType, expected.subscription ? { name: 'Events' } : null);
  assert.equal(missing, null);
  assert.deepEqual(data.optionalScalar, expected.usesFloat ? { name: 'Float', kind: 'SCALAR' } : null);
  assert.equal(schema.types.some(type => type.name === 'Float'), expected.usesFloat);
  const root = named(schema.types, 'Root');
  assert.equal(root.kind, 'OBJECT');
  assert.deepEqual(names(root.fields), show ? ['hits', 'old', 'node'] : ['hits', 'node']);
  assert.deepEqual(lookup, { ...root, fieldsByDefault: [{ name: 'hits' }, { name: 'node' }] });
  const hits = named(root.fields, 'hits');
  assert.equal(hits.description, expected.description);
  assert.deepEqual(names(hits.args), show ? ['options', 'legacy', 'choice'] : ['options', 'choice']);
  const optionDefault = named(hits.args, 'options').defaultValue;
  assert.ok(typeof optionDefault === 'string');
  assert.equal(defaultLiteral(optionDefault), defaultLiteral(expected.options));
  assert.equal(named(hits.args, 'choice').defaultValue, null);

  const ref = expected.wrappers.reduceRight<object>(
    (ofType, kind) => ({ kind, name: null, ofType }),
    { kind: 'UNION', name: 'Hit', ofType: null },
  );
  assert.deepEqual(hits.type, ref);

  const token = named(schema.types, 'Token');
  assert.equal(token.kind, 'SCALAR');
  assert.equal(token.specifiedByURL, expected.specifiedByURL);
  assert.equal(token.description, expected.tokenDescription);
  const choice = named(schema.types, 'Choice');
  const options = named(schema.types, 'Options');
  assert.equal(choice.kind, 'INPUT_OBJECT');
  assert.equal(choice.isOneOf, expected.isOneOf);
  assert.equal(options.kind, 'INPUT_OBJECT');
  assert.equal(options.isOneOf, false);
  assert.deepEqual(names(options.inputFields), show ? ['modes', 'legacy', 'limit'] : ['modes', 'limit']);
  assert.equal(named(options.inputFields, 'modes').defaultValue, '[NEW, OTHER]');
  assert.equal(named(options.inputFields, 'limit').defaultValue, String(expected.limit));
  const mode = named(schema.types, 'Mode');
  assert.equal(mode.kind, 'ENUM');
  assert.deepEqual(names(mode.enumValues), show ? ['NEW', 'OLD', 'OTHER'] : ['NEW', 'OTHER']);

  const hit = named(schema.types, 'Hit');
  assert.equal(hit.kind, 'UNION');
  assert.deepEqual(names(hit.possibleTypes), expected.members);
  const node = named(schema.types, 'Node');
  assert.equal(node.kind, 'INTERFACE');
  assert.deepEqual(names(node.interfaces), ['Named']);
  assert.deepEqual(names(byName(node.possibleTypes)), ['Article', 'Note']);
  const note = named(schema.types, 'Note');
  assert.equal(note.kind, 'OBJECT');
  assert.deepEqual(names(note.interfaces), ['Named', 'Node']);

  const label = named(schema.directives, 'label');
  assert.equal(label.isRepeatable, expected.repeatable);
  assert.deepEqual(label.locations, expected.locations);
  assert.deepEqual(names(label.args), show ? ['text', 'old'] : ['text']);
  assert.equal(named(label.args, 'text').description, 'Human label');
  assert.deepEqual(names(schema.directives.filter(directive => !builtinDirectives.has(directive.name))),
    show ? ['label', 'retired'] : ['label']);

  if (show) {
    const retired = [
      named(root.fields, 'old'), named(hits.args, 'legacy'), named(options.inputFields, 'legacy'),
      named(mode.enumValues, 'OLD'), named(label.args, 'old'), named(schema.directives, 'retired'),
    ];
    for (const entry of retired) {
      assert.equal(entry.isDeprecated, true, entry.name);
      assert.equal(entry.deprecationReason, expected.reason, entry.name);
    }
    assert.equal(named(label.args, 'old').defaultValue, 'null');
    assert.equal(named(hits.args, 'legacy').defaultValue, 'OLD');
  }
}

test.each(differentialSeeds(16))('seed %i executes full schema introspection', async seed => {
  const expected = fixture(seed);
  let phase = 'build schemas';
  try {
    const input = parseSchema(expected.sdl);
    const native = schemaFromSDL(input);
    const types = input.definitions.flatMap(node =>
      node.kind === Kind.Schema || node.kind === Kind.DirectiveDefinition ? [] : [native.types.get(node.name)!]);
    const records = profileSchemaFromNativeTypes({ types, roots: native.roots, description: native.description }, resolveFeatures());
    const direct = extendSchema(records, {
      kind: Kind.SchemaDocument,
      definitions: input.definitions.filter(node => node.kind === Kind.DirectiveDefinition),
    });
    assert.ok(!('source' in direct) && !('document' in direct));
    assert.deepEqual(validateSchema(direct), []);
    const compat = shim.buildSchema(expected.sdl);
    const reference = stock.buildSchema(expected.sdl);
    const document = parse(source);
    const compatDocument = shim.parse(source);
    const stockDocument = stock.parse(source);
    assert.deepEqual(stock.validate(reference, stockDocument), []);
    assert.deepEqual(shim.validate(compat, compatDocument), []);

    for (const show of [true, false]) {
      const variables = show ? { show } : {};
      const engines = [
        ['stock', () => stock.execute({ schema: reference, document: stockDocument, variableValues: variables })],
        ['native', () => execute({ schema: native, document, variables })],
        ['source-free', () => execute({ schema: direct, document, variables })],
        ['shim', () => shim.execute({ schema: compat, document: compatDocument, variableValues: variables })],
      ] as const;
      let baseline: ReturnType<typeof normalize> | undefined;
      for (const [engine, run] of engines) {
        phase = `${engine}, includeDeprecated=${show}`;
        const result = await run();
        assert.equal(result.errors, undefined, JSON.stringify(result.errors));
        assert.ok(result.data);
        const data = structuredClone(result.data) as unknown as Data;
        checkFacts(data, expected, show);
        const normalized = normalize(data, engine);
        if (baseline) assert.deepEqual(normalized, baseline);
        else baseline = normalized;
      }
    }
    assert.ok(Object.getOwnPropertyDescriptor(native, 'source')?.get);
    assert.ok(Object.getOwnPropertyDescriptor(native, 'document')?.get);
  } catch (cause) {
    throw new Error(`Introspection differential seed ${seed} (${phase})\n${expected.sdl}`, { cause });
  }
});
