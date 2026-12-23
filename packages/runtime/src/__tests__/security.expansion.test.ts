import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0018#execution-and-delivery
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, test, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createRunner } from '../runner';
import { createWebSocketRunner } from '../websocket';

const schema = buildTestSchema(`
  type Query { rows: [Row!] matrix: [[Int]] }
  type Row { id: Int owner: Row children: [Row!] values: [Int] }
  type Mutation { rows: [Row!] write: Int }
  type Subscription { rows: [Row!] }
`);

const error = {
  message: 'GraphQL operation exceeds maxNestedListExpansion.',
  extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
};
const stopped = { data: null, errors: [error] };
function security(maxNestedListExpansion: number) {
  return { limits: { maxNestedListExpansion } };
}

test('validates application and introspection ceilings at construction', () => {
  for (const value of [0, -1, NaN, 1.1, Number.MAX_SAFE_INTEGER + 1]) {
    for (const group of ['limits', 'introspection']) {
      const options = { schema, security: { [group]: { maxNestedListExpansion: value } } };
      expect(() => createRunner(options)).toThrow(RangeError);
      expect(() => createWebSocketRunner(options)).toThrow(RangeError);
    }
  }
});

test('leaves first-list items and ordinary descendants free, including across aliases', async () => {
  const rows = Array.from({ length: 80 }, (_, id) => ({ id, owner: { id } }));
  const runner = createRunner({ schema, root: { rows }, security: security(1) });
  const query = '{ rows { id owner { id } } more: rows { id owner { id } } }';
  expect((await runner.run({ query })).result).toEqual({ data: { rows, more: rows } });
});

test.each(['properties', 'callbacks', 'batches', 'fallback'])(
  'counts nested fields, items and descendants on cold and reused plans with %s',
  async mode => {
    const query = '{ rows { owner { children { id owner { id } } } } }';
    const child = { id: mode === 'fallback' ? Promise.resolve(1) : 1, owner: { id: 2 } };
    const root = { rows: [{ owner: { children: [child, child] } }, { owner: { children: [] } }] };
    for (const limit of [10, 9]) {
      const runner = createRunner({
        schema,
        root,
        security: security(limit),
        plainResolvers: mode === 'callbacks' ? { 'Row.id': obj => obj.id } : undefined,
        batchResolvers:
          mode === 'batches' ? { 'Row.id': (_, rows) => rows.map(row => row.id) } : undefined,
      });
      for (let i = 0; i < 3; i++) {
        const { result } = await runner.run({ query });
        if (limit === 9) expect(result).toEqual(stopped);
        else
          expect(result).toEqual({
            data: {
              rows: [
                {
                  owner: {
                    children: [
                      { id: 1, owner: { id: 2 } },
                      { id: 1, owner: { id: 2 } },
                    ],
                  },
                },
                { owner: { children: [] } },
              ],
            },
          });
      }
    }
  },
);

test('reserves empty list fields before batch dispatch and stops serial mutations', async () => {
  const batch = vi.fn(() => [[], [], []]);
  const write = vi.fn(() => 1);
  const runner = createRunner({
    schema,
    root: { rows: [{}, {}, {}] },
    security: security(2),
    batchResolvers: { 'Row.values': batch },
    plainResolvers: { 'Mutation.write': write },
  });
  const query = 'mutation { rows { values } write }';
  expect((await runner.run({ query })).result).toEqual(stopped);
  expect(batch).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

test('shares the budget across aliases, merges, fragments and null list results', async () => {
  const query = '{ rows { values ...F other: values } } fragment F on Row { values }';
  for (const limit of [3, 4]) {
    const runner = createRunner({
      schema,
      root: { rows: [{ values: null }, { values: [] }] },
      security: security(limit),
    });
    expect((await runner.run({ query })).result).toEqual(
      limit === 3
        ? stopped
        : {
            data: {
              rows: [
                { values: null, other: null },
                { values: [], other: [] },
              ],
            },
          },
    );
  }
});

test('counts nested list wrappers, including empty lists and null entries', async () => {
  const root = { matrix: [[null, 2], []] };
  for (const limit of [3, 4]) {
    const runner = createRunner({ schema, root, security: security(limit) });
    expect((await runner.run({ query: '{ matrix }' })).result).toEqual(
      limit === 3 ? stopped : { data: root },
    );
  }
});

test('uses the same default on open and trusted runners and accepts Infinity', async () => {
  const query = '{ rows { values } }';
  const root = { rows: [{ values: new Array(50_000).fill(0) }] };
  const open = createRunner({ schema, root });
  const trusted = createRunner({ schema, root, trustedDocuments: new Map([['id', query]]) });
  expect((await open.run({ query })).result).toEqual(stopped);
  expect((await trusted.run({ documentId: 'id' })).result).toEqual(stopped);
  const unlimited = createRunner({ schema, root, security: security(Infinity) });
  expect((await unlimited.run({ query })).result.data?.rows).toHaveLength(1);
});

test('keeps introspection charges separate in mixed operations', async () => {
  const query = '{ rows { values } __type(name:"Query") { fields { args { name } } } }';
  for (const [ordinary, introspection] of [
    [2, 2],
    [1, 2],
    [2, 1],
  ]) {
    const runner = createRunner({
      schema,
      root: { rows: [{ values: [1] }] },
      security: { ...security(ordinary), introspection: { maxNestedListExpansion: introspection } },
    });
    const { result } = await runner.run({ query });
    if (ordinary === 2 && introspection === 2) expect(result.errors).toBeUndefined();
    else expect(result).toEqual(stopped);
  }
});

test.each([true, false])('closes iterators on exhaustion (async %s)', async asyncList => {
  let closed = 0;
  function* items() {
    try {
      yield 1;
      yield 2;
      yield 3;
    } finally {
      closed++;
    }
  }
  async function* asyncItems() {
    yield* items();
  }
  const runner = createRunner({
    schema: withIncrementalDirectives(schema),
    root: { rows: [{ values: asyncList ? asyncItems() : items() }] },
    security: security(2),
  });
  expect((await runner.run({ query: '{ rows { values } }' })).result).toEqual(stopped);
  expect(closed).toBe(1);
});

function request(query: string, accept = 'multipart/mixed') {
  return new Request('https://example.test/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify({ query }),
  });
}

test.each([
  '{ rows { values @stream(initialCount: 1) } }',
  '{ rows { children @stream(initialCount: 0) { id } } }',
  '{ rows { values ... @defer { children { id } } } }',
  '{ rows @stream(initialCount: 0) { values } }',
])('shares the ceiling with detached stages for %s', async query => {
  const root = { rows: [{ values: [1, 2], children: [{ id: 1 }] }] };
  const run = createFetchHandler(
    createRunner({
      schema: withIncrementalDirectives(schema),
      root,
      security: security(query.includes('@defer') ? 3 : 2),
    }),
  );
  const response = await run(request(query));
  const parts = (await response.text())
    .split(/\r\n\r\n/)
    .slice(1)
    .map(chunk => JSON.parse(chunk.split('\r\n--')[0]));
  expect(parts[0]).toMatchObject({ hasNext: true });
  expect(parts.at(-1)).toEqual({ hasNext: false, completed: [{ id: '0', errors: [error] }] });
});

test('resets the budget for each subscription event', async () => {
  const event = { rows: [{ values: [1] }] };
  const run = createFetchHandler(
    createRunner({
      schema,
      security: total(4, 2),
      subscribeResolvers: {
        'Subscription.rows': async function* () {
          yield event;
          yield event;
        },
      },
    }),
  );
  const response = await run(request('subscription { rows { values } }', 'text/event-stream'));
  const events = (await response.text())
    .split('\n')
    .filter(line => line.startsWith('data:') && line.slice(5).trim())
    .map(line => JSON.parse(line.slice(5)));
  expect(events).toEqual([{ data: event }, { data: event }]);
});

test('cancels pending sibling work and skips deeper resolvers after exhaustion', async () => {
  const cancelled = vi.fn();
  const next = vi.fn(() => 1);
  const runner = createRunner({
    schema,
    root: { rows: [{ children: [{}, {}] }] },
    security: security(2),
    resolvers: {
      'Row.id': (_, __, ___, field) => {
        field.signal.addEventListener('abort', cancelled);
        return new Promise(() => {});
      },
      'Row.owner': next,
    },
  });
  const query = '{ rows { id children { owner { id } } } }';
  expect((await runner.run({ query })).result).toEqual(stopped);
  expect(cancelled).toHaveBeenCalledTimes(1);
  expect(next).not.toHaveBeenCalled();
});

test('charges only selected fields on each concrete type across independent roots', async () => {
  const schema = buildTestSchema(`
    type Query { rows: [Row] }
    type Row { items: [Item] }
    union Item = A | B
    type A { id: Int }
    type B { name: String }
  `);
  const root = {
    rows: [
      {
        items: [
          { __typename: 'A', id: 1 },
          { __typename: 'B', name: 'two' },
        ],
      },
    ],
  };
  const query =
    'query($more:Boolean!) { rows { items { __typename ... on A { id } ... on B { name @include(if:$more) } } } other:rows { items { __typename } } }';
  const runner = createRunner({ schema, root, security: security(11) });
  for (const more of [false, true, false]) {
    const { result } = await runner.run({ query, variables: { more } });
    if (more) expect(result).toEqual(stopped);
    else expect(result.errors).toBeUndefined();
  }
});

test('allows exactly the limit across batches of streamed objects', async () => {
  const children = Array.from({ length: 70 }, (_, id) => ({ id }));
  const run = createFetchHandler(
    createRunner({
      schema: withIncrementalDirectives(schema),
      root: { rows: [{ children }] },
      security: security(141),
    }),
  );
  const response = await run(request('{ rows { children @stream(initialCount: 1) { id } } }'));
  const parts = (await response.text())
    .split(/\r\n\r\n/)
    .slice(1)
    .map(chunk => JSON.parse(chunk.split('\r\n--')[0]));
  expect(parts[0].data.rows[0].children).toEqual([{ id: 0 }]);
  expect(
    parts.flatMap(
      part => part.incremental?.flatMap((patch: { items: unknown[] }) => patch.items) ?? [],
    ),
  ).toEqual(children.slice(1));
  expect(parts.at(-1).completed).toEqual([{ id: '0' }]);
});

const totalError = {
  message: 'GraphQL operation exceeds maxResponseNodes.',
  extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
};
const overTotal = { data: null, errors: [totalError] };

function total(maxResponseNodes: number, maxNestedListExpansion = Infinity) {
  return {
    limits: { maxResponseNodes, maxNestedListExpansion },
    introspection: { maxNestedListExpansion: Infinity },
  };
}

test('requires a positive total or Infinity', () => {
  for (const limit of [0, -1, NaN, 1.1, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => createRunner({ schema, security: total(limit) })).toThrow(RangeError);
    expect(() => createWebSocketRunner({ schema, security: total(limit) })).toThrow(RangeError);
  }
});

test.each(['projected', 'callback', 'batch', 'fallback'])(
  'counts flat response fields and items once with %s completion',
  async mode => {
    const query = '{ rows { id id owner { id } } }';
    const data = {
      rows: [
        { id: 1, owner: { id: 2 } },
        { id: 3, owner: null },
      ],
    };
    const root =
      mode === 'fallback'
        ? { rows: [data.rows[0], { id: Promise.resolve(3), owner: null }] }
        : data;
    for (const limit of [8, 7]) {
      const runner = createRunner({
        schema,
        root,
        security: total(limit),
        plainResolvers: mode === 'callback' ? { 'Row.id': row => row.id } : undefined,
        batchResolvers:
          mode === 'batch' ? { 'Row.id': (_, rows) => rows.map(row => row.id) } : undefined,
      });
      for (let i = 0; i < 3; i++) {
        expect((await runner.run({ query })).result).toEqual(limit === 8 ? { data } : overTotal);
      }
    }
  },
);

test('shares one total for introspection and application fields and skips excluded selections', async () => {
  const query =
    'query($show:Boolean!){ __type(name:"Query") { name } rows { id alias:id @include(if:$show) } }';
  const runner = createRunner({
    schema,
    root: { rows: [{ id: 1 }] },
    security: total(5),
    trustedDocuments: new Map([['op', query]]),
  });
  for (const show of [true, false]) {
    expect((await runner.run({ documentId: 'op', variables: { show } })).result).toEqual(
      show ? overTotal : { data: { __type: { name: 'Query' }, rows: [{ id: 1 }] } },
    );
  }
});

test('counts every wrapper and keeps nested and total ceilings independent', async () => {
  const query = '{ matrix }';
  const root = { matrix: [[1, null], []] };
  for (const [limit, nested, expected] of [
    [5, 4, { data: root }],
    [4, 4, overTotal],
    [5, 3, stopped],
  ] as const) {
    const runner = createRunner({ schema, root, security: total(limit, nested) });
    expect((await runner.run({ query })).result).toEqual(expected);
  }
});

test('stops before dispatching a root above the total', async () => {
  const write = vi.fn(() => 1);
  const runner = createRunner({
    schema,
    security: total(1),
    plainResolvers: { 'Mutation.write': write },
  });
  expect((await runner.run({ query: 'mutation { write other:write }' })).result).toEqual(overTotal);
  expect(write).toHaveBeenCalledTimes(1);
});

test('stops pulling a first-level iterable and closes its source', async () => {
  const close = vi.fn();
  let pulls = 0;
  function* rows() {
    try {
      while (pulls < 10) {
        pulls++;
        yield { id: 1 };
      }
    } finally {
      close();
    }
  }
  const runner = createRunner({ schema, root: { rows: rows() }, security: total(3) });
  expect((await runner.run({ query: '{ rows { id } }' })).result).toEqual(overTotal);
  expect(pulls).toBe(3);
  expect(close).toHaveBeenCalledOnce();
});

test.each([
  '{ rows @stream(initialCount: 1) { id } }',
  '{ rows { id ... @defer { owner { id } } } }',
])('shares the total with detached stages for %s', async query => {
  const root = {
    rows: [
      { id: 1, owner: { id: 2 } },
      { id: 3, owner: null },
    ],
  };
  const run = createFetchHandler(
    createRunner({
      schema: withIncrementalDirectives(schema),
      root,
      security: total(query.includes('@stream') ? 4 : 5),
    }),
  );
  const response = await run(request(query));
  const parts = (await response.text())
    .split(/\r\n\r\n/)
    .slice(1)
    .map(chunk => JSON.parse(chunk.split('\r\n--')[0]));
  expect(parts[0]).toMatchObject({ hasNext: true });
  expect(parts.at(-1)).toEqual({
    hasNext: false,
    completed: parts[0].pending.map(({ id }: { id: string }) => ({ id, errors: [totalError] })),
  });
});

test.each([
  ['matrix @include(if:$show)', 1, Infinity],
  ['rows @include(if:$show) { values }', 1, Infinity],
  ['__type(name:"Query") @include(if:$show) { fields { args { name } } }', Infinity, 1],
] as const)(
  'keeps nested reservations after warming excluded %s',
  async (selection, ordinary, introspection) => {
    const query = 'query($show:Boolean!){rows {id} more:' + selection + '}';
    const runner = createRunner({
      schema,
      root: { rows: [{ id: 1, values: [1] }], matrix: [[1]] },
      security: { ...security(ordinary), introspection: { maxNestedListExpansion: introspection } },
    });
    for (let i = 0; i < 6; i++)
      expect((await runner.run({ query, variables: { show: false } })).result).toEqual({
        data: { rows: [{ id: 1 }] },
      });
    expect((await runner.run({ query, variables: { show: true } })).result).toEqual(stopped);
  },
);
