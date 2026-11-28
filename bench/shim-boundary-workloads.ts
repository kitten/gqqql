import {
  GraphQLError, buildSchema, executeSync, fromNativeDocument, parse, responsePathAsArray, toNativeDocument, wrapSchema,
} from '@gqqql/graphql-js';
import { parse as parseNative } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import assert from 'node:assert/strict';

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

assert.deepEqual(toNativeDocument(editable), nativeDocument);
assert.equal(toNativeDocument(lazy), toNativeDocument(lazy));
assert.equal(wrapped.getQueryType()?.getFields().item.name, 'item');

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
assert.equal(JSON.stringify(executeSync(withInfo)), JSON.stringify(expected));
assert.equal(JSON.stringify(executeSync(withoutInfo)), JSON.stringify(expected));
assert.equal(inputField.resolve, undefined);

const error = new GraphQLError('A resolver failed.', { path: ['item', 'text'], extensions: { coordinate: 'Item.text' } });
assert.deepEqual(error.toJSON().path, ['item', 'text']);

export const shimBoundaryCases = [
  { workload: 'shim AST conversion', cases: [
    { name: 'native to editable document', run: () => fromNativeDocument(nativeDocument) },
    { name: 'editable document to native', run: () => toNativeDocument(editable) },
    { name: 'lazy document to cached native', run: () => toNativeDocument(lazy) },
  ] },
  { workload: 'shim schema conversion', cases: [
    { name: 'wrap new schema identity and read a field', run: () => wrapSchema({ ...nativeSchema }).getQueryType()?.getFields().item },
    { name: 'read a cached view of an existing schema', run: () => wrapSchema(nativeSchema).getQueryType()?.getFields().item },
  ] },
  { workload: 'shim error construction', cases: [
    { name: 'GraphQLError view', run: () =>
      new GraphQLError('A resolver failed.', { path: ['item', 'text'], extensions: { coordinate: 'Item.text' } }) },
    { name: 'format a cached GraphQLError', run: () => error.toJSON() },
  ] },
  { workload: 'shim resolver info access', cases: [
    { name: 'warm execution with default property access', run: () => executeSync(withoutInfo) },
    { name: 'warm execution with resolver info reads', run: () => executeSync(withInfo) },
  ] },
];
