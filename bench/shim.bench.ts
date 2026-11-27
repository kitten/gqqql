import {
  GraphQLError, buildSchema, executeSync, fromNativeDocument, parse, responsePathAsArray, toNativeDocument, wrapSchema,
} from '@gqqql/graphql-js';
import { parse as parseNative } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

const source = 'query Bench($label: String!) { item(label: $label) { text tags } }';
const sdl = 'type Query { item(label: String!): Item! } type Item { text: String!, tags: [String!]! }';
const nativeDocument = parseNative(source);
const editable = fromNativeDocument(nativeDocument);
const lazy = parse(source);
const nativeSchema = schemaFromSDL(parseSchema(sdl));
const wrapped = wrapSchema(nativeSchema);
const schema = buildSchema(sdl);
const document = parse(source);
const resolver = () => ({ text: 'Text', tags: ['A', 'B'] });
const args = { schema, document, variableValues: { label: 'text' } };
const inputField = schema.getQueryType()!.getFields().item;
const expected = { data: { item: { text: 'Text', tags: ['A', 'B'] } } };

expect(toNativeDocument(editable)).toEqual(nativeDocument);
expect(toNativeDocument(lazy)).toBe(toNativeDocument(lazy));
expect(wrapped.getQueryType()?.getFields().item.name).toBe('item');

describe('shim AST conversion', () => {
  bench('native to editable document', () => { fromNativeDocument(nativeDocument); }, matrixOptions);
  bench('editable document to native', () => { toNativeDocument(editable); }, matrixOptions);
  bench('lazy document to cached native', () => { toNativeDocument(lazy); }, matrixOptions);
});

describe('shim schema conversion', () => {
  bench('wrap new schema identity and read a field', () => {
    wrapSchema({ ...nativeSchema }).getQueryType()?.getFields().item;
  }, matrixOptions);
  bench('read a cached view of an existing schema', () => {
    wrapSchema(nativeSchema).getQueryType()?.getFields().item;
  }, matrixOptions);
});

describe('shim error construction', () => {
  const error = new GraphQLError('A resolver failed.', { path: ['item', 'text'], extensions: { coordinate: 'Item.text' } });
  expect(error.toJSON().path).toEqual(['item', 'text']);
  bench('GraphQLError view', () => {
    new GraphQLError('A resolver failed.', { path: ['item', 'text'], extensions: { coordinate: 'Item.text' } });
  }, matrixOptions);
  bench('format a cached GraphQLError', () => { error.toJSON(); }, matrixOptions);
});

describe('shim resolver info access', () => {
  const withInfo = {
    ...args,
    fieldResolver: (_source, _args, _context, info) => {
      if (info.fieldName === 'item') {
        responsePathAsArray(info.path);
        void info.fieldNodes;
        void info.variableValues;
        return resolver();
      }
      return (_source as Record<string, unknown>)[info.fieldName];
    },
  } satisfies Parameters<typeof executeSync>[0];
  const withoutInfo = {
    ...args,
    rootValue: { item: resolver() },
  };
  expect(executeSync(withInfo)).toEqual(expected);
  expect(executeSync(withoutInfo)).toEqual(expected);
  expect(inputField.resolve).toBeUndefined();
  bench('warm execution with default property access', () => { executeSync(withoutInfo); }, matrixOptions);
  bench('warm execution with resolver info reads', () => { executeSync(withInfo); }, matrixOptions);
});
