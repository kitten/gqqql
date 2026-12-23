import { createFetchHandler } from '@gqqql/runtime/fetch';
import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0009#operation-recipes
import { parse } from '@gqqql/query-parser';
import { resolveSecurity } from '../security';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import type { ValidationRule } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import { createGraphQL } from '../index';
import { createRunner } from '../runner';
import { createWebSocketRunner, graphqlTransportWs } from '../websocket';
import { CachedDocument, standardValidationHit } from '../document';

const attempts = vi.hoisted(() => vi.fn());
vi.mock('@gqqql/execution/internal', async load => {
  const actual = await load<typeof import('@gqqql/execution/internal')>();
  return {
    ...actual,
    executeValidated(...args: Parameters<typeof actual.executeValidated>) {
      attempts(args[1]);
      return actual.executeValidated(...args);
    },
  };
});

const sdl = 'type Query { row: Row echo(value: Int): Int } type Row { id: Int label: String }';
const schema = buildTestSchema(sdl);

test('admits a bounded recipe only for proven retained documents', async () => {
  const source = { query: '{ row { id } }' };
  for (const options of [
    { parseCache: false as const },
    { trustedDocuments: new Map([['row', source.query]]), parseCache: false as const },
  ]) {
    const excluded = createRunner({ schema, ...options });
    const input = 'trustedDocuments' in options ? { documentId: 'row' } : source;
    attempts.mockClear();
    for (let i = 0; i < 6; i++) {
      expect((await excluded.run(input)).phase).toBe('execution');
    }
    expect(attempts.mock.calls.map(args => args[0])).toEqual(Array(6).fill(false));
  }
  for (const active of [schema, withIncrementalDirectives(schema)]) {
    const runner = createRunner({
      schema: active,
      additionalRules: [() => ({ leave() {} })],
      security: { limits: { maxAliasesPerOperation: 256 } },
    });
    const runFetch = createFetchHandler(runner);
    attempts.mockClear();
    for (let i = 0; i < 5; i++) await runner.run(source);
    await runFetch(
      new Request('http://localhost/graphql?' + new URLSearchParams(source), {
        headers: { 'GraphQL-Require-Preflight': '1' },
      }),
    );
    expect(attempts.mock.calls.map(args => args[0])).toEqual([false, true, true, true, true, true]);
  }
});

test('reuses open recipes only after every additional rule has passed', async () => {
  const passed = vi.fn<ValidationRule>(() => ({ enter() {}, leave: () => 1 }));
  const retry = vi
    .fn<ValidationRule>(() => ({}))
    .mockImplementationOnce(context => {
      context.report('Rejected');
      return {};
    });
  const merges: object[] = [];
  const run = createRunner({
    schema,
    additionalRules: [passed, retry],
    resolvers: {
      'Query.row': (_, __, ___, field) => {
        merges.push(field.mergedNodes!);
        return { id: 1, label: 'ok' };
      },
    },
  });
  const input = { query: '{ row { id } row { label } }' };
  attempts.mockClear();
  expect((await run.run(input)).phase).toBe('validation');
  expect(attempts).not.toHaveBeenCalled();
  for (let i = 0; i < 5; i++) {
    expect((await run.run(input)).result).toEqual({
      data: { row: { id: 1, label: 'ok' } },
    });
  }
  expect(passed).toHaveBeenCalledOnce();
  expect(retry).toHaveBeenCalledTimes(2);
  expect(attempts.mock.calls.map(args => args[0])).toEqual([false, true, true, true, true]);
  expect(merges[3]).toHaveLength(2);
  expect(merges[4]).toBe(merges[3]);
});

test.each([
  [false, false],
  [false, true],
  [true, false],
])(
  'requires WebSocket admission proof for reuse (trusted %s, host %s)',
  async (trusted, cached) => {
    const query = '{ row { id } }';
    const connection = createWebSocketRunner({
      schema,
      parseCache: cached ? new Map() : undefined,
      additionalRules: [() => ({ enter() {} })],
      trustedDocuments: trusted ? new Map([['row', query]]) : undefined,
    })({ protocol: graphqlTransportWs, send() {}, close: vi.fn() });
    await connection.receive('{"type":"connection_init"}');
    attempts.mockClear();
    const payload = trusted ? { documentId: 'row' } : { query };
    for (let i = 0; i < 3; i++)
      await connection.receive(JSON.stringify({ type: 'subscribe', id: '1', payload }));
    expect(attempts.mock.calls.map(args => args[0])).toEqual([trusted, true, true]);
    connection.closed();
  },
);

test('skips recipe lookup for trusted sources too large for the FIFO', async () => {
  const query = '{ row { id } }';
  const large = query + ' '.repeat(8 * 1024 * 1024);
  const runner = createRunner({
    schema,
    trustedDocuments: new Map([
      ['large', large],
      ['small', query],
    ]),
  });
  attempts.mockClear();
  for (const documentId of ['small', 'large', 'large', 'small']) {
    expect((await runner.run({ documentId })).phase).toBe('execution');
  }
  expect(attempts.mock.calls.map(args => args[0])).toEqual([true, false, false, true]);
});

test.each([false, true])(
  'binds fresh scalar variables on warm recipes (trusted %s)',
  async trusted => {
    const query = 'query($key: Key!) { lookup(key: $key) }';
    const runner = createRunner({
      schema: buildTestSchema('scalar Key type Query { lookup(key: Key!): Int }'),
      trustedDocuments: trusted ? new Map([['lookup', query]]) : undefined,
      scalars: new Map([['Key', { coerceInput: value => Number(value) + 1 }]]),
      resolvers: { 'Query.lookup': (_, args) => args.key },
    });
    attempts.mockClear();
    const input = trusted ? { documentId: 'lookup' } : { query };
    for (let i = 0; i < 6; i++) {
      const { result } = await runner.run({ ...input, variables: { key: String(i) } });
      expect(result).toEqual({ data: { lookup: i + 1 } });
    }
    expect(attempts.mock.calls.map(args => args[0])).toEqual([
      trusted,
      true,
      true,
      true,
      true,
      true,
    ]);
  },
);

test('holds validation proof separately from executor plan reuse', () => {
  const policy = resolveSecurity(schema, undefined, false);
  const read = CachedDocument.createParseFIFO(parse, policy);
  const source = 'query A { row { id } } query B { echo(value: 2) }';
  const document = read(source);
  const other = buildTestSchema(sdl);
  expect(CachedDocument.validateStandard(schema, document, policy, true)).not.toBe(
    standardValidationHit,
  );
  expect(CachedDocument.validateStandard(schema, read(source), policy, true)).toBe(
    standardValidationHit,
  );
  expect(CachedDocument.validateStandard(other, document, policy, true)).not.toBe(
    standardValidationHit,
  );
  expect(CachedDocument.validateStandard(other, document, policy, true)).toBe(
    standardValidationHit,
  );
});

test('recoerces arguments and evaluates variable-driven selection and merging on every hit', async () => {
  const runner = createRunner({
    schema,
    root: { row: { id: 1, label: 'label' } },
    resolvers: { 'Query.echo': (_, args) => args.value },
  });
  const query = `query Test($n: Int!, $show: Boolean!) {
    echo(value: $n)
    row { id ... @include(if: $show) { id label } }
  }`;
  for (const [i, show] of [true, false, true, false, true, false, true].entries()) {
    const { result } = await runner.run({ query, variables: { n: i, show } });
    expect(result).toEqual({
      data: { echo: i, row: show ? { id: 1, label: 'label' } : { id: 1 } },
    });
  }
});

test('shares readonly selections and merges while resolving abstract values with fresh scopes', async () => {
  const schema = buildTestSchema(`
    type Query { item: Item }
    interface Item { id: Int }
    type First implements Item { id: Int label: String }
    type Second implements Item { id: Int other: String }
  `);
  const query =
    '{ item { id ...Fields } item { id } } fragment Fields on Item { ... on First { label } ... on Second { other } }';
  const views = new Set<object>();
  const scopes = new Set<object>();
  const merges: object[] = [];
  const sets: object[] = [];
  const runner = createRunner<{ type: string }, { type: string }>({
    schema,
    createContext: ({ metadata }) => metadata,
    resolvers: {
      'Query.item': (_, __, value: { type: string }, field) => {
        expect(views.has(field)).toBe(false);
        expect(scopes.has(field.children!.concrete)).toBe(false);
        expect(field.children!.concrete.has(field.parentType)).toBe(false);
        expect(field.children).toBe(field.children);
        expect(field.children!.sets).toHaveLength(2);
        expect(field.mergedNodes).toHaveLength(2);
        views.add(field);
        scopes.add(field.children!.concrete);
        merges.push(field.mergedNodes!);
        sets.push(field.children!.sets);
        return { type: value.type, id: 1, label: 'first', other: 'second' };
      },
    },
    abstractResolvers: { Item: value => (value as { type: string }).type },
  });
  for (const type of ['First', 'Second', 'First', 'Second', 'First', 'Second', 'First']) {
    const { result } = await runner.run({ query }, { metadata: { type } });
    const item = type === 'First' ? { id: 1, label: 'first' } : { id: 1, other: 'second' };
    expect(result).toEqual({ data: { item } });
  }
  for (const lists of [sets, merges]) {
    expect(lists[3]).not.toBe(lists[2]);
    for (const list of lists.slice(4)) expect(list).toBe(lists[3]);
  }
});

test('prepared trusted queries share field groups from the first request and bind fresh inputs', async () => {
  const query = `query Read($show: Boolean!) {
    row { id }
    row { label @include(if: $show) }
  }`;
  const merges: object[] = [];
  const runner = createRunner<{ id: number }, { id: number }>({
    schema,
    trustedDocuments: new Map([['read', query]]),
    createContext: ({ metadata }) => metadata,
    resolvers: {
      'Query.row': (_, __, context: { id: number }, field) => {
        merges.push(field.mergedNodes!);
        return { id: context.id, label: 'visible' };
      },
    },
  });
  const input = { documentId: 'read' };
  await runner.ready;
  expect(merges).toHaveLength(0);
  for (const id of [1, 2]) {
    const variables = { show: id === 1 };
    const { result } = await runner.run({ ...input, variables }, { metadata: { id } });
    expect(result).toEqual({ data: { row: id === 1 ? { id, label: 'visible' } : { id } } });
  }
  expect((await runner.run(input, { metadata: { id: 0 } })).result.errors).toBeDefined();
  expect(merges).toHaveLength(2);
  expect(merges[0]).toHaveLength(2);
  expect(merges[1]).toBe(merges[0]);
});

test('prepares trusted mutations and additional-rule documents from the first request', async () => {
  const baseSchema = buildTestSchema(`
    type Query { row: Row }
    type Mutation { update(id: Int!): Row }
    type Row { id: Int label: String }
  `);
  for (const mutationSchema of [baseSchema, withIncrementalDirectives(baseSchema)]) {
    const rule = vi.fn(() => ({}));
    const merges: object[] = [];
    const runner = createRunner({
      schema: mutationSchema,
      additionalRules: [rule],
      trustedDocuments: new Map([
        [
          'write',
          `mutation Write($id: Int!, $show: Boolean!) {
            update(id: $id) { id }
            update(id: $id) { label @include(if: $show) }
          }`,
        ],
      ]),
      resolvers: {
        'Mutation.update': (_, args, __, field) => {
          merges.push(field.mergedNodes!);
          return { id: args.id, label: 'saved' };
        },
      },
    });
    expect(rule).toHaveBeenCalledTimes(1);
    for (const id of [1, 2]) {
      const { result } = await runner.run({
        documentId: 'write',
        variables: { id, show: id === 1 },
      });
      expect(result).toEqual({ data: { update: id === 1 ? { id, label: 'saved' } : { id } } });
    }
    expect(rule).toHaveBeenCalledTimes(1);
    expect(merges).toHaveLength(2);
    expect(merges[0]).toHaveLength(2);
    expect(merges[1]).toBe(merges[0]);
  }
});

test('prepares trusted queries, @defer and @stream documents on incremental-enabled schemas from the first request', async () => {
  const active = withIncrementalDirectives(
    buildTestSchema(`
      type Query { row: Row items: [Row] }
      type Row { id: Int label: String child: Row }
    `),
  );
  const plainMerges: object[] = [];
  const childMerges: object[] = [];
  const streamMerges: object[] = [];
  const deferQuery =
    '{ row { child { id } child { label } } ... @defer { other: row { label } other: row { label } } }';
  const streamQuery =
    'query Stream($initial: Int!) { items @stream(initialCount: $initial) { child { id } child { label } } }';
  const runner = createRunner<string, string>({
    schema: active,
    createContext: ({ metadata }) => metadata,
    trustedDocuments: new Map([
      ['plain', '{ row { id } row { label } }'],
      ['defer', deferQuery],
      ['stream', streamQuery],
    ]),
    resolvers: {
      'Query.row': (_, __, context: string, field) => {
        if (context === 'plain') plainMerges.push(field.mergedNodes!);
        return { id: 1, label: 'ok', child: { id: 2, label: 'nested' } };
      },
      'Query.items': () => [
        { id: 1, label: 'a', child: { id: 10, label: 'x' } },
        { id: 2, label: 'b', child: { id: 20, label: 'y' } },
      ],
      'Row.child': (parent: { child: unknown }, _, context: string, field) => {
        if (context === 'defer') childMerges.push(field.mergedNodes!);
        else if (context === 'stream') streamMerges.push(field.mergedNodes!);
        return parent.child;
      },
    },
  });
  for (let i = 0; i < 2; i++) {
    expect((await runner.run({ documentId: 'plain' }, { metadata: 'plain' })).result).toEqual({
      data: { row: { id: 1, label: 'ok' } },
    });
    expect((await runner.run({ documentId: 'defer' }, { metadata: 'defer' })).result).toEqual({
      data: { row: { child: { id: 2, label: 'nested' } }, other: { label: 'ok' } },
    });
    expect(
      (
        await runner.run(
          { documentId: 'stream', variables: { initial: i } },
          { metadata: 'stream' },
        )
      ).result,
    ).toEqual({
      data: {
        items: [{ child: { id: 10, label: 'x' } }, { child: { id: 20, label: 'y' } }],
      },
    });
  }
  expect(plainMerges).toHaveLength(2);
  expect(plainMerges[1]).toBe(plainMerges[0]);
  expect(childMerges).toHaveLength(2);
  expect(childMerges[0]).toHaveLength(2);
  expect(childMerges[1]).toBe(childMerges[0]);
  expect(streamMerges).toHaveLength(4);
  expect(streamMerges[0]).toHaveLength(2);
  expect(streamMerges[2]).toBe(streamMerges[0]);

  const stagedDeferQuery =
    '{ row { id } row { id } ... @defer { other: row { label } other: row { label } } }';
  const stagedMerges: object[] = [];
  const staged = createFetchHandler(
    createRunner({
      schema: active,
      trustedDocuments: new Map([['defer', stagedDeferQuery]]),
      resolvers: {
        'Query.row': async (_, __, ___, field) => {
          stagedMerges.push(field.mergedNodes!);
          return { id: 1, label: 'ok' };
        },
      },
    }),
  );
  for (let i = 0; i < 2; i++) {
    const response = await staged(
      new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'multipart/mixed' },
        body: JSON.stringify({ documentId: 'defer' }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"other":{"label":"ok"}');
  }
  expect(stagedMerges).toHaveLength(4);
  expect(stagedMerges[0]).toHaveLength(2);
  expect(stagedMerges[1]).toHaveLength(2);
  expect(stagedMerges[2]).toBe(stagedMerges[0]);
  expect(stagedMerges[3]).toBe(stagedMerges[1]);

  const timedMerges: object[] = [];
  const timedChildMerges: object[] = [];
  const timed = createRunner({
    schema: active,
    security: { deadlines: { queryMs: 5000 } },
    trustedDocuments: new Map([['defer', deferQuery]]),
    resolvers: {
      'Query.row': async (_, __, ___, field) => {
        if (field.mergedNodes) timedMerges.push(field.mergedNodes);
        return { id: 1, label: 'ok', child: { id: 2, label: 'nested' } };
      },
      'Row.child': (parent: { child: unknown }, _, __, field) => {
        timedChildMerges.push(field.mergedNodes!);
        return parent.child;
      },
    },
  });
  const timedFetch = createFetchHandler(timed);
  for (let i = 0; i < 2; i++) {
    const response = await timedFetch(
      new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'multipart/mixed' },
        body: JSON.stringify({ documentId: 'defer' }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"other":{"label":"ok"}');
  }
  expect(timedMerges).toHaveLength(2);
  expect(timedMerges[1]).toBe(timedMerges[0]);
  expect(timedChildMerges).toHaveLength(2);
  expect(timedChildMerges[1]).toBe(timedChildMerges[0]);
  for (let i = 0; i < 2; i++) {
    expect((await timed.run({ documentId: 'defer' })).result).toEqual({
      data: { row: { child: { id: 2, label: 'nested' } }, other: { label: 'ok' } },
    });
  }
  expect(timedChildMerges).toHaveLength(4);
  expect(timedChildMerges[3]).toBe(timedChildMerges[2]);
  expect(timedChildMerges[2]).toBe(timedChildMerges[0]);
});

test('prepares trusted WebSocket queries and @defer documents from the first subscribe message', async () => {
  const merges: object[] = [];
  const frames: string[] = [];
  const connection = createWebSocketRunner({
    schema,
    trustedDocuments: new Map([['read', '{ row { id } row { label } }']]),
    resolvers: {
      'Query.row': (_, __, ___, field) => {
        merges.push(field.mergedNodes!);
        return { id: 1, label: 'ws' };
      },
    },
  })({
    protocol: graphqlTransportWs,
    send(text) {
      frames.push(text);
    },
    close: vi.fn(),
  });
  await connection.receive('{"type":"connection_init"}');
  for (const id of ['1', '2']) {
    await connection.receive(
      JSON.stringify({ type: 'subscribe', id, payload: { documentId: 'read' } }),
    );
  }
  connection.closed();
  expect(frames.filter(frame => frame.includes('"label":"ws"'))).toHaveLength(2);
  expect(merges).toHaveLength(2);
  expect(merges[1]).toBe(merges[0]);

  const deferMerges: object[] = [];
  const deferFrames: string[] = [];
  const deferConnection = createWebSocketRunner({
    schema: withIncrementalDirectives(schema),
    trustedDocuments: new Map([
      [
        'defer',
        '{ row { id } row { id } ... @defer { other: row { label } other: row { label } } }',
      ],
    ]),
    resolvers: {
      'Query.row': async (_, __, ___, field) => {
        deferMerges.push(field.mergedNodes!);
        return { id: 1, label: 'ws' };
      },
    },
  })({
    protocol: graphqlTransportWs,
    send(text) {
      deferFrames.push(text);
    },
    close: vi.fn(),
  });
  await deferConnection.receive('{"type":"connection_init"}');
  for (const [index, id] of ['1', '2'].entries()) {
    await deferConnection.receive(
      JSON.stringify({ type: 'subscribe', id, payload: { documentId: 'defer' } }),
    );
    await vi.waitFor(() => {
      expect(deferFrames.filter(frame => frame.includes('"type":"complete"'))).toHaveLength(
        index + 1,
      );
    });
  }
  deferConnection.closed();
  expect(deferMerges).toHaveLength(4);
  expect(deferMerges[2]).toBe(deferMerges[0]);
  expect(deferMerges[3]).toBe(deferMerges[1]);
});

test('retains ASTs and falls back cleanly for non-preparable trusted documents', async () => {
  const fragmentRuntime = createGraphQL({ features: { fragmentArguments: true } });
  const fragmentSchema = fragmentRuntime.schemaFromSDL(sdl);
  const wide =
    '{ row { id } row { ' +
    Array.from({ length: 512 }, (_, i) => 'field' + i + ': id').join(' ') +
    ' } }';
  const trustedDocuments = new Map([
    ['args', '{ ...Pick(n: 5) } fragment Pick($n: Int!) on Query { echo(value: $n) }'],
    ['rootVar', 'query($show: Boolean!) { row @include(if: $show) { id } }'],
    ['wide', wide],
  ]);
  const wideMerges: object[] = [];
  const runner = fragmentRuntime.createRunner({
    schema: fragmentSchema,
    trustedDocuments,
    resolvers: {
      'Query.echo': (_, args) => args.value,
      'Query.row': (_, __, ___, field) => {
        if (field.mergedNodes) wideMerges.push(field.mergedNodes);
        return { id: 7 };
      },
    },
  });
  const firstArgs = await runner.run({ documentId: 'args' });
  const secondArgs = await runner.run({ documentId: 'args' });
  expect(firstArgs.result).toEqual({ data: { echo: 5 } });
  expect(secondArgs.operation).toBe(firstArgs.operation);

  const firstRoot = await runner.run({ documentId: 'rootVar', variables: { show: true } });
  const secondRoot = await runner.run({ documentId: 'rootVar', variables: { show: false } });
  expect(firstRoot.result).toEqual({ data: { row: { id: 7 } } });
  expect(secondRoot.result).toEqual({ data: {} });
  expect(secondRoot.operation).toBe(firstRoot.operation);

  const firstWide = await runner.run({ documentId: 'wide' });
  const secondWide = await runner.run({ documentId: 'wide' });
  expect(firstWide.result.data?.row).toMatchObject({ id: 7, field0: 7, field511: 7 });
  expect(secondWide.operation).toBe(firstWide.operation);
  expect(wideMerges).toHaveLength(2);
  expect(wideMerges[1]).not.toBe(wideMerges[0]);
});

test('checks fresh Fetch inputs after a completed visitor admits a recipe', async () => {
  const rule = vi.fn<ValidationRule>(() => ({ enter() {}, leave() {} }));
  const runner = createRunner({
    schema,
    additionalRules: [rule],
    resolvers: { 'Query.echo': (_, args) => args.value },
  });
  const query = 'query Read($n:Int!){echo(value:$n)}';
  attempts.mockClear();
  const handle = createFetchHandler(runner);
  for (const n of [1, 2, 3, 4, 5, 'bad']) {
    const response = await handle(
      new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables: { n } }),
      }),
    );
    const result = await response.json();
    if (n === 'bad') expect(result).toHaveProperty('errors');
    else expect(result).toEqual({ data: { echo: n } });
  }
  expect(rule).toHaveBeenCalledOnce();
  expect(attempts.mock.calls.map(args => args[0])).toEqual([false, true, true, true, true, true]);
});

test('host cache reuse follows document ownership, eviction and the runner policy', async () => {
  const parseCache = new Map();
  const groups: object[] = [];
  const rule = vi.fn(() => ({}));
  const make = () =>
    createRunner({
      schema,
      parseCache,
      additionalRules: [rule],
      resolvers: {
        'Query.row': (_, __, ___, field) => {
          groups.push(field.mergedNodes!);
          return { id: 3, label: 'ok' };
        },
      },
    });
  const input = { query: '{row{id} row{label}}' };
  const run = make();
  for (const runner of [run, make(), run]) {
    attempts.mockClear();
    for (let i = 0; i < 5; i++)
      expect((await runner.run(input)).result).toEqual({
        data: { row: { id: 3, label: 'ok' } },
      });
    expect(attempts.mock.calls.map(args => args[0])).toEqual([false, true, true, true, true]);
    expect(groups.at(-1)).toBe(groups.at(-2));
  }
  expect(groups[4]).not.toBe(groups[9]);
  expect(rule).toHaveBeenCalledTimes(3);
  parseCache.set([...parseCache.keys()][0], parse('{row{label}}'));
  expect((await run.run(input)).result).toEqual({
    data: { row: { id: 3, label: 'ok' } },
  });
  expect(groups.at(-1)).not.toBe(groups.at(-2));
  expect(rule).toHaveBeenCalledTimes(4);
});

test('admits a plain operation during timed staged requests and reuses it inline', async () => {
  const groups: object[] = [];
  const runner = createRunner({
    schema: withIncrementalDirectives(schema),
    security: { deadlines: { queryMs: 5000 } },
    resolvers: {
      'Query.row': (_, __, ___, field) => {
        groups.push(field.mergedNodes!);
        return { id: 3, label: 'ok' };
      },
    },
  });
  const input = { query: '{row{id} row{label}}' };
  const handle = createFetchHandler(runner);
  for (let i = 0; i < 6; i++) {
    const response = await handle(
      new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(input),
      }),
    );
    expect(await response.text()).toContain('"id":3,"label":"ok"');
  }
  expect(groups[4]).toBe(groups[5]);
  expect((await runner.run(input)).result).toEqual({
    data: { row: { id: 3, label: 'ok' } },
  });
  expect(groups[6]).toBe(groups[5]);
});

test('keeps a warm recipe through one-off requests and replaces it as demand shifts', async () => {
  let merged: object | undefined;
  const runner = createRunner({
    schema,
    resolvers: {
      'Query.row': (_, __, ___, field) => {
        merged = field.mergedNodes;
        return { id: 1, label: 'ok' };
      },
    },
  });
  async function run(id: number, count: number) {
    const query = '{ row { id } row { label } } #' + id;
    for (let i = 0; i < count; i++) {
      expect((await runner.run({ query })).phase).toBe('execution');
    }
    return merged;
  }
  const hot = await run(0, 4);
  expect(hot).toHaveLength(2);
  for (let i = 1; i <= 800; i++) await run(i, 1);
  expect(await run(0, 1)).toBe(hot);
  for (let i = 1; i <= 1024; i++) await run(i, 1);
  expect(await run(0, 1)).not.toBe(hot);
});

test('evicts cold host recipes without evicting documents or validation successes', async () => {
  const parseCache = new Map();
  const passed = vi.fn<ValidationRule>(() => ({}));
  let merged: object | undefined;
  const runner = createRunner({
    schema,
    parseCache,
    additionalRules: [passed],
    resolvers: {
      'Query.row': (_, __, ___, field) => {
        merged = field.mergedNodes;
        return { id: 1, label: 'ok' };
      },
    },
  });
  async function run(id: number, count = 1) {
    const input = { query: '{ row { id } row { label } } #' + id };
    for (let i = 0; i < count; i++) {
      merged = undefined;
      const result = await runner.run(input);
      expect(result.phase).toBe('execution');
      expect(merged).toHaveLength(2);
    }
    return merged;
  }

  const groups = [];
  for (let id = 0; id < 256; id++) groups.push(await run(id, 4));
  const hot = groups[0];
  const cold = groups[255];
  expect(await run(0)).toBe(hot);
  groups.push(await run(256, 4));
  expect(await run(0)).toBe(hot);
  expect(await run(255)).not.toBe(cold);
  groups[255] = await run(255, 2);
  expect(await run(255)).toBe(groups[255]);

  for (let pass = 0; pass < 3; pass++) {
    let hits = 0;
    for (let id = 0; id < groups.length; id++) {
      if ((await run(id)) === groups[id]) hits++;
      else groups[id] = await run(id, 2);
    }
    expect(hits).toBeGreaterThan(230);
  }
  expect(parseCache.size).toBe(257);
  expect(passed).toHaveBeenCalledTimes(257);
});
