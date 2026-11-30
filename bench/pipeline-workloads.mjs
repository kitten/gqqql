import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { serialize } from '@gqqql/runner/response';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import * as graphql from 'graphql';
import { parse as parseWeb } from '@0no-co/graphql.web';
import { argumentFieldSDL, argumentInputSDL, argumentWorkload, summarize } from './compat/argument-workloads.mjs';
import { executionWorkloads, flat, tree } from './execution-workloads.ts';

const noLocation = { noLocation: true };

function catalog(groups, breadth) {
  const products = Array.from({ length: breadth }, (_, index) => ({
    id: String(index), title: 'Product ' + index, stock: index % 5, prices: [index, index + 1],
  }));
  const aliases = Array.from({ length: groups }, (_, i) => 'category' + i);
  const query = 'query Catalog($filter: Filter!, $prices: Boolean!) { ' +
    aliases.map(name => name + ': category(filter: $filter) { ...Category }').join('\n') +
    ' } fragment Category on Category { label products { ...Product } } ' +
    'fragment Product on Product { id title stock prices @include(if: $prices) }';
  return {
    name: 'catalog ' + groups + 'x' + breadth, query,
    sdl: 'type Query { category(filter: Filter!): Category! } ' +
      'type Category { label: String! products: [Product!]! } ' +
      'type Product { id: ID! title: String! stock: Int! prices: [Int!]! } ' +
      'input Filter { ids: [ID!]! zone: String = "main" }',
    root: { category: { label: 'Catalog', products } },
    variables: { filter: { ids: products.map(product => product.id) }, prices: true },
    resolvers: {},
    expected: Object.fromEntries(aliases.map(name => [name, { label: 'Catalog', products }])),
  };
}

const documents = [
  ...executionWorkloads.filter(({ name }) =>
    ['flat 1', 'flat 1000', 'few resolvers', 'nested arrays', 'deep narrow 18'].includes(name)),
  catalog(12, 24), catalog(72, 48), catalog(192, 1),
];

function wideDocument(width) {
  const keys = Array.from({ length: width }, (_, i) => 'value' + i);
  return {
    name: 'wide document ' + width,
    sdl: 'type Query { value: Int! }',
    query: '{\n' + keys.map(key => '  ' + key + ': value').join('\n') + '\n}',
    root: { value: 17 },
    resolvers: {},
    expected: Object.fromEntries(keys.map(key => [key, 17])),
  };
}

function fragmentDocument(width) {
  const keys = Array.from({ length: width }, (_, i) => 'part' + i);
  const rows = [];
  for (let start = 0; start < keys.length; start += 64) {
    const batch = keys.slice(start, start + 64);
    const name = 'row' + rows.length;
    const selection = name + ': row { ' + batch.map(key => '...' + key).join(' ') + ' }';
    const result = { id: 'r1', ...Object.fromEntries(batch.map(key => [key, 17])) };
    rows.push({ name, selection, result });
  }
  return {
    name: 'fragment fan-out ' + width,
    sdl: 'type Query { row: Row! } type Row { id: ID! value: Int! }',
    query: '{ ' + rows.map(row => row.selection).join('\n') + ' }\n' +
      keys.map(key => 'fragment ' + key + ' on Row { ...identity ' + key + ': value }').join('\n') +
      '\nfragment identity on Row { id }',
    root: { row: { id: 'r1', value: 17 } },
    resolvers: {},
    expected: Object.fromEntries(rows.map(row => [row.name, row.result])),
  };
}

export function scaledDocuments() {
  return [
    catalog(72, 48), catalog(192, 1), catalog(144, 96), catalog(768, 1),
    flat(10_000), flat(50_000), tree(216), tree(24, 512),
    fragmentDocument(128), fragmentDocument(1024), wideDocument(1024), wideDocument(8192),
  ];
}

export function argumentScaleCases() {
  const sdl = `type Query { ${argumentFieldSDL} } ${argumentInputSDL}`;
  const resolvers = { 'Query.summarize': summarize };
  return [16, 192].flatMap(width => [false, true].map(mixed => {
    const { query, variables, data: expected } = argumentWorkload(width, mixed);
    const name = (mixed ? 'mixed arguments ' : 'literal arguments ') + width;
    const fixture = { name, sdl, query, variables, expected, resolvers };
    const [{ cases }] = pipelineCases(undefined, [fixture]);
    const { schema, reference, expectedBytes } = prepare(fixture);
    const document = parse(query);
    const referenceDocument = graphql.parse(query, { noLocation: true });
    const run = () => serialize(execute({ schema, document, variables, resolvers }));
    const runReference = () => JSON.stringify(graphql.executeSync({
      schema: reference, document: referenceDocument, variableValues: variables,
    }));
    assert.equal(run(), expectedBytes, name);
    assert.equal(runReference(), expectedBytes, name);
    return { workload: name, cases: [
      ...cases.filter(({ name }) => name.endsWith('pipeline')),
      { name: 'gqqql warm', run },
      { name: 'graphql-js 17 warm', run: runReference },
    ] };
  }));
}

function asyncFixture(fixture, fields, name) {
  const resolvers = { ...fixture.resolvers };
  for (const field of fields) {
    const read = resolvers[field];
    resolvers[field] = async (parent, args) => read(parent, args);
  }
  return { ...fixture, name, resolvers };
}

export async function* asyncPipelineCases() {
  const fixtures = [
    ...[10_000, 50_000].map(size =>
      asyncFixture(flat(size), ['Widget.id', 'Widget.label'], 'async flat ' + size)),
    asyncFixture(flat(10_000), ['Widget.id'], 'mixed flat 10000'),
    asyncFixture(tree(24, 512), ['Widget.id', 'Widget.child'], 'async tree 24x512'),
  ];
  for (const fixture of fixtures) {
    const { schema, reference, expectedBytes } = prepare(fixture);
    const { name, query, root, variables, resolvers } = fixture;
    const run = async () => {
      const document = parse(query);
      const errors = validate(schema, document);
      if (errors.length) throw new Error(JSON.stringify(errors));
      const result = execute({ schema, document, root, variables,
        ...(omitInfo ? { plainResolvers: resolvers } : { resolvers }) });
      assert('then' in result, 'Expected asynchronous execution');
      return serialize(await result);
    };
    const runReference = async () => {
      const document = graphql.parse(query, { noLocation: true });
      const errors = graphql.validate(reference, document);
      if (errors.length) throw new Error(JSON.stringify(errors));
      const result = graphql.execute({ schema: reference, document, rootValue: root, variableValues: variables });
      assert('then' in result, 'Expected asynchronous reference execution');
      return JSON.stringify(await result);
    };
    assert.equal(await run(), expectedBytes, name);
    assert.equal(await runReference(), expectedBytes, name);
    yield { workload: name, cases: [
      { name: 'gqqql pipeline', run, asynchronous: true },
      { name: 'graphql-js 17 pipeline', run: runReference, asynchronous: true },
    ] };
  }
}

const direct = (_stage, run) => run();
const omitInfo = process.env.GQQQL_PLAIN_RESOLVERS === '1';

function prepare({ sdl, resolvers, expected }) {
  const schema = schemaFromSDL(parseSchema(sdl));
  const reference = graphql.buildSchema(sdl);
  for (const [coordinate, resolve] of Object.entries(resolvers)) {
    const [object, field] = coordinate.split('.');
    const type = reference.getType(object);
    assert(graphql.isObjectType(type));
    type.getFields()[field].resolve = resolve;
  }
  const expectedBytes = JSON.stringify({ data: expected });
  return { schema, reference, expectedBytes };
}

export function pipelineCases(measure = direct, fixtures = documents, referenceMeasure) {
  return fixtures.map(({ name, sdl, query, root, variables, resolvers, expected }) => {
    const { schema, reference, expectedBytes } = prepare({ sdl, resolvers, expected });
    const run = () => {
      const document = measure('parse', () => parse(query));
      const errors = measure('validate', () => validate(schema, document));
      if (errors.length) throw new Error(JSON.stringify(errors));
      const result = measure('execute', () => execute({ schema, document, root, variables, ...(omitInfo ? { plainResolvers: resolvers } : { resolvers }) }));
      if ('then' in result) throw new Error('Expected a synchronous execution fixture.');
      return measure('serialise', () => serialize(result));
    };
    const runReference = referenceMeasure ? () => {
      const document = referenceMeasure('parse', () => graphql.parse(query, { noLocation: true }));
      const errors = referenceMeasure('validate', () => graphql.validate(reference, document));
      if (errors.length) throw new Error(JSON.stringify(errors));
      const result = referenceMeasure('execute', () =>
        graphql.executeSync({ schema: reference, document, rootValue: root, variableValues: variables }));
      return referenceMeasure('serialise', () => JSON.stringify(result));
    } : () => {
      const document = graphql.parse(query, { noLocation: true });
      const errors = graphql.validate(reference, document);
      if (errors.length) throw new Error(JSON.stringify(errors));
      return JSON.stringify(graphql.executeSync({ schema: reference, document, rootValue: root, variableValues: variables }));
    };
    assert.equal(run(), expectedBytes, name);
    assert.equal(runReference(), expectedBytes, name);
    return {
      workload: name, run, runReference,
      queryBytes: Buffer.byteLength(query), resultBytes: Buffer.byteLength(expectedBytes),
      cases: [
        { name: 'gqqql pipeline', run },
        { name: 'graphql-js 17 pipeline', run: runReference },
        { name: 'gqqql parse', run: () => parse(query) },
        { name: 'graphql.web parse', run: () => parseWeb(query, noLocation) },
        { name: 'graphql-js 17 parse', run: () => graphql.parse(query, noLocation) },
      ],
    };
  });
}
