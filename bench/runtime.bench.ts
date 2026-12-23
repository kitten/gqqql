import { createFetchHandler } from '@gqqql/runtime/fetch';
import { createRunner, type RunnerOptions } from '@gqqql/runtime/runner';
import { createWebSocketRunner, graphqlTransportWs } from '@gqqql/runtime/websocket';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { afterAll, bench } from 'vitest';
import { matrixOptions, preflight } from './execution-preflight.js';

const options = {
  security: {
    limits: { maxNestedListExpansion: Infinity, maxResponseNodes: Infinity },
    introspection: { maxNestedListExpansion: Infinity },
  },
  schema: schemaFromSDL(parseSchema('type Query { echo(n: Int!): Int! }')),
  plainResolvers: { 'Query.echo': (_root, args) => args.n },
} satisfies RunnerOptions;
function pending() {
  let resolve!: (value: unknown) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

for (const size of [1, 512]) {
  const documents = Array.from({ length: size }, (_, index) => {
    const payload = { query: 'query Echo($n:Int!){echo(n:$n)} #' + index, variables: { n: 7 } };
    const body = JSON.stringify(payload);
    const framed = new TextEncoder().encode('!' + JSON.stringify({ ...payload, query: payload.query + ' café' }) + '!');
    return { payload, body, sliced: framed.subarray(1, -1), frame: JSON.stringify({ type: 'subscribe', id: 'q', payload }) };
  });
  const decoded = createRunner(options);
  const fetch = createFetchHandler(createRunner(options));
  let completed = pending();
  let value: unknown;
  const socket = createWebSocketRunner(options)({
    protocol: graphqlTransportWs,
    send(text) {
      const frame = JSON.parse(text);
      if (frame.type === 'next') value = frame.payload;
      else if (frame.type === 'connection_ack' || frame.type === 'complete') completed.resolve(value);
      else if (frame.type === 'error') completed.reject(new Error(text));
    },
    close(code, reason) { completed.reject(new Error(code + ' ' + reason)); },
  });
  await socket.receive('{"type":"connection_init"}');
  await completed.promise;
  afterAll(() => socket.closed());

  type Source = (typeof documents)[number];
  const transports = {
    decoded: async ({ payload }: Source) => (await decoded.run(payload)).result,
    fetch: async ({ body }: Source) => (await fetch(new Request('http://localhost/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    }))).json(),
    'fetch sliced single chunk': async ({ sliced }: Source) => {
      const init = {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, duplex: 'half',
        body: new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(sliced); controller.close(); } }),
      };
      return (await fetch(new Request('http://localhost/graphql', init))).json();
    },
    websocket: ({ frame }: Source) => {
      completed = pending();
      value = undefined;
      void socket.receive(frame).catch(completed.reject);
      return completed.promise;
    },
  };
  for (const [name, dispatch] of Object.entries(transports)) {
    const label = 'runner ' + name + (size === 1 ? ', repeated document' : ', rotating 512 documents');
    let cursor = 0;
    const run = () => dispatch(documents[cursor++ % size]);
    await preflight(label, run, { data: { echo: 7 } }, true);
    bench(label, async () => { await run(); }, size === 1 ? matrixOptions : {
      ...matrixOptions, warmupIterations: size * 2,
    });
  }
}

for (const [name, settings] of [
  ['sync context', { createContext: () => ({ viewer: 1 }) }],
  ['async context', { createContext: async () => ({ viewer: 1 }) }],
  ['phase observer', { onPhase: () => {} }],
  ['operation observer', { onOperation: () => {} }],
  ['output hook', {
    schema: schemaFromSDL(parseSchema('scalar Date type Query { echo(n: Int!): Date! }')),
    scalars: new Map([['Date', { coerceResult: (value: unknown) => 'day ' + value }]]),
  }],
  ['additional rule', { additionalRules: [() => ({})] }],
] as const) {
  const runner = createRunner<unknown>({ ...options, ...settings });
  const input = { query: 'query Echo($n:Int!){echo(n:$n)}', variables: { n: 7 } };
  const run = async () => (await runner.run(input)).result;
  const label = 'runner repeated document with ' + name;
  await preflight(label, run, { data: { echo: name === 'output hook' ? 'day 7' : 7 } }, true);
  bench(label, async () => { await run(); }, matrixOptions);
}

for (const maxConcurrency of [1, 4]) {
  const runner = createRunner<unknown, { viewer: number }>({
    ...options,
    batching: { maxOperations: 4, maxConcurrency },
    createContext: ({ metadata }) => metadata,
  });
  const host = { metadata: { viewer: 1 } };
  const inputs = Array.from({ length: 4 }, (_, n) => ({
    query: 'query Echo($n:Int!){echo(n:$n)}', variables: { n },
  }));
  const label = 'decoded batch with identity context, concurrency ' + maxConcurrency;
  const run = async () => (await runner.run(inputs, host)).map(outcome => outcome.result);
  await preflight(label, run, inputs.map(({ variables }) => ({ data: { echo: variables.n } })), true);
  bench(label, async () => { await run(); }, matrixOptions);
}

for (const timed of [false, true]) {
  const runner = createRunner({
    ...options,
    batching: { maxOperations: 20, maxConcurrency: 20 },
    plainResolvers: { 'Query.echo': async (_root, args) => args.n },
    createContext: () => ({}),
    formatError: error => error,
    security: {
      limits: { maxOperationCost: 32 },
      deadlines: timed ? { queryMs: 30000, mutationMs: 30000 } : undefined,
    },
  });
  const host = { signal: new AbortController().signal };
  const inputs = Array.from({ length: 20 }, (_, n) => ({
    query: 'query Echo($n:Int!){echo(n:$n)}', variables: { n },
  }));
  const label = 'decoded batch with caller signal, deadlines ' + (timed ? 'on' : 'off');
  const run = () => runner.run(inputs, host);
  await preflight(label, async () => (await run()).map(o => o.result),
    inputs.map(({ variables }) => ({ data: { echo: variables.n } })), true);
  bench(label, async () => { await run(); }, matrixOptions);
}

const bundle = Array.from({ length: 256 }, (_, i) => 'query Q' + i + '{ echo(n:' + i + ') }').join('\n');
const trusted = { ...options, trustedDocuments: new Map([['bundle', bundle]]) };
await preflight('trusted bundle', async () => (await createRunner(trusted).run({
  documentId: 'bundle', operationName: 'Q255',
})).result, { data: { echo: 255 } }, true);
bench('register 256 operations in one document', () => { createRunner(trusted); }, matrixOptions);

const trustedDocuments = new Map<string, string>();
for (let i = 0; i < 8; i++) {
  trustedDocuments.set(String(i), 'query Q' + i + '($n: Int!) { echo(n: $n) }');
}
const requests = Array.from(trustedDocuments.keys(), documentId => ({ documentId, variables: { n: 7 } }));
for (const [label, parseCache] of [['prepared', undefined], ['uncached', false]] as const) {
  const settings = { ...options, trustedDocuments, parseCache };
  const firstPass = async () => {
    const runner = createRunner(settings);
    const results = [];
    for (const request of requests) results.push((await runner.run(request)).result);
    return results;
  };
  await preflight(label, firstPass, requests.map(() => ({ data: { echo: 7 } })), true);
  bench('register 8 trusted queries, ' + label, () => { createRunner(settings); }, matrixOptions);
  bench('register and run 8 trusted queries once, ' + label, async () => { await firstPass(); }, matrixOptions);
}

const pageDocument = parseSchema(`
  type Query { feed(first: Int, last: Int): Feed }
  type Feed { edges: [Row] }
  type Row { id: Int }
`);
const unpriced = schemaFromSDL(pageDocument);
const pageSchema = schemaFromSDL(pageDocument, { fieldPolicies: {
  'Query.feed': { costWeight: 2, costMultiplier: ['first', 'last'] },
} });
const pageQuery = 'query Page($n: Int!) { feed(first: $n) { edges { id } } }';
const feed = { edges: [{ id: 1 }, { id: 2 }] };
for (const source of ['warm', 'uncached', 'trusted']) {
  for (const [arm, schema, maxOperationCost] of [
    ['disabled', unpriced, Infinity],
    ['generic', unpriced, 4],
    ['admitted', pageSchema, 10],
    ['rejected', pageSchema, 9],
  ] as const) {
    const runner = createRunner({
      schema,
      root: { feed },
      parseCache: source === 'uncached' ? false : undefined,
      trustedDocuments: source === 'trusted' ? new Map([['page', pageQuery]]) : undefined,
      security: { limits: { maxOperationCost } },
    });
    const input = source === 'trusted'
      ? { documentId: 'page', variables: { n: 2 } }
      : { query: pageQuery, variables: { n: 2 } };
    const label = 'operation cost, ' + source + ', ' + arm;
    const run = async () => (await runner.run(input)).result;
    const expected = arm === 'rejected'
      ? { errors: [{ message: 'GraphQL operation exceeds maxOperationCost.', extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] }
      : { data: { feed } };
    await preflight(label, run, expected, true);
    bench(label, async () => { await run(); }, matrixOptions);
  }
}
