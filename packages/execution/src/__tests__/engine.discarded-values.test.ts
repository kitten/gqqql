// @ref LLP 0009#discarded-resolver-values
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { deferredPromise as deferred } from '../../../../verification/helpers/deferred';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { execute, executeIncrementally, lazy, type IncrementalExecutionResult, type IncrementalPayload } from '../index';
import { operationDeadline } from '../internal';

const schema = withIncrementalDirectives(buildTestSchema(`
  scalar Tick
  type Query { box: Box, boxes: [Box], numbers: [Int], ticks: [Tick], strict: [Int!], strictBoxes: [Box!], nested: [[Int!]!], slow: String }
  type Box { id: ID, must: Int!, values: [Int], label: String }
`));

async function macrotasks(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise(resolve => setTimeout(resolve, 0));
}

async function unhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const causes: unknown[] = [];
  const record = (cause: unknown) => { causes.push(cause); };
  process.on('unhandledRejection', record);
  try {
    await run();
    await macrotasks();
  } finally {
    process.off('unhandledRejection', record);
  }
  return causes;
}

function stream(result: IncrementalExecutionResult): AsyncIterableIterator<IncrementalPayload> {
  if (!('next' in result)) throw new Error('Expected more than one payload: ' + JSON.stringify(result));
  return result;
}

const late = () => Promise.reject(new Error('late'));

const source = (pull: Promise<IteratorResult<unknown>>) => ({
  [Symbol.asyncIterator]: () => ({ next: () => pull, return: async () => ({ done: true, value: undefined }) }),
});

it('quiets the entries of a list that resolves after the request was aborted', async () => {
  expect(await unhandledRejections(async () => {
    const controller = new AbortController();
    const resumed = deferred<void>();
    const result = execute({
      schema, document: parse('{ numbers }'), signal: controller.signal,
      resolvers: { 'Query.numbers': async () => { await resumed.promise; return [late(), 2, late()]; } },
    });
    controller.abort();
    expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    resumed.resolve();
  })).toEqual([]);

  expect(await unhandledRejections(async () => {
    const controller = new AbortController();
    expect(await execute({
      schema, document: parse('{ box { values } }'), signal: controller.signal,
      resolvers: { 'Query.box': async () => ({}), 'Box.values': () => { controller.abort(); return [late(), 2]; } },
    })).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
  })).toEqual([]);
});

it('quiets the entries of a list that resolves or returns after the deadline', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const timed = () => ({ schema, document: parse('{ numbers }'), [operationDeadline]: 10 });
    const timeout = { data: { numbers: null }, errors: [{ path: ['numbers'], extensions: { code: 'OPERATION_TIMEOUT' } }] };
    expect(await unhandledRejections(async () => {
      const resumed = deferred<void>();
      const result = execute({
        ...timed(), resolvers: { 'Query.numbers': async () => { await resumed.promise; return [late(), 2]; } },
      });
      clock.mockReturnValue(10);
      resumed.resolve();
      expect(await result).toMatchObject(timeout);
    })).toEqual([]);

    clock.mockReturnValue(0);
    expect(await unhandledRejections(async () => {
      expect(await execute({
        ...timed(), resolvers: { 'Query.numbers': () => { clock.mockReturnValue(10); return [late(), 2]; } },
      })).toMatchObject(timeout);
    })).toEqual([]);

    clock.mockReturnValue(0);
    expect(await unhandledRejections(async () => {
      expect(await execute({
        ...timed(), batchResolvers: { 'Query.numbers': () => { clock.mockReturnValue(10); return [[late(), 2]]; } },
      })).toMatchObject(timeout);
    })).toEqual([]);

    clock.mockReturnValue(0);
    expect(await unhandledRejections(async () => {
      const numbers = Object.defineProperty([0, late()], 0, { get() { clock.mockReturnValue(10); return 1; } });
      expect(await execute({ ...timed(), root: { numbers } })).toMatchObject(timeout);
    })).toEqual([]);

    clock.mockReturnValue(0);
    expect(await unhandledRejections(async () => {
      expect(await execute({
        ...timed(), document: parse('{ ticks }'), root: { ticks: [1, late()] },
        scalars: new Map([['Tick', { coerceResult(value: unknown) { clock.mockReturnValue(10); return value; } }]]),
      })).toMatchObject({ data: { ticks: null }, errors: [{ path: ['ticks'], extensions: { code: 'OPERATION_TIMEOUT' } }] });
    })).toEqual([]);

    clock.mockReturnValue(0);
    expect(await unhandledRejections(async () => {
      const pull = deferred<IteratorResult<unknown>>();
      const result = executeIncrementally({ ...timed(), root: { numbers: source(pull.promise) } });
      clock.mockReturnValue(10);
      pull.resolve({ done: false, value: late() });
      expect(await result).toMatchObject(timeout);
    })).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});

it('quiets a list that resolves under a parent nulled by a required sibling', async () => {
  expect(await unhandledRejections(async () => {
    const must = deferred<number>();
    const values = deferred<unknown[]>();
    const slow = deferred<string>();
    const result = execute({
      schema, document: parse('{ box { must values } slow }'), root: { box: {} },
      resolvers: { 'Box.must': () => must.promise, 'Box.values': () => values.promise, 'Query.slow': () => slow.promise },
    });
    must.reject(new Error('required'));
    values.resolve([late(), 2]);
    await macrotasks();
    slow.resolve('done');
    expect(await result).toEqual({
      data: { box: null, slow: 'done' },
      errors: [{ message: 'required', path: ['box', 'must'], extensions: { coordinate: 'Box.must' } }],
    });
  })).toEqual([]);
});

it('quiets a list that resolves for a cancelled position of a pending column', async () => {
  expect(await unhandledRejections(async () => {
    const values = Array.from({ length: 80 }, () => deferred<unknown[]>());
    const result = execute({
      schema, document: parse('{ boxes { values must } }'),
      root: { boxes: values.map((_, index) => ({ index, must: index === 79 ? null : 1 })) },
      resolvers: { 'Box.values': parent => values[(parent as { index: number }).index].promise },
    });
    values[79].resolve([late(), 2]);
    await macrotasks();
    for (const value of values) value.resolve([1]);
    const { data, errors } = await result as { data: { boxes: unknown[] }; errors: unknown[] };
    expect(data.boxes[78]).toEqual({ values: [1], must: 1 });
    expect(data.boxes[79]).toBe(null);
    expect(errors).toMatchObject([{ path: ['boxes', 79, 'must'] }]);
  })).toEqual([]);
});

it('quiets the unvisited entries of an array whose list is nulled by an earlier entry', async () => {
  expect(await unhandledRejections(async () => {
    expect(execute({
      schema, document: parse('{ strict strictBoxes { id } nested }'),
      root: { strict: [1, null, late()], strictBoxes: [null, late()], nested: [[null], late()] },
    })).toMatchObject({
      data: { strict: null, strictBoxes: null, nested: null },
      errors: [{ path: ['strict', 1] }, { path: ['strictBoxes', 0] }, { path: ['nested', 0, 0] }],
    });
  })).toEqual([]);
});

it('quiets batch results for dead positions and reports live rejections', async () => {
  expect(await unhandledRejections(async () => {
    const labels = deferred<unknown[]>();
    const result = execute({
      schema, document: parse('{ boxes { label must } }'), root: { boxes: [{ must: null }, { must: 1 }] },
      batchResolvers: { 'Box.label': () => labels.promise },
    });
    labels.resolve([late(), Promise.reject(new Error('live'))]);
    expect(await result).toEqual({
      data: { boxes: [null, { label: null, must: 1 }] },
      errors: [
        { message: 'Cannot return null for non-nullable field Box.must.', path: ['boxes', 0, 'must'], extensions: { coordinate: 'Box.must' } },
        { message: 'live', path: ['boxes', 1, 'label'], extensions: { coordinate: 'Box.label' } },
      ],
    });
  })).toEqual([]);

  expect(await unhandledRejections(async () => {
    expect(await execute({
      schema, document: parse('{ boxes { values } }'), root: { boxes: [{}] },
      batchResolvers: { 'Box.values': async () => [[late()], [late()]] },
    })).toMatchObject({
      data: { boxes: [{ values: null }] },
      errors: [{ message: 'A batch resolver must return one result per parent.', path: ['boxes', 0, 'values'] }],
    });
  })).toEqual([]);

  expect(await unhandledRejections(async () => {
    const controller = new AbortController();
    const values = deferred<unknown[]>();
    const result = execute({
      schema, document: parse('{ boxes { values } }'), root: { boxes: [{}, {}] }, signal: controller.signal,
      batchResolvers: { 'Box.values': () => values.promise },
    });
    controller.abort();
    expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    values.resolve([[late()], late()]);
  })).toEqual([]);
});

it('quiets loader results for dead positions and reports live rejections', async () => {
  expect(await unhandledRejections(async () => {
    const must = deferred<number>();
    const loaded = deferred<unknown[]>();
    const load = vi.fn(() => loaded.promise);
    const result = execute({
      schema, document: parse('{ boxes { label must } }'), root: { boxes: [{ id: 1 }, { id: 2 }] },
      resolvers: {
        'Box.label': parent => lazy(load, (parent as { id: number }).id),
        'Box.must': parent => (parent as { id: number }).id === 1 ? must.promise : 1,
      },
    });
    expect(load).toHaveBeenCalledTimes(1);
    must.reject(new Error('required'));
    loaded.resolve([late(), Promise.reject(new Error('live'))]);
    expect(await result).toEqual({
      data: { boxes: [null, { label: null, must: 1 }] },
      errors: [
        { message: 'required', path: ['boxes', 0, 'must'], extensions: { coordinate: 'Box.must' } },
        { message: 'live', path: ['boxes', 1, 'label'], extensions: { coordinate: 'Box.label' } },
      ],
    });
  })).toEqual([]);

  expect(await unhandledRejections(async () => {
    expect(await execute({
      schema, document: parse('{ boxes { values } }'), root: { boxes: [{}] },
      resolvers: { 'Box.values': () => lazy(async () => [[late()], late()], 1) },
    })).toMatchObject({
      data: { boxes: [{ values: null }] },
      errors: [{ message: 'A loader must return one result per key.', path: ['boxes', 0, 'values'] }],
    });
  })).toEqual([]);

  expect(await unhandledRejections(async () => {
    const controller = new AbortController();
    const loaded = deferred<unknown[]>();
    const result = execute({
      schema, document: parse('{ boxes { values } }'), root: { boxes: [{}] }, signal: controller.signal,
      resolvers: { 'Box.values': () => lazy(() => loaded.promise, 1) },
    });
    controller.abort();
    expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    loaded.resolve([[late(), 2]]);
  })).toEqual([]);
});

it('quiets unread streamed array entries and reports a rejection once its entry is read', async () => {
  expect(await unhandledRejections(async () => {
    const entries = [deferred<number>(), deferred<number>(), deferred<number>()];
    const output = stream(await executeIncrementally({
      schema, document: parse('{ numbers @stream }'), root: { numbers: entries.map(entry => entry.promise) },
    }));
    expect((await output.next()).value).toEqual({ data: { numbers: [] }, pending: [{ id: '0', path: ['numbers'] }], hasNext: true });
    entries[1].reject(new Error('second'));
    await macrotasks();
    entries[0].resolve(1);
    expect((await output.next()).value).toEqual({ incremental: [{ id: '0', subPath: [0], items: [1] }], hasNext: true });
    expect((await output.next()).value).toEqual({
      incremental: [{ id: '0', subPath: [1], items: [null], errors: [
        { message: 'second', path: ['numbers', 1], extensions: { coordinate: 'Query.numbers' } },
      ] }],
      hasNext: true,
    });
    entries[2].resolve(3);
    expect((await output.next()).value).toEqual({ incremental: [{ id: '0', subPath: [2], items: [3] }], hasNext: true });
    expect((await output.next()).value).toEqual({ completed: [{ id: '0' }], hasNext: false });
  })).toEqual([]);
});

it('quiets unread streamed array entries that reject after the stream is closed', async () => {
  expect(await unhandledRejections(async () => {
    const entries = [deferred<number>(), deferred<number>()];
    const output = stream(await executeIncrementally({
      schema, document: parse('{ numbers @stream }'), root: { numbers: entries.map(entry => entry.promise) },
    }));
    expect((await output.next()).value).toMatchObject({ data: { numbers: [] }, hasNext: true });
    expect(await output.return!()).toEqual({ done: true, value: undefined });
    for (const entry of entries) entry.reject(new Error('unread'));
  })).toEqual([]);
});

it('quiets a source item that arrives after its list was nulled or its stream was closed', async () => {
  expect(await unhandledRejections(async () => {
    const must = deferred<number>();
    const pull = deferred<IteratorResult<unknown>>();
    const result = executeIncrementally({
      schema, document: parse('{ box { values must } }'), root: { box: { values: source(pull.promise) } },
      resolvers: { 'Box.must': () => must.promise },
    });
    must.reject(new Error('required'));
    expect(await result).toMatchObject({ data: { box: null }, errors: [{ message: 'required', path: ['box', 'must'] }] });
    pull.resolve({ done: false, value: late() });
  })).toEqual([]);

  expect(await unhandledRejections(async () => {
    const pull = deferred<IteratorResult<unknown>>();
    const output = stream(await executeIncrementally({
      schema, document: parse('{ numbers @stream }'), root: { numbers: source(pull.promise) },
    }));
    expect((await output.next()).value).toMatchObject({ data: { numbers: [] }, hasNext: true });
    const payload = output.next();
    await macrotasks();
    expect(await output.return!()).toEqual({ done: true, value: undefined });
    expect(await payload).toEqual({ done: true, value: undefined });
    pull.resolve({ done: false, value: late() });
  })).toEqual([]);
});
