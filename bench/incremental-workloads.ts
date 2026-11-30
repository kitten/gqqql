import { executeIncrementally } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { encodeEventStream, encodeMultipart } from '@gqqql/runner/response';
import type { IncrementalPayload } from '@gqqql/execution';
import { schemaFromSDL, withIncrementalDirectives } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = withIncrementalDirectives(schemaFromSDL(parseSchema(`
  type Query { rows: [Row!]! row: Row! }
  type Row { id: Int! title: String! items: [Int!]! children: [Row!]! }
`)));
const values = Array.from({ length: 128 }, (_, i) => i);
const row = { id: 7, title: 'sample', items: values };

const fixtures = [
  {
    name: 'nested defers', source: '{ row { id ... @defer { title ... @defer { items } } } }',
    root: { row }, expected: { payloads: 3, patches: 2, pending: 2, completed: 2 },
  },
  {
    name: 'overlapping defer', source: '{ row { title ... @defer { title id } } }',
    root: { row }, expected: { payloads: 1, patches: 0, pending: 0, completed: 0 },
  },
  {
    name: 'wide streams', source: '{ rows { id items @stream(initialCount: 1) } }',
    root: { rows: Array.from({ length: 24 }, (_, id) => ({ id, items: values.slice(0, 5) })) },
    expected: { payloads: 121, patches: 96, pending: 24, completed: 24 },
  },
  {
    name: 'sync stream', source: '{ row { id items @stream(initialCount: 1) } }',
    root: { row }, expected: { payloads: 129, patches: 127, pending: 1, completed: 1 },
  },
  {
    name: 'object stream', source: '{ row { children @stream(initialCount: 1) { id title ... @defer { items } } } }',
    root: { row: { ...row, children: values.slice(0, 24).map(id => ({ id, title: 'row', items: [id] })) } },
    expected: { payloads: 49, patches: 47, pending: 25, completed: 25 },
  },
  {
    name: 'async stream', source: '{ row { id items @stream(initialCount: 1) } }',
    root: { row: { ...row, items: { async *[Symbol.asyncIterator]() { yield* values; } } } },
    expected: { payloads: 129, patches: 127, pending: 1, completed: 1 },
  },
];

export function incrementalCases({
  execute = executeIncrementally, eventStream = encodeEventStream, multipart = encodeMultipart,
} = {}) {
  return fixtures.map(({ name: workload, source, root, expected }) => {
    const document = parse(source);
    const request = { schema, document, root, validate: false as const };
    async function* payloads() {
      const result = await execute(request);
      if (Symbol.asyncIterator in result) yield* result;
      else yield result;
    }
    async function collect() {
      const counts = { payloads: 0, patches: 0, pending: 0, completed: 0 };
      for await (const payload of payloads()) {
        const staged = payload as Partial<IncrementalPayload>;
        if ('errors' in payload && payload.errors?.length) throw Error('Unexpected incremental errors');
        counts.payloads++;
        if ('incremental' in staged) counts.patches += staged.incremental?.length ?? 0;
        if ('pending' in staged) counts.pending += staged.pending?.length ?? 0;
        if ('completed' in staged) counts.completed += staged.completed?.length ?? 0;
      }
      return counts;
    }
    const cases = [
      { name: 'consume stages', asynchronous: true, run: async () => { await collect(); } },
      { name: 'initial and cancel', asynchronous: true, async run() {
        const stream = payloads();
        await stream.next();
        await stream.return(undefined);
      } },
    ];
    if (workload === 'sync stream') {
      cases.push(
        { name: 'SSE', asynchronous: true, async run() {
          for await (const chunk of eventStream(payloads())) if (!chunk.byteLength) throw Error('Empty SSE frame');
        } },
        { name: 'multipart', asynchronous: true, async run() {
          for await (const chunk of multipart(payloads())) if (!chunk.byteLength) throw Error('Empty multipart frame');
        } },
      );
    }
    return { workload, source, expected, collect, cases };
  });
}

export async function backpressureProbe() {
  let reads = 0;
  let returns = 0;
  const items = {
    [Symbol.asyncIterator]() {
      return {
        async next() { return { value: reads++, done: false }; },
        async return() { returns++; return { value: undefined, done: true }; },
      };
    },
  };
  const result = await executeIncrementally({
    schema, document: parse('{ row { items @stream(initialCount: 1) } }'),
    root: { row: { items } },
  });
  if (!(Symbol.asyncIterator in result)) throw Error('Expected a backpressured iterator');
  const first = await result.next();
  const readsAfterInitial = reads;
  await Promise.resolve();
  const readsWithoutPull = reads;
  const later = await result.next();
  const readsAfterPatch = reads;
  await result.return?.();
  const afterCancel = await result.next();
  return { first, later, readsAfterInitial, readsWithoutPull, readsAfterPatch, returns, afterCancel };
}
