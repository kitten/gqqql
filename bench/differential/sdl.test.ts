// @ref LLP 0004#tests-that-are-not-model-checking
import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { extendSchema, printSchema, schemaFromSDL, validateSchema, type Schema } from '@gqqql/schema';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import * as stock from 'graphql';
import { test } from 'vitest';

import { differentialSeeds } from './seeds';

const seeds = differentialSeeds(16);

function fixture(seed: number) {
  const suffix = seed.toString(36);
  const tag = `tag_${suffix}`;
  const explicitRoots = (seed & 1) === 0;
  const describedSchema = explicitRoots && (seed & 16) !== 0;
  const taggedSchema = explicitRoots && (seed & 32) !== 0;
  const query = explicitRoots ? `Read_${suffix}` : 'Query';
  const mutation = explicitRoots ? `Write_${suffix}` : 'Mutation';
  const name = `Item_${suffix}`;
  const choice = (seed & 2) === 0 ? 'ACTIVE' : 'STAGED';
  const list = (seed & 4) === 0 ? '[]' : `[${seed % 997}, null]`;
  const label = JSON.stringify(`seed ${suffix} "quoted" \\ 🚀`);
  const url = JSON.stringify(`https://example.test/scalars/${suffix}`);
  const base = `
    ${explicitRoots ? `${describedSchema ? `"Schema ${suffix}" ` : ''}schema { query: ${query} }
      type Mutation { ignored: Boolean }` : ''}
    "Marks schema elements" directive @${tag}(label: String = ${label}) repeatable on SCHEMA | OBJECT | FIELD_DEFINITION
    scalar Token
    interface Node { id: ID! }
    interface Labeled { label: String! }
    type ${name} implements Node @${tag}(label: "base") { id: ID! }
    type Other implements Node { id: ID! }
    union Result = ${name}
    enum Status { ACTIVE STAGED }
    input Options {
      status: Status = ${choice}
      numbers: [Int] = ${list}
      nullable: String = null
      omitted: String
    }
    input Selector @oneOf { id: ID, status: Status }
    type ${query} {
      "Lookup ${suffix}"
      lookup(options: Options = {status: ${choice}, numbers: ${list}}, selector: Selector): [Result!]!
    }
  `;
  const extension = `
    ${explicitRoots ? `extend schema ${taggedSchema ? `@${tag}(label: "root") ` : ''}{ mutation: ${mutation} }` : ''}
    type ${mutation} { change: Status }
    extend scalar Token @specifiedBy(url: ${url})
    extend interface Labeled { note: String }
    extend type ${name} implements Labeled @${tag}(label: "extension") {
      label: String!
      note: String
    }
    extend union Result = Other
    extend enum Status { PAUSED @deprecated(reason: "old status") }
    extend input Options { token: Token, legacy: Int = 1 @deprecated }
    extend type ${query} {
      token: Token @${tag}(label: "field")
      old(limit: Int = 2 @deprecated(reason: "old limit"), status: Status = PAUSED): String @deprecated
    }
  `;
  return { base, extension, tag, name, query, explicitRoots, taggedSchema, extensionsFirst: (seed & 8) !== 0 };
}

const signatureQuery = `{
  __schema {
    description
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      name kind description specifiedByURL isOneOf
      interfaces { name }
      possibleTypes { name }
      enumValues(includeDeprecated: true) { name description isDeprecated deprecationReason }
      inputFields(includeDeprecated: true) { ...Input }
      fields(includeDeprecated: true) {
        name description isDeprecated deprecationReason type { ...Ref }
        args(includeDeprecated: true) { ...Input }
      }
    }
    directives {
      name description isRepeatable locations
      args(includeDeprecated: true) { ...Input }
    }
  }
}
fragment Input on __InputValue {
  name description defaultValue isDeprecated deprecationReason type { ...Ref }
}
fragment Ref on __Type {
  name kind ofType { name kind ofType { name kind ofType { name kind ofType { name kind } } } }
}`;

const nativeQuery = parse(signatureQuery);
const shimQuery = shim.parse(signatureQuery);
const stockQuery = stock.parse(signatureQuery);

function namedEntries(value: unknown): value is { name: string }[] {
  return Array.isArray(value) && value.every(entry => typeof entry?.name === 'string');
}

function comparedMetadata(value: unknown): unknown {
  if (Array.isArray(value)) {
    if (namedEntries(value)) {
      return [...value].sort((a, b) => a.name.localeCompare(b.name)).map(comparedMetadata);
    }
    return [...value].sort();
  }
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key, key === 'defaultValue' && typeof child === 'string'
      ? normalizedDefault(child)
      : comparedMetadata(child),
  ]));
}

function normalizedDefault(source: string): string {
  const value = stock.visit(stock.parseValue(source), {
    ObjectValue: {
      leave(node) {
        return { ...node, fields: [...node.fields].sort((a, b) => a.name.value.localeCompare(b.name.value)) };
      },
    },
    StringValue(node) {
      return { ...node, block: false };
    },
  });
  return stock.stripIgnoredCharacters(stock.print(value));
}

function signature(result: { data?: unknown; errors?: readonly { message: string }[] }, tag: string) {
  assert.deepEqual(result.errors ?? [], [], 'Schema introspection succeeds');
  const data = result.data as { __schema?: { types?: unknown; directives?: unknown } } | undefined;
  assert.ok(data?.__schema);
  const { types, directives, ...roots } = data.__schema;
  assert.ok(namedEntries(types) && namedEntries(directives));
  assert.ok(directives.some(directive => directive.name === tag), 'Custom directive remains defined');
  return {
    ...roots,
    // @ref LLP 0007#introspection-and-coordinates
    types: comparedMetadata(types.filter(({ name }) =>
      !name.startsWith('__') && !stock.specifiedScalarTypes.some(type => type.name === name))),
    directives: comparedMetadata(directives.filter(({ name }) => name === tag)),
  };
}

async function nativeSignature(schema: ReturnType<typeof schemaFromSDL>, tag: string) {
  assert.deepEqual(validateSchema(schema), [], 'Native schema is valid');
  return signature(await execute({ schema, document: nativeQuery }), tag);
}

function shimSignature(schema: shim.GraphQLSchema, tag: string) {
  assert.deepEqual(shim.validateSchema(schema), [], 'Shim schema is valid');
  return signature(shim.executeSync({ schema, document: shimQuery }), tag);
}

function stockSignature(schema: stock.GraphQLSchema, tag: string) {
  assert.deepEqual(stock.validateSchema(schema), [], 'GraphQL.js schema is valid');
  return signature(stock.executeSync({ schema, document: stockQuery }), tag);
}

function appliedTags(schema: Schema, { tag, name, query }: ReturnType<typeof fixture>) {
  return schema.document.definitions.flatMap(definition => {
    if ('operations' in definition) return labels('schema', definition.directives);
    if ('name' in definition && 'interfaces' in definition) {
      if (definition.name === name) return labels(name, definition.directives);
      if (definition.name === query) {
        return definition.fields.flatMap(field => labels(`${query}.${field.name}`, field.directives));
      }
    }
    return [];
  }).sort();

  function labels(site: string, directives: Schema['document']['definitions'][number]['directives']) {
    return directives.filter(directive => directive.name === tag).map(directive => {
      const label = directive.arguments.find(argument => argument.name === 'label')?.value;
      assert.ok(label && 'value' in label && typeof label.value === 'string');
      return `${site}: ${label.value}`;
    });
  }
}

function sdlFailure(seed: number, phase: string, source: string, cause: unknown): Error {
  const assertion = cause instanceof assert.AssertionError ? cause : Object.assign(
    new assert.AssertionError({ message: 'Unexpected SDL exception', actual: cause, expected: undefined }),
    { cause },
  );
  return new Error(`SDL differential seed ${seed}, ${phase}\nSDL: ${source}`, { cause: assertion });
}

test('seeded SDL builds and printer round trips preserve schema semantics', async () => {
  for (const seed of seeds) {
    const input = fixture(seed);
    const { base, extension, tag, name, query, extensionsFirst, explicitRoots, taggedSchema } = input;
    const source = extensionsFirst ? extension + base : base + extension;
    let phase = 'initial build';
    try {
      const native = schemaFromSDL(parseSchemaExtension(source));
      const compat = shim.buildSchema(source);
      const reference = stock.buildSchema(source);
      const expected = stockSignature(reference, tag);
      assert.deepEqual(await nativeSignature(native, tag), expected, 'Native build signature');
      assert.deepEqual(shimSignature(compat, tag), expected, 'Shim build signature');

      phase = 'extension of an existing schema';
      assert.deepEqual(await nativeSignature(extendSchema(
        schemaFromSDL(parseSchemaExtension(base)), parseSchemaExtension(extension),
      ), tag), expected, 'Native extended schema');
      assert.deepEqual(shimSignature(shim.extendSchema(shim.buildSchema(base), shim.parse(extension)), tag),
        expected, 'Shim extended schema');
      assert.deepEqual(stockSignature(stock.extendSchema(stock.buildSchema(base), stock.parse(extension)), tag),
        // @ref LLP 0007#schema-validation
        explicitRoots ? expected : { ...expected, mutationType: null }, 'GraphQL.js extended schema');

      phase = 'merged directive applications';
      const tags = [`${name}: base`, `${name}: extension`, `${query}.token: field`];
      if (taggedSchema) tags.push('schema: root');
      tags.sort();
      assert.deepEqual(appliedTags(native, input), tags, 'Builder merges repeatable directive applications');
      for (const [printer, print, expectedTags] of [
        ['native', () => printSchema(native), tags],
        ['shim', () => shim.printSchema(compat), tags],
        ['GraphQL.js', () => stock.printSchema(reference), []],
      ] as const) {
        phase = `${printer} printer`;
        const printed = print();
        phase = `${printer} print and rebuild\nPrinted SDL: ${printed}`;
        const rebuilt = schemaFromSDL(parseSchemaExtension(printed));
        assert.deepEqual(await nativeSignature(rebuilt, tag), expected, 'Native rebuild signature');
        assert.deepEqual(shimSignature(shim.buildSchema(printed), tag), expected, 'Shim rebuild signature');
        assert.deepEqual(stockSignature(stock.buildSchema(printed), tag), expected, 'GraphQL.js rebuild signature');
        assert.deepEqual(appliedTags(rebuilt, input), expectedTags, 'Printer-specific applied directives');
      }
    } catch (cause) {
      throw sdlFailure(seed, phase, source, cause);
    }
  }
}, 120_000);

test('seeded invalid SDL and schema rules reject independently of diagnostic wording', () => {
  for (const seed of seeds) {
    const type = `Entry_${seed.toString(36)}`;
    const base = `type Query { entry: ${type} } type ${type} { id: ID }`;
    for (const [code, source, stage] of [
      ['extensionTargetDefined', `${base} extend type Missing_${type} { extra: Int }`, 'build'],
      ['extensionItemsNew', `${base} extend type ${type} { id: ID }`, 'build'],
      ['extensionDirectivesNotReapplied',
        `${base} directive @mark on OBJECT extend type ${type} @mark extend type ${type} @mark`, 'build'],
      ['oneOfFieldNoDefault', `${base} input Choice_${type} @oneOf { id: ID = "x" }`, 'validate'],
      ['inputObjectUnbreakableCycle', `${base} input Link_${type} { next: Link_${type}! }`, 'validate'],
    ] as const) {
      try {
        const native = schemaFromSDL(parseSchemaExtension(source));
        if (stage === 'build') {
          assert.ok(native.buildErrors.some(error => error.code === code), `Native builder rejects via ${code}`);
          const compatDocument = shim.parse(source);
          const stockDocument = stock.parse(source);
          assert.throws(() => shim.buildASTSchema(compatDocument), shim.GraphQLError);
          assert.throws(() => stock.buildASTSchema(stockDocument), Error);
        } else {
          assert.deepEqual(native.buildErrors, [], 'Native construction succeeds before schema validation');
          assert.ok(validateSchema(native).some(error => error.code === code), `Native validation rejects via ${code}`);
          assert.ok(shim.validateSchema(shim.buildSchema(source)).length > 0, 'Shim validation rejects');
          assert.ok(stock.validateSchema(stock.buildSchema(source)).length > 0, 'GraphQL.js validation rejects');
        }
      } catch (cause) {
        throw sdlFailure(seed, code, source, cause);
      }
    }
  }
}, 120_000);
