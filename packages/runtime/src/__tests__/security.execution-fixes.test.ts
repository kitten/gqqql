import { createFetchHandler } from '@gqqql/runtime/fetch';
import { describe, expect, test, vi } from 'vitest';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createRunner } from '../runner';
import { createWebSocketRunner, graphqlTransportWs, type GraphQLWebSocket } from '../websocket';

function post(query: string, accept = 'application/graphql-response+json') {
  return new Request('https://example.test/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept },
    body: JSON.stringify({ query }),
  });
}

function parseMultipart(text: string): unknown[] {
  return text
    .split(/\r\n\r\n/)
    .slice(1)
    .map(chunk => JSON.parse(chunk.split('\r\n--')[0]));
}

function parseSSE(text: string): unknown[] {
  return text.split('\n\n').flatMap(frame =>
    frame
      .split('\n')
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice('data:'.length).trim())
      .filter(Boolean)
      .map(json => JSON.parse(json)),
  );
}

describe('F60: runner async-iterable non-null failure', () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { nn: [Boolean!] items: [Item!] } type Item { id: Int! }'),
  );

  test('completes over HTTP JSON, SSE, multipart and finite deadline without hanging or spurious timeout', async () => {
    const makeList = () => ({
      async *[Symbol.asyncIterator]() {
        yield true;
        yield null;
        yield false;
      },
    });
    const run = createFetchHandler(
      createRunner({
        schema,
        security: { deadlines: { queryMs: 5_000 } },
        resolvers: { 'Query.nn': makeList },
      }),
    );

    const jsonRes = await run(post('{ nn }'));
    expect(jsonRes.status).toBe(294);
    const jsonBody = await jsonRes.json();
    expect(jsonBody).toMatchObject({
      data: { nn: null },
      errors: [{ path: ['nn', 1], extensions: { code: 'INTERNAL_SERVER_ERROR' } }],
    });
    expect(jsonBody.errors).toHaveLength(1);

    const sseRes = await run(post('{ nn @stream(initialCount: 3) }', 'text/event-stream'));
    expect(sseRes.status).toBe(200);
    const ssePayloads = parseSSE(await sseRes.text());
    expect(ssePayloads).toHaveLength(1);
    expect(ssePayloads[0]).toMatchObject({
      data: { nn: null },
      errors: [{ path: ['nn', 1] }],
    });

    const mpRes = await run(post('{ nn @stream(initialCount: 3) }', 'multipart/mixed'));
    expect(mpRes.status).toBe(294);
    const mpPayloads = parseMultipart(await mpRes.text());
    expect(mpPayloads).toHaveLength(1);
    expect(mpPayloads[0]).toMatchObject({
      data: { nn: null },
      errors: [{ path: ['nn', 1] }],
    });
  });
});

describe('F59: security.limits.maxFieldErrors', () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
      type Query {
        ok: Int
        a: [Level1]
        items: [Leaf]
        bad1: Int
        bad2: Int
      }
      type Level1 { b: [Level2] }
      type Level2 { c: [Leaf] }
      type Leaf { bad: String }
    `),
  );

  test('validates maxFieldErrors configuration at construction', () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, '10' as unknown as number]) {
      expect(() =>
        createRunner({ schema, security: { limits: { maxFieldErrors: invalid } } }),
      ).toThrow(RangeError);
      expect(() =>
        createWebSocketRunner({ schema, security: { limits: { maxFieldErrors: invalid } } }),
      ).toThrow(RangeError);
    }
    expect(() =>
      createRunner({ schema, security: { limits: { maxFieldErrors: Infinity } } }),
    ).not.toThrow();
  });

  test('bounds nested unpaginated list error storms with default maxFieldErrors (1,000) and preserves OPERATION_LIMIT_EXCEEDED under maskErrors: true', async () => {
    let calls = 0;
    const leaves = Array.from({ length: 20 }, () => ({}));
    const level2 = Array.from({ length: 20 }, () => ({ c: leaves }));
    const level1 = Array.from({ length: 20 }, () => ({ b: level2 }));
    const run = createFetchHandler(
      createRunner({
        schema,
        root: { a: level1 },
        plainResolvers: {
          'Leaf.bad': () => {
            calls++;
            throw new Error('sensitive db error');
          },
        },
      }),
    );

    const res = await run(post('{ a { b { c { bad } } } }'));
    expect(res.status).toBe(294);
    expect(await res.json()).toEqual({
      data: null,
      errors: [
        {
          message: 'GraphQL operation exceeds maxFieldErrors.',
          extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
        },
      ],
    });
    expect(calls).toBe(1_001);

    calls = 0;
    const formattedRun = createRunner({
      schema,
      root: { items: [{}, {}, {}] },
      security: { limits: { maxFieldErrors: 2 } },
      formatResult: ({ result }) => result,
      plainResolvers: {
        'Leaf.bad': () => {
          calls++;
          throw new Error('secret');
        },
      },
    });
    const op = await formattedRun.run({ query: '{ items { bad } }' });
    expect(op.phase).toBe('execution');
    expect(op.result).toEqual({
      data: null,
      errors: [
        {
          message: 'GraphQL operation exceeds maxFieldErrors.',
          extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
        },
      ],
    });
    expect(calls).toBe(3);
  });

  test('completes post-initial multipart and SSE incremental streams with safe OPERATION_LIMIT_EXCEEDED under maskErrors: true', async () => {
    const run = createFetchHandler(
      createRunner({
        schema,
        root: { ok: 1, items: [{}, {}, {}, {}] },
        security: { limits: { maxFieldErrors: 2 } },
        plainResolvers: {
          'Leaf.bad': () => {
            throw new Error('secret leaf failure');
          },
        },
      }),
    );

    const mpRes = await run(
      post('{ ok items @stream(initialCount: 0) { bad } }', 'multipart/mixed'),
    );
    expect(mpRes.status).toBe(200);
    expect(parseMultipart(await mpRes.text())).toEqual([
      {
        data: { ok: 1, items: [] },
        pending: [{ id: '0', path: ['items'] }],
        hasNext: true,
      },
      {
        hasNext: false,
        completed: [
          {
            id: '0',
            errors: [
              {
                message: 'GraphQL operation exceeds maxFieldErrors.',
                extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
              },
            ],
          },
        ],
      },
    ]);

    const sseRes = await run(
      post('{ ok items @stream(initialCount: 0) { bad } }', 'text/event-stream'),
    );
    expect(sseRes.status).toBe(200);
    expect(parseSSE(await sseRes.text())).toEqual([
      {
        data: { ok: 1, items: [] },
        pending: [{ id: '0', path: ['items'] }],
        hasNext: true,
      },
      {
        hasNext: false,
        completed: [
          {
            id: '0',
            errors: [
              {
                message: 'GraphQL operation exceeds maxFieldErrors.',
                extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
              },
            ],
          },
        ],
      },
    ]);

    const formattedMpRun = createFetchHandler(
      createRunner({
        schema,
        root: { ok: 1, items: [{}, {}, {}, {}] },
        security: { limits: { maxFieldErrors: 2 } },
        formatResult: ({ result }) =>
          result.errors ? { ...result, errors: [...result.errors] } : result,
        plainResolvers: {
          'Leaf.bad': () => {
            throw new Error('secret leaf failure');
          },
        },
      }),
    );
    const formattedMpRes = await formattedMpRun(
      post('{ ok items @stream(initialCount: 0) { bad } }', 'multipart/mixed'),
    );
    expect(formattedMpRes.status).toBe(200);
    expect(parseMultipart(await formattedMpRes.text())).toEqual([
      {
        data: { ok: 1, items: [] },
        pending: [{ id: '0', path: ['items'] }],
        hasNext: true,
      },
      {
        hasNext: false,
        completed: [
          {
            id: '0',
            errors: [
              {
                message: 'GraphQL operation exceeds maxFieldErrors.',
                extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
              },
            ],
          },
        ],
      },
    ]);
  });

  test('applies maxFieldErrors on trusted runners and WebSocket runner while allowing Infinity to disable', async () => {
    const trustedRun = createRunner({
      schema,
      root: { items: [{}, {}, {}] },
      trustedDocuments: new Map([['q1', '{ items { bad } }']]),
      security: { limits: { maxFieldErrors: 2 } },
      plainResolvers: {
        'Leaf.bad': () => {
          throw new Error('trusted fail');
        },
      },
    });
    await trustedRun.ready;
    const trustedOp = await trustedRun.run({ documentId: 'q1' });
    expect(trustedOp.result).toEqual({
      data: null,
      errors: [
        {
          message: 'GraphQL operation exceeds maxFieldErrors.',
          extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
        },
      ],
    });

    const unlimitedRun = createRunner({
      schema,
      root: { items: [{}, {}, {}] },
      security: { limits: { maxFieldErrors: Infinity } },
      plainResolvers: {
        'Leaf.bad': () => {
          throw new Error('secret');
        },
      },
    });
    const unlimitedOp = await unlimitedRun.run({ query: '{ items { bad } }' });
    expect(unlimitedOp.result).toMatchObject({
      data: { items: [{ bad: null }, { bad: null }, { bad: null }] },
    });
    expect(unlimitedOp.result.errors).toHaveLength(3);

    const sent: unknown[] = [];
    const close = vi.fn();
    const socket: GraphQLWebSocket = {
      protocol: graphqlTransportWs,
      send(text) {
        sent.push(JSON.parse(text));
      },
      close,
    };
    const attach = createWebSocketRunner({
      schema,
      root: { items: [{}, {}, {}] },
      security: { limits: { maxFieldErrors: 2 } },
      plainResolvers: {
        'Leaf.bad': () => {
          throw new Error('ws secret');
        },
      },
    });
    const connection = attach(socket);
    await connection.receive(JSON.stringify({ type: 'connection_init' }));
    await connection.receive(
      JSON.stringify({ id: '1', type: 'subscribe', payload: { query: '{ items { bad } }' } }),
    );
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(sent).toContainEqual({
      type: 'next',
      id: '1',
      payload: {
        data: null,
        errors: [
          {
            message: 'GraphQL operation exceeds maxFieldErrors.',
            extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
          },
        ],
      },
    });
    expect(sent).toContainEqual({ type: 'complete', id: '1' });
    connection.closed();
  });
});
