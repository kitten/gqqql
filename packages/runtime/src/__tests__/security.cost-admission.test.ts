// @ref LLP 0018#before-execution
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { expect, test, vi } from 'vitest';
import { createGraphQL, graphqlTransportWs } from '../index';

const api = createGraphQL();
const schema = api.schemaFromSDL(
  `
  type Query { info: String rows(n: Int!): [Row] feed(first: Int, last: Int): Feed }
  type Feed { edges: [Row] }
  type Row { id: Int }
  type Mutation { save: Int post: Int }
  type Subscription { changes: Query }
`,
  {
    fieldPolicies: {
      'Query.rows': { pagination: { sizeArgument: 'n' } },
      'Query.feed': { costMultiplier: ['first', 'last'] },
      'Mutation.post': { costWeight: 3 },
    },
  },
);
const security = { limits: { maxOperationCost: 3 } };
const issue = {
  message: 'GraphQL operation exceeds maxOperationCost.',
  extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
};
const rejected = { phase: 'input', result: { errors: [issue] } };
const query = 'query Rows($n: Int!) { rows(n: $n) { id } }';

test.each([
  ['pagination', false],
  ['pagination', true],
  ['costMultiplier', true],
] as const)(
  'rechecks %s on warm requests and each batch member (trusted %s)',
  async (policy, trusted) => {
    const load = vi.fn(() => [{ id: 1 }]);
    const runner = api.createRunner({
      schema:
        policy === 'pagination'
          ? schema
          : api.schemaFromSDL(schema.source, {
              fieldPolicies: { 'Query.rows': { costMultiplier: ['n'] } },
            }),
      security,
      plainResolvers: { 'Query.rows': load },
      batching: { maxOperations: 3 },
      trustedDocuments: trusted ? new Map([['rows', query]]) : undefined,
    });
    const request = (n: number) => ({
      ...(trusted ? { documentId: 'rows' } : { query }),
      variables: { n },
    });
    const passed = { phase: 'execution', result: { data: { rows: [{ id: 1 }] } } };
    for (const n of [1, 1, 1, 5, 1]) {
      load.mockClear();
      expect(await runner.run(request(n))).toMatchObject(n === 1 ? passed : rejected);
      expect(load).toHaveBeenCalledTimes(n === 1 ? 1 : 0);
    }
    load.mockClear();
    expect(await runner.run([request(1), request(5), request(1)])).toMatchObject([
      passed,
      rejected,
      passed,
    ]);
    expect(load).toHaveBeenCalledTimes(2);
  },
);

test('admits an unsized list at its exact cost over HTTP and rejects it below that cost', async () => {
  const schema = api.schemaFromSDL('type Query { tags: [String!]! }');
  const load = vi.fn(() => ['one', 'two']);
  for (const maxOperationCost of [2, 1]) {
    load.mockClear();
    const handler = createFetchHandler(
      api.createRunner({
        schema,
        security: { limits: { maxOperationCost } },
        plainResolvers: { 'Query.tags': load },
      }),
    );
    const response = await handler(
      new Request('https://example.test/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ tags }' }),
      }),
    );
    const admitted = maxOperationCost === 2;
    expect(response.status).toBe(admitted ? 200 : 422);
    expect(await response.json()).toEqual(
      admitted ? { data: { tags: ['one', 'two'] } } : rejected.result,
    );
    expect(load).toHaveBeenCalledTimes(admitted ? 1 : 0);
  }
});

test.each([
  ['maxResponseNodes', 3],
  ['maxNestedListExpansion', 2],
] as const)(
  'enforces %s during execution after admitting a nested list',
  async (limit, maximum) => {
    const load = vi.fn(() => [[1, 2]]);
    const runner = api.createRunner({
      schema: api.schemaFromSDL('type Query { groups: [[Int]] }'),
      security: { limits: { maxOperationCost: 3, [limit]: maximum } },
      plainResolvers: { 'Query.groups': load },
    });
    expect(await runner.run({ query: '{ groups }' })).toMatchObject({
      phase: 'execution',
      result: {
        data: null,
        errors: [
          {
            message: 'GraphQL operation exceeds ' + limit + '.',
            extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
          },
        ],
      },
    });
    expect(load).toHaveBeenCalledOnce();
  },
);

test('checks named size arguments even beneath a zero-sized page', async () => {
  const load = vi.fn(() => []);
  const runner = api.createRunner({
    schema: api.schemaFromSDL(
      'type Query { rows(n: Int): [Row] } type Row { tags(n: Int): [Int] }',
      {
        fieldPolicies: {
          'Query.rows': { pagination: { sizeArgument: 'n' } },
          'Row.tags': { costMultiplier: ['n'] },
        },
      },
    ),
    security: { limits: { maxOperationCost: 1 } },
    plainResolvers: { 'Query.rows': load },
  });
  const query = 'query($n: Int!) { rows(n: 0) { tags(n: $n) } }';
  expect(await runner.run({ query, variables: { n: -1 } })).toMatchObject({
    phase: 'input',
    result: { errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }] },
  });
  expect(load).not.toHaveBeenCalled();
  expect(await runner.run({ query, variables: { n: 500 } })).toMatchObject({
    phase: 'execution',
    result: { data: { rows: [] } },
  });
  expect(load).toHaveBeenCalledOnce();
});

test('charges only the selected operation and rejects a mutation before its first write', async () => {
  const write = vi.fn(() => 1);
  const runner = api.createRunner({
    schema,
    security,
    plainResolvers: { 'Mutation.save': write, 'Mutation.post': write },
  });
  const source =
    'query Read { info } mutation Write($more: Boolean! = true) { post save @include(if: $more) }';
  expect((await runner.run({ query: source, operationName: 'Read' })).phase).toBe('execution');
  const body = { query: source, operationName: 'Write' };
  const result = await runner.run(body);
  expect(result).toMatchObject(rejected);
  expect(result.result).not.toHaveProperty('data');
  const response = await createFetchHandler(runner)(
    new Request('https://example.test/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual(rejected.result);
  expect(write).not.toHaveBeenCalled();
  expect((await runner.run({ ...body, variables: { more: false } })).phase).toBe('execution');
  expect(write).toHaveBeenCalledOnce();
});

test('estimates a connection without inserting, clamping or rejecting alternative arguments', async () => {
  const seen: unknown[] = [];
  const runner = api.createRunner({
    schema,
    security: { limits: { maxOperationCost: 2000 } },
    plainResolvers: {
      'Query.feed': (_, args) => {
        seen.push(args);
        return { edges: [] };
      },
    },
  });
  const query = 'query($first:Int,$last:Int){feed(first:$first,last:$last){edges{id}}}';
  for (const variables of [{ last: 500 }, { first: 2 }, { first: null }, {}]) {
    expect((await runner.run({ query, variables })).phase).toBe('execution');
    expect(seen.at(-1)).toEqual(variables);
  }
  expect(await runner.run({ query, variables: { first: 501 } })).toMatchObject(rejected);
  expect(await runner.run({ query, variables: { last: -1 } })).toMatchObject({
    phase: 'input',
    result: { errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }] },
  });
  expect(seen).toHaveLength(4);
});

test('skips cost-only checks when disabled and leaves unrelated scalar arguments to execution', async () => {
  const typed = api.schemaFromSDL('scalar Key type Query { find(n:Int,key:Key): [Int] }', {
    fieldPolicies: { 'Query.find': { costMultiplier: ['n'] } },
  });
  const coerceLiteral = vi.fn(() => 1);
  const load = vi.fn(() => [1]);
  const options = {
    schema: typed,
    scalars: new Map([['Key', { coerceLiteral }]]),
    plainResolvers: { 'Query.find': load },
  };
  const run = api.createRunner({ ...options, security });
  const query = 'query($n:Int,$id:Int){ find(n:$n,key:{id:$id}) }';
  expect(await run.run({ query, variables: { n: 4, id: 1 } })).toMatchObject(rejected);
  expect(coerceLiteral).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
  expect((await run.run({ query, variables: { n: 3, id: 1 } })).phase).toBe('execution');
  expect(coerceLiteral).toHaveBeenCalledOnce();
  expect((await api.createRunner(options).run({ query, variables: { n: -1, id: 1 } })).phase).toBe(
    'execution',
  );
  expect(load).toHaveBeenCalledTimes(2);
});

test('includes deferred and streamed selections before initial execution', async () => {
  const runtime = createGraphQL({ features: { incrementalDelivery: true } });
  const load = vi.fn(() => []);
  const runner = runtime.createRunner({
    schema: runtime.schemaFromSDL(schema.source, { fieldPolicies: schema.fieldPolicies }),
    security,
    plainResolvers: { 'Query.rows': load, 'Query.info': load },
  });
  for (const query of [
    '{ info ... @defer { rows(n: 2) { id } } }',
    '{ rows(n: 2) @stream(initialCount: 0) { id } }',
  ]) {
    expect(await runner.run({ query })).toMatchObject(rejected);
  }
  expect(load).not.toHaveBeenCalled();
});

test('rejects on WebSocket before opening a subscription source', async () => {
  const source = vi.fn();
  const frames: unknown[] = [];
  const runner = api.createWebSocketRunner({
    schema,
    security,
    subscribeResolvers: { 'Subscription.changes': source },
  });
  const socket = runner({
    protocol: graphqlTransportWs,
    send(text) {
      frames.push(JSON.parse(text));
    },
    close: vi.fn(),
  });
  await socket.receive('{"type":"connection_init"}');
  await socket.receive(
    JSON.stringify({
      type: 'subscribe',
      id: 'q',
      payload: { query: 'subscription { changes { feed(last: 2) { edges { id } } } }' },
    }),
  );
  expect(frames.at(-1)).toEqual({ type: 'error', id: 'q', payload: [issue] });
  expect(source).not.toHaveBeenCalled();
  socket.closed();
});

test('applies generic list charges before writes without interpreting argument names', async () => {
  const schema = api.schemaFromSDL(`
    type Query { info: Int }
    type Mutation { save: Int publish(limit: Int!): [Int] }
  `);
  const write = vi.fn(() => 1);
  const seen: unknown[] = [];
  const runner = api.createRunner({
    schema,
    security,
    plainResolvers: {
      'Mutation.save': write,
      'Mutation.publish': (_, args) => {
        seen.push(args);
        return [1];
      },
    },
    trustedDocuments: new Map([
      [
        'publish',
        `mutation($n: Int!, $more: Boolean!) {
      save publish(limit: $n) again: publish(limit: $n) @include(if: $more)
    }`,
      ],
    ]),
  });
  for (const [n, more] of [
    [1, false],
    [500, false],
    [1, true],
    [-1, false],
  ] as const) {
    write.mockClear();
    seen.length = 0;
    const result = await runner.run({ documentId: 'publish', variables: { n, more } });
    expect(result).toMatchObject(more ? rejected : { phase: 'execution' });
    expect(write).toHaveBeenCalledTimes(more ? 0 : 1);
    expect(seen).toEqual(more ? [] : [{ limit: n }]);
  }
});
