import { buildTestSchema } from '../../../../verification/helpers/schema';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it } from 'vitest';
import { execute, executeIncrementally, subscribe } from '../index';
import { findOperationRecipe } from '../operation-recipe';

const schema = buildTestSchema(`
  enum State { A B OTHER }
  enum Tag { A B }
  type Query { rows: [Row], state: State, states: [State], required: [State!] }
  type Row { state: State!, states: [State], tag: Tag, text: String }
  type Subscription { changed(state: State!): State! }
`);
const swap = new Map([
  [
    'State',
    new Map([
      ['A', 'B'],
      ['B', 'A'],
    ]),
  ],
]);
const mapped = new Map([['State', new Map([['A', 'a']])]]);

it('shares a structural projection while alternating result mappings on properties and lists', () => {
  const document = parse('{ rows { state states tag text } }');
  for (let round = 0; round < 3; round++) {
    for (const [enumValues, value] of [
      [swap, 'B'],
      [mapped, 'a'],
      [undefined, 'A'],
    ] as const) {
      const row = { state: value, states: [value, null, 'OTHER'], tag: 'A', text: 'B' };
      expect(execute({ schema, document, enumValues, root: { rows: [row] } })).toEqual({
        data: { rows: [{ ...row, state: 'A', states: ['A', null, 'OTHER'] }] },
      });
    }
  }
  expect(
    findOperationRecipe(document, schema, null)?.projection?.coordinates.has('Row.state'),
  ).toBe(true);
  const rows = [{ state: 'a', states: ['A', 'a'] }, { state: 'A' }];
  const result = execute({ schema, document, enumValues: mapped, root: { rows } });
  expect(result).toMatchObject({
    data: { rows: [{ state: 'A', states: [null, 'A'] }, null] },
    errors: [{ path: ['rows', 1, 'state'] }, { path: ['rows', 0, 'states', 0] }],
  });
});

it('maps plain roots, batch columns and suspended list items with normal null propagation', async () => {
  const document = parse('{ state }');
  for (const enumValues of [swap, undefined, swap]) {
    expect(
      execute({ schema, document, enumValues, plainResolvers: { 'Query.state': () => 'B' } }),
    ).toEqual({ data: { state: enumValues ? 'A' : 'B' } });
  }
  const request = {
    schema,
    document: parse('{rows { state } required states}'),
    enumValues: mapped,
    root: { rows: [{}, {}], required: ['a', Promise.resolve('A')], states: ['a', 'B', false] },
    batchResolvers: { 'Row.state': () => ['a', Promise.resolve('A')] },
  };
  for (let i = 0; i < 3; i++) {
    const result = await execute(request);
    expect(result.data).toEqual({
      rows: [{ state: 'A' }, null],
      required: null,
      states: ['A', 'B', null],
    });
    expect(result.errors?.map(error => error.path)).toEqual(
      expect.arrayContaining([
        ['required', 1],
        ['states', 2],
        ['rows', 1, 'state'],
      ]),
    );
  }
});

it('uses the same enum mapping for initial, streamed and deferred values', async () => {
  const request = {
    schema: withIncrementalDirectives(schema),
    document: parse('{ states @stream(initialCount: 1) ... @defer { state } }'),
    enumValues: swap,
    root: { states: ['A', 'B', 'OTHER'], state: 'B' },
  };
  for (let i = 0; i < 3; i++) {
    const delivery = await executeIncrementally(request);
    if (!('next' in delivery)) throw new Error(JSON.stringify(delivery));
    const payloads = [];
    for await (const payload of delivery) payloads.push(payload);
    expect(payloads[0]).toMatchObject({ data: { states: ['B'] } });
    const patches = payloads.flatMap(p => ('incremental' in p ? (p.incremental ?? []) : []));
    expect(patches).toContainEqual(expect.objectContaining({ items: ['A', 'OTHER'] }));
    expect(patches).toContainEqual(expect.objectContaining({ data: { state: 'A' } }));
  }
});

it('maps the subscription source argument and retains the snapshot across events', async () => {
  const members = new Map([
    ['A', 'B'],
    ['B', 'A'],
  ]);
  const seen: unknown[] = [];
  const stream = await subscribe({
    schema,
    document: parse('subscription($s:State! = A) {changed(state:$s)}'),
    enumValues: new Map([['State', members]]),
    subscribeResolvers: {
      'Subscription.changed': async function* (_, args) {
        seen.push(args.state);
        yield { changed: 'A' };
        yield { changed: 'B' };
      },
    },
  });
  if (!('next' in stream)) throw new Error(JSON.stringify(stream));
  members.clear();
  const results = [];
  for await (const event of stream) results.push(event);
  expect(seen).toEqual(['B']);
  expect(results).toEqual([{ data: { changed: 'B' } }, { data: { changed: 'A' } }]);
});

it('keeps input defaults local when the same document changes mappings', () => {
  const schema = buildTestSchema(`
    enum State { A B OTHER }
    input Filter { states: [State!]! = A }
    type Query { find(filter: Filter = {}): String! }
  `);
  const document = parse(
    'query($s: State = A) { first:find second:find(filter:{states:[$s, A]}) }',
  );
  for (const [enumValues, expected] of [
    [swap, 'B'],
    [mapped, 'a'],
    [swap, 'B'],
    [undefined, 'A'],
  ] as const) {
    const result = execute({
      schema,
      document,
      enumValues,
      plainResolvers: {
        'Query.find': (_, { filter }: { filter: { states: string[] } }) => filter.states.join(''),
      },
    });
    expect(result).toEqual({ data: { first: expected, second: expected + expected } });
  }
  expect(findOperationRecipe(document, schema, null)).toBeTruthy();
});
