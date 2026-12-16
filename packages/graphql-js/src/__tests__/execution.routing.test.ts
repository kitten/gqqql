import { expect, test } from 'vitest';
import {
  buildSchema,
  defaultFieldResolver,
  execute,
  executeSync,
  parse,
  type GraphQLEnumType,
  type GraphQLObjectType,
} from '../index';

test('keeps predicate order and later failures after a synchronous match', async () => {
  const schema = buildSchema(
    'union Item = A | B type A { a: Int } type B { b: Int } type Query { item: Item }',
  );
  const request = { schema, document: parse('{ item { __typename } }'), rootValue: { item: {} } };
  const a = schema.getType('A') as GraphQLObjectType;
  const b = schema.getType('B') as GraphQLObjectType;
  a.isTypeOf = b.isTypeOf = () => true;
  expect(executeSync(request)).toEqual({ data: { item: { __typename: 'A' } } });
  a.isTypeOf = async () => true;
  expect(await execute(request)).toEqual({ data: { item: { __typename: 'A' } } });
  a.isTypeOf = () => true;
  b.isTypeOf = async () => {
    throw new Error('later predicate');
  };
  expect((await execute(request)).errors?.[0]).toMatchObject({
    message: 'later predicate',
    path: ['item'],
  });
});

test('keeps composite callback arguments fresh across alternating fields and aliases', () => {
  const schema = buildSchema(`
    type Query { rows: [Row] }
    type Row { a(x: Int): Item b(y: Int): Item }
    type Item { value: Int }
  `);
  const document = parse('{ rows { a { value } b(y: 2) { value } again: a(x: 3) { value } } }');
  const fields = (schema.getType('Row') as GraphQLObjectType).getFields();
  const calls = new Set();
  fields.a.resolve = fields.b.resolve = (_, args, __, info) => {
    expect(Object.getPrototypeOf(args)).toBeNull();
    expect(info.path.typename).toBe('Row');
    calls.add(args);
    const value = args.x ?? args.y ?? 1;
    Object.assign(args, { x: 99 });
    return { value };
  };
  const row = { a: { value: 1 }, b: { value: 2 }, again: { value: 3 } };
  expect(executeSync({ schema, document, rootValue: { rows: [{}, {}] } })).toEqual({
    data: { rows: [row, row] },
  });
  expect(calls.size).toBe(6);
});

test('serializes live enum values and preserves failures on individual list items', async () => {
  const schema = buildSchema('enum State { A B } type Query { states: [State] }');
  const state = schema.getType('State') as GraphQLEnumType;
  const document = parse('{ states }');
  const result = executeSync({ schema, document, rootValue: { states: ['A', 'bad'] } });
  expect(result.data).toEqual({ states: ['A', null] });
  expect(result.errors?.[0]).toMatchObject({
    message: 'Invalid output value for enum State.',
    path: ['states', 1],
    originalError: expect.any(TypeError),
  });
  state.getValue('A')!.value = NaN;
  state.getValue('B')!.value = -0;
  const states = [NaN, Promise.resolve(0), null];
  expect(await execute({ schema, document, rootValue: { states } })).toEqual({
    data: { states: ['A', 'B', null] },
  });
});

test('preserves property order and method receivers with the explicit default resolver', () => {
  const schema = buildSchema('type Query { rows: [Row] } type Row { a: Int b: Int }');
  const document = parse('{ rows { a b } }');
  const calls: string[] = [];
  const rows = [1, 2].map(id => ({
    id,
    get a() {
      calls.push('a' + id);
      return id;
    },
    b() {
      calls.push('b' + this.id);
      return this.id;
    },
  }));
  const request = { schema, document, rootValue: { rows } };
  for (const fieldResolver of [defaultFieldResolver, undefined, defaultFieldResolver]) {
    calls.length = 0;
    expect(executeSync({ ...request, fieldResolver })).toEqual({
      data: {
        rows: [
          { a: 1, b: 1 },
          { a: 2, b: 2 },
        ],
      },
    });
    if (fieldResolver) expect(calls).toEqual(['a1', 'a2', 'b1', 'b2']);
  }
});
