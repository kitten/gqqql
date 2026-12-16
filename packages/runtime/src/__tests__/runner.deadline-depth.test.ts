import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { deadlineExceeded } from '@gqqql/execution/internal';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';

const endpoint = 'http://localhost/graphql';
const host = { context: undefined };
const timeout = {
  message: 'The GraphQL operation deadline was exceeded.',
  extensions: { code: 'OPERATION_TIMEOUT' },
};

function post(query: string): Request {
  return new Request(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/graphql-response+json',
    },
    body: JSON.stringify({ query }),
  });
}

function busyWait(ms: number): void {
  const until = performance.now() + ms;
  let spins = 0;
  while (performance.now() < until) spins++;
  void spins;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('prevents later mutation root writes when an earlier mutation exceeds mutationMs', async () => {
  const schema = buildTestSchema(
    'type Query { ok: Int } type Mutation { first: String second: String }',
  );
  const second = vi.fn(() => 'written-second');
  const run = createRunner({
    schema,
    security: { deadlines: { mutationMs: 15 }, maskErrors: false },
    plainResolvers: {
      'Mutation.first': () => {
        busyWait(25);
        return 'written-first';
      },
      'Mutation.second': second,
    },
  });

  const response = await run(post('mutation { first second }'));
  expect(second).not.toHaveBeenCalled();
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { first: 'written-first', second: null },
    errors: [{ ...timeout, path: ['second'] }],
  });
});

test('prevents later mutation root writes when an async mutation resolves past mutationMs before its timer fires', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const schema = buildTestSchema(
    'type Query { ok: Int } type Mutation { first: String second: String }',
  );
  const started = deferredPromise<void>();
  const pending = deferredPromise<string>();
  const second = vi.fn(() => 'written-second');
  const run = createRunner({
    schema,
    security: { deadlines: { mutationMs: 15 }, maskErrors: false },
    plainResolvers: {
      'Mutation.first': () => {
        started.resolve();
        return pending.promise;
      },
      'Mutation.second': second,
    },
  });

  const responsePromise = run(post('mutation { first second }'));
  await started.promise;
  clock.mockReturnValue(20);
  pending.resolve('written-first');
  const response = await responsePromise;

  expect(second).not.toHaveBeenCalled();
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { first: null, second: null },
    errors: [
      { ...timeout, path: ['first'] },
      { ...timeout, path: ['second'] },
    ],
  });
  expect(vi.getTimerCount()).toBe(0);
});

test('reports publication timeout with HTTP 294 for a flat wall-clock query exceeding queryMs', async () => {
  const schema = buildTestSchema('type Query { rows: [Row!]! } type Row { value: Int! }');
  const run = createRunner({
    schema,
    security: { deadlines: { queryMs: 15 }, maskErrors: false },
    root: { rows: [{ value: 1 }, { value: 2 }] },
    plainResolvers: {
      'Row.value': (row: { value: number }) => {
        if (row.value === 1) busyWait(25);
        return row.value;
      },
    },
  });

  const response = await run(post('{ rows { value } }'));
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { rows: [{ value: 1 }, { value: 2 }] },
    errors: [timeout],
  });
});

test('stops an infinite synchronous iterable via the 1024-item check, closes the generator, and returns HTTP 294', async () => {
  const schema = buildTestSchema('type Query { numbers: [Int!] }');
  let yielded = 0;
  let closed = false;
  const run = createRunner({
    schema,
    security: { deadlines: { queryMs: 15 }, maskErrors: false },
    plainResolvers: {
      'Query.numbers': () =>
        (function* () {
          try {
            while (true) {
              yielded++;
              yield 1;
            }
          } finally {
            closed = true;
          }
        })(),
    },
  });

  const response = await run(post('{ numbers }'));
  expect(closed).toBe(true);
  expect(yielded).toBeGreaterThanOrEqual(1024);
  expect(yielded % 1024).toBe(0);
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { numbers: null },
    errors: [{ ...timeout, path: ['numbers'] }],
  });
});

test('stops policy traversal over a wide union before opening remaining types and returns HTTP 408', async () => {
  const memberCount = 24;
  const members = Array.from({ length: memberCount }, (_, i) => `M${i}`);
  const sdl = [
    `union Entry = ${members.join(' | ')}`,
    ...members.map(name => `type ${name} { value: Int }`),
    'type Query { entry: Entry }',
  ].join('\n');

  const opened: string[] = [];
  let active = false;
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const schema = schemaFromSDL(parseSchema(sdl), {
    fieldPolicies: Object.fromEntries(
      members.map(name => [
        `${name}.value`,
        {
          get costWeight() {
            if (active) {
              opened.push(name);
              if (opened.length >= 3) now = 10;
            }
            return 1;
          },
        },
      ]),
    ),
  });

  const entry = vi.fn(() => ({ __typename: 'M0', value: 1 }));
  const run = createRunner({
    schema,
    security: {
      deadlines: { queryMs: 10 },
      limits: { maxOperationCost: 100 },
      maskErrors: false,
    },
    plainResolvers: { 'Query.entry': entry },
  });
  const query = `{ entry { ${members.map(name => `... on ${name} { value }`).join(' ')} } }`;

  opened.length = 0;
  now = 0;
  active = true;
  const decoded = await run.runOperation({ query }, host);
  expect(decoded.phase).toBe('input');
  expect(decoded.result).toEqual({ errors: [timeout] });
  expect(decoded.result).not.toHaveProperty('data');
  expect(opened).toHaveLength(3);
  expect(entry).not.toHaveBeenCalled();

  opened.length = 0;
  now = 0;
  const response = await run(post(query));
  expect(response.status).toBe(408);
  const body = await response.json();
  expect(body).toEqual({ errors: [timeout] });
  expect(body).not.toHaveProperty('data');
  expect(opened).toHaveLength(3);
  expect(entry).not.toHaveBeenCalled();
});

test('aborts a pending resolver signal with deadlineExceeded and returns HTTP 294 with partial data', async () => {
  const schema = buildTestSchema('type Query { fast: Int slow: Int }');
  let capturedSignal: AbortSignal | undefined;
  const run = createRunner({
    schema,
    security: { deadlines: { queryMs: 25 }, maskErrors: false },
    resolvers: {
      'Query.fast': () => 42,
      'Query.slow': (_source, _args, _context, info) => {
        capturedSignal = info.signal;
        return new Promise<number>(() => {});
      },
    },
  });

  const response = await run(post('{ fast slow }'));
  expect(capturedSignal?.aborted).toBe(true);
  expect(capturedSignal?.reason).toBe(deadlineExceeded);
  expect(response.status).toBe(294);
  expect(await response.json()).toEqual({
    data: { fast: 42, slow: null },
    errors: [{ ...timeout, path: ['slow'] }],
  });
});

test('samples performance.now() exactly 4 times for a 10,000-row synchronous query under the default queryMs', async () => {
  const schema = buildTestSchema(
    'type Query { items: [Item!]! } type Item { id: ID! label: String! }',
  );
  const items = Array.from({ length: 10_000 }, (_, i) => ({
    id: String(i),
    label: `item-${i}`,
  }));
  const runners = [
    createRunner({ schema, root: { items } }),
    createRunner({
      schema,
      root: { items },
      resolvers: { 'Item.label': (item: { label: string }) => item.label },
    }),
  ];

  const now = vi.spyOn(performance, 'now');
  for (const run of runners) {
    now.mockClear();
    const response = await run(post('{ items { id label } }'));
    expect(response.status).toBe(200);
    expect(now).toHaveBeenCalledTimes(4);
    const body = (await response.json()) as { data: { items: { id: string; label: string }[] } };
    expect(body.data.items).toHaveLength(10_000);
    expect(body.data.items[0]).toEqual({ id: '0', label: 'item-0' });
    expect(body.data.items[9_999]).toEqual({ id: '9999', label: 'item-9999' });
  }
});
