import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { serialize } from '@gqqql/response';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import * as graphql from 'graphql';
import { parse as parseWeb } from '@0no-co/graphql.web';
import { executionWorkloads } from './execution-workloads.ts';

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

const direct = (_stage, run) => run();
const omitInfo = process.env.GQQQL_PLAIN_RESOLVERS === '1';

export function pipelineCases(measure = direct) {
  return documents.map(({ name, sdl, query, root, variables, resolvers, expected }) => {
    const schema = schemaFromSDL(parseSchema(sdl));
    const reference = graphql.buildSchema(sdl);
    for (const [coordinate, resolve] of Object.entries(resolvers)) {
      const [object, field] = coordinate.split('.');
      const type = reference.getType(object);
      assert(graphql.isObjectType(type));
      type.getFields()[field].resolve = resolve;
    }
    const expectedBytes = JSON.stringify({ data: expected });
    const run = () => {
      const document = measure('parse', () => parse(query));
      const errors = measure('validate', () => validate(schema, document));
      if (errors.length) throw new Error(JSON.stringify(errors));
      const result = measure('execute', () => execute({ schema, document, root, variables, ...(omitInfo ? { plainResolvers: resolvers } : { resolvers }) }));
      if ('then' in result) throw new Error('Expected a synchronous execution fixture.');
      return measure('serialise', () => serialize(result));
    };
    const runReference = () => {
      const document = graphql.parse(query, { noLocation: true });
      const errors = graphql.validate(reference, document);
      if (errors.length) throw new Error(JSON.stringify(errors));
      return JSON.stringify(graphql.executeSync({ schema: reference, document, rootValue: root, variableValues: variables }));
    };
    assert.equal(run(), expectedBytes, name);
    assert.equal(runReference(), expectedBytes, name);
    return {
      workload: name, run,
      cases: [
        { name: 'gqqql pipeline', run },
        { name: 'graphql-js 17 pipeline', run: runReference },
        { name: 'gqqql parse', run: () => parse(query) },
        { name: 'graphql.web parse', run: () => parseWeb(query) },
      ],
    };
  });
}
