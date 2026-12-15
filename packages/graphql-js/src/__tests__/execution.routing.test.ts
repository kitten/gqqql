import { expect, test } from 'vitest';
import {
  buildSchema, execute, executeSync, parse, type GraphQLObjectType,
} from '../index';

test('keeps predicate order and later failures after a synchronous match', async () => {
  const schema = buildSchema('union Item = A | B type A { a: Int } type B { b: Int } type Query { item: Item }');
  const request = { schema, document: parse('{ item { __typename } }'), rootValue: { item: {} } };
  const a = schema.getType('A') as GraphQLObjectType;
  const b = schema.getType('B') as GraphQLObjectType;
  a.isTypeOf = b.isTypeOf = () => true;
  expect(executeSync(request)).toEqual({ data: { item: { __typename: 'A' } } });
  a.isTypeOf = async () => true;
  expect(await execute(request)).toEqual({ data: { item: { __typename: 'A' } } });
  a.isTypeOf = () => true;
  b.isTypeOf = async () => { throw new Error('later predicate'); };
  expect((await execute(request)).errors?.[0]).toMatchObject({ message: 'later predicate', path: ['item'] });
});
