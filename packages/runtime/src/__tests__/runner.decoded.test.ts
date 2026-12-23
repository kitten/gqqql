// @ref LLP 0016#decoded-operations
import { expect, test, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createRunner, BatchRequestError, type OperationBody } from '../runner';
import { createFetchHandler } from '../fetch';

const schema = buildTestSchema(
  'type Query { value: Int echo(n:Int!): Int } type Mutation { write: Int } type Subscription { tick: Int }',
);
const read = { query: '{value}' };
const write = { query: 'mutation {write}' };
const batching = { maxOperations: 5, maxConcurrency: 2 };

test('preflights the entire decoded list before a write', async () => {
  const change = vi.fn();
  const runner = createRunner({ schema, batching, plainResolvers: { 'Mutation.write': change } });
  const single = createRunner({ schema });
  await expect(single.run([read])).rejects.toMatchObject({ reason: 'disabled' });
  expect(() => createFetchHandler(single, { batching: true })).toThrow();
  for (const list of [[], Array(6).fill(read)])
    await expect(runner.run(list)).rejects.toMatchObject({ reason: 'size' });
  for (const bad of [
    [write, {}],
    [write, [read]],
    [write, { ...read, extensions: 1 }],
    Object.assign(Array(2), { 0: write }),
  ]) {
    const result = runner.run(bad as OperationBody[]);
    await expect(result).rejects.toBeInstanceOf(BatchRequestError);
    await expect(result).rejects.toMatchObject({ reason: 'member', batchIndex: 1 });
  }
  expect(change).not.toHaveBeenCalled();
  expect(await runner.run({} as OperationBody)).toMatchObject({ phase: 'request' });
});

test('correlates concurrent duplicate operations, early errors and viewer state by original slot', async () => {
  type Meta = { viewer: number; inputs: OperationBody[] };
  const seen = new Map<Meta, number[]>();
  const runner = createRunner<number, Meta>({
    schema,
    batching,
    async createContext({ metadata, batchIndex, operation }) {
      expect(metadata.inputs[batchIndex!].query).toBe(read.query);
      expect(operation.operation).toBe('query');
      seen.get(metadata)!.push(batchIndex!);
      if (batchIndex === 1) throw new Error('private');
      return metadata.viewer;
    },
    plainResolvers: { 'Query.value': (_, __, viewer) => viewer },
    formatResult(outcome, { metadata, batchIndex, context }) {
      expect(seen.has(metadata)).toBe(true);
      expect(context).toBe(batchIndex === 2 ? metadata.viewer : undefined);
      return outcome.result;
    },
  });
  async function handle(viewer: number) {
    const inputs = JSON.parse(
      JSON.stringify([
        { query: '{bad}' },
        { ...read, extensions: { tag: 1 } },
        read,
        { query: 'subscription {tick}' },
      ]),
    );
    const metadata = { viewer, inputs };
    seen.set(metadata, []);
    const results = await runner.run(inputs as OperationBody[], { metadata });
    expect(results.map(r => r.phase)).toEqual(['validation', 'request', 'execution', 'operation']);
    expect(results[1].operation).toBe(results[2].operation);
    expect(seen.get(metadata)).toEqual([1, 2]);
    const body = JSON.stringify(results.map(r => r.result));
    expect(body).not.toContain('private');
    expect(JSON.parse(body)[2]).toEqual({ data: { value: viewer } });
  }
  await Promise.all([handle(1), handle(2)]);
});

test('keeps registered keys per invocation even when the AST is reused', async () => {
  const source = 'query A{value} query B{value}';
  const observed = vi.fn(),
    factory = vi.fn(),
    formatted = vi.fn();
  const runner = createRunner({
    schema,
    batching,
    trustedDocuments: new Map([
      ['a', source],
      ['b', source],
    ]),
    onOperation: observed,
    createContext: factory,
    formatResult(outcome, info) {
      formatted(info.documentId, info.batchIndex);
      return outcome.result;
    },
  });
  const results = await runner.run(
    ['unknown', 'a', 'b', 'a', 'b'].map((documentId, i) => ({
      documentId,
      operationName: i === 3 ? 'C' : i === 4 ? 'B' : 'A',
    })),
  );
  expect(results.map(r => r.phase)).toEqual([
    'request',
    'execution',
    'execution',
    'operation',
    'execution',
  ]);
  expect(formatted.mock.calls.sort((a, b) => a[1] - b[1])).toEqual([
    [undefined, 0],
    ['a', 1],
    ['b', 2],
    ['a', 3],
    ['b', 4],
  ]);
  for (const hook of [observed, factory])
    expect(hook.mock.calls.map(([info]) => [info.documentId, info.batchIndex])).toEqual([
      ['a', 1],
      ['b', 2],
      ['b', 4],
    ]);
});

test('gives each formatter the original error list and resets indices per result', async () => {
  const metadata = { id: 1 };
  const originals = new Map<number, readonly unknown[]>();
  const runner = createRunner<unknown, typeof metadata>({
    schema,
    batching,
    formatError(error, info) {
      expect(info.metadata).toBe(metadata);
      const { errors, errorIndex, batchIndex } = info;
      if (!errorIndex) originals.set(batchIndex!, errors);
      expect(errors).toBe(originals.get(batchIndex!));
      expect(errors[errorIndex]).toBe(error);
      expect(errors[0].message).not.toBe('changed');
      return { message: 'changed' };
    },
  });
  const invalid = { query: '{missing other}' };
  const results = await runner.run([invalid, invalid], { metadata });
  expect(results.map(r => r.result.errors?.length)).toEqual([2, 2]);
  expect(originals.size).toBe(2);
});

test('stops queued writes when the host cancels pending context or a formatter throws', async () => {
  const change = vi.fn();
  const controller = new AbortController();
  const failure = new Error('host');
  const runner = createRunner({
    schema,
    batching: { maxOperations: 2 },
    plainResolvers: { 'Mutation.write': change },
    createContext() {
      controller.abort(failure);
      return new Promise(() => {});
    },
    formatResult() {
      throw failure;
    },
  });
  await expect(runner.run([read, write], { signal: controller.signal })).rejects.toBe(failure);
  await expect(runner.run([{ query: '{' }, write])).rejects.toBe(failure);
  expect(change).not.toHaveBeenCalled();
});

test('creates context once before input coercion and never for a statically invalid document', async () => {
  const factory = vi.fn().mockRejectedValueOnce(new Error('first')).mockResolvedValue(1);
  const runner = createRunner({ schema, createContext: factory });
  const body = { query: 'query($n:Int!){echo(n:$n)}' };
  expect((await runner.run({ query: '{missing}' })).phase).toBe('validation');
  expect((await runner.run(body)).phase).toBe('request');
  expect((await runner.run(body)).phase).toBe('input');
  expect(factory).toHaveBeenCalledTimes(2);
});
