// @ref LLP 0009#discarded-resolver-values
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { deferredPromise as deferred } from '../../../../verification/helpers/deferred';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import {
  execute,
  executeIncrementally,
  lazy,
  type IncrementalExecutionResult,
  type IncrementalPayload,
} from '../index';
import { iterableDeadlineStride } from '../deadline';
import { ExecutionDeadline, operationDeadline } from '../internal';

const schema = withIncrementalDirectives(
  buildTestSchema(`
  scalar Tick
  type Query { box: Box, boxes: [Box], numbers: [Int], ticks: [Tick], strict: [Int!], strictBoxes: [Box!], nested: [[Int!]!], slow: String }
  type Box { id: ID, must: Int!, values: [Int], label: String }
`),
);

async function macrotasks(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise(resolve => setTimeout(resolve, 0));
}

async function unhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const causes: unknown[] = [];
  const record = (cause: unknown) => {
    causes.push(cause);
  };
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
  if (!('next' in result))
    throw new Error('Expected more than one payload: ' + JSON.stringify(result));
  return result;
}

const late = () => Promise.reject(new Error('late'));

it('does not admit pending work returned after a child aborts execution', async () => {
  for (const batch of [false, true]) {
    const controller = new AbortController();
    const stop = () => {
      controller.abort();
      return new Promise<never>(() => {});
    };
    const result = await execute({
      schema,
      document: parse('{ box { values } }'),
      signal: controller.signal,
      resolvers: { 'Query.box': async () => ({}), 'Box.values': stop },
      batchResolvers: batch ? { 'Box.values': stop } : undefined,
    });
    expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
  }
});

it('observes stored rejections if thenable inspection fails', async () => {
  const broken = (value: unknown) =>
    Object.defineProperty([value], 'then', {
      get() {
        throw new Error('inspection');
      },
    });
  expect(
    await unhandledRejections(async () => {
      for (const fields of [
        { resolvers: { 'Query.numbers': () => broken(late()) } },
        { batchResolvers: { 'Query.numbers': () => broken([late()]) } },
        { resolvers: { 'Query.numbers': () => lazy(() => broken([late()]), 1) } },
      ]) {
        const result = await execute({ schema, document: parse('{ numbers }'), ...fields });
        expect(result.errors).toMatchObject([{ message: 'inspection', path: ['numbers'] }]);
      }
    }),
  ).toEqual([]);
});

function openCursor() {
  return {
    [Symbol.asyncIterator]: vi.fn(function (this: unknown) {
      return this;
    }),
    next: vi.fn(async () => ({ done: true, value: undefined })),
    return: vi.fn(late),
  };
}

it.each(['field', 'batch', 'row', 'nested', 'outer', 'during abort'])(
  'closes an open %s list arriving after abort without acquiring or pulling it',
  async route => {
    const cursor = openCursor();
    const controller = new AbortController();
    const source = deferred<typeof cursor>();
    const nested = route === 'nested' || route === 'outer';
    const batch = route === 'batch' || route === 'row';
    expect(
      await unhandledRejections(async () => {
        const result = execute({
          schema,
          document: parse(nested ? '{ nested }' : '{ numbers }'),
          signal: controller.signal,
          batchResolvers: batch
            ? {
                'Query.numbers': field => {
                  void field.signal;
                  return route === 'batch'
                    ? source.promise.then(value => [value])
                    : [source.promise];
                },
              }
            : undefined,
          root: {
            nested:
              route === 'outer'
                ? source.promise.then(value => [value, Promise.resolve(value)])
                : [source.promise],
            numbers() {
              if (route === 'during abort') controller.abort();
              return source.promise;
            },
          },
        });
        controller.abort();
        expect(await result).toEqual({
          data: null,
          errors: [{ message: 'Execution was aborted.' }],
        });
        source.resolve(cursor);
      }),
    ).toEqual([]);
    expect(cursor[Symbol.asyncIterator]).not.toHaveBeenCalled();
    expect(cursor.next).not.toHaveBeenCalled();
    expect(cursor.return).toHaveBeenCalledTimes(1);
  },
);

it.each(['column', 'batch', 'signals'])(
  'closes only the late list under a nulled %s row',
  async route => {
    const cursor = openCursor();
    const rows = Array.from({ length: 10 }, (_, index) => ({ must: index === 9 ? null : 1 }));
    const values = deferred<unknown[]>();
    const result = execute({
      schema,
      document: parse('{ boxes { values must } }'),
      root: { boxes: rows },
      resolvers: {
        'Box.values': parent =>
          values.promise.then(all => all[rows.indexOf(parent as (typeof rows)[number])]),
      },
      batchResolvers:
        route === 'column'
          ? undefined
          : {
              'Box.values': field => {
                if (route === 'signals') void field.signal;
                return values.promise;
              },
            },
    });
    values.resolve(rows.map(row => (row.must ? [1] : Promise.resolve(cursor))));
    expect(await result).toMatchObject({
      data: { boxes: rows.map(row => (row.must ? { values: [1], must: 1 } : null)) },
      errors: [{ path: ['boxes', 9, 'must'] }],
    });
    await macrotasks();
    expect(cursor.next).not.toHaveBeenCalled();
    expect(cursor.return).toHaveBeenCalledTimes(1);
  },
);

it('leaves late iterable factories, accessors and non-list values alone', async () => {
  const controller = new AbortController();
  const cursor = openCursor();
  const acquire = vi.fn(() => cursor);
  const source = deferred<unknown[]>();
  const result = execute({
    schema,
    document: parse('{ nested slow }'),
    signal: controller.signal,
    root: { nested: source.promise, slow: source.promise.then(() => cursor) },
  });
  controller.abort();
  await result;
  source.resolve([
    { [Symbol.asyncIterator]: acquire },
    Object.defineProperty({ ...cursor }, 'return', { get: acquire }),
    [cursor],
  ]);
  await macrotasks();
  expect(acquire).not.toHaveBeenCalled();
  expect(cursor.return).not.toHaveBeenCalled();
});

it('keeps ownership with an admitted cursor when another list position resolves to it late', async () => {
  const controller = new AbortController();
  const pending = deferred<unknown>();
  const close = vi.fn(async () => ({ done: true, value: undefined }));
  const cursor = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: vi.fn(() => new Promise<never>(() => {})),
    return: close,
  };
  const result = execute({
    schema,
    document: parse('{ nested }'),
    signal: controller.signal,
    root: { nested: [cursor, pending.promise] },
  });
  controller.abort();
  await result;
  pending.resolve(cursor);
  await macrotasks();
  expect(cursor.next).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

it('closes a promised inner list skipped after an earlier non-null item fails', async () => {
  const cursor = openCursor();
  const pending = deferred<unknown>();
  const result = execute({
    schema,
    document: parse('{ nested }'),
    root: { nested: [null, pending.promise] },
  });
  expect(await result).toMatchObject({ data: { nested: null }, errors: [{ path: ['nested', 0] }] });
  pending.resolve(cursor);
  await macrotasks();
  expect(cursor.next).not.toHaveBeenCalled();
  expect(cursor.return).toHaveBeenCalledTimes(1);
});

const source = (pull: Promise<IteratorResult<unknown>>) => ({
  [Symbol.asyncIterator]: () => ({
    next: () => pull,
    return: async () => ({ done: true, value: undefined }),
  }),
});

it('closes an unread promised inner cursor when its stream closes', async () => {
  const cursor = openCursor();
  const item = deferred<typeof cursor>();
  const output = stream(
    await executeIncrementally({
      schema,
      document: parse('{ nested @stream }'),
      root: { nested: [item.promise] },
    }),
  );
  await output.next();
  await output.return!();
  item.resolve(cursor);
  await macrotasks();
  expect(cursor.next).not.toHaveBeenCalled();
  expect(cursor.return).toHaveBeenCalledTimes(1);
});

it('does not close a late alias of a cursor exhausted in an earlier stream stage', async () => {
  const inner = openCursor();
  const late = deferred<IteratorResult<unknown>>();
  const outer = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: vi.fn(() => late.promise).mockResolvedValueOnce({ done: false, value: inner }),
  };
  const output = stream(
    await executeIncrementally({
      schema,
      document: parse('{ nested @stream }'),
      root: { nested: outer },
    }),
  );
  await output.next();
  expect((await output.next()).value).toMatchObject({ incremental: [{ items: [[]] }] });
  const demand = output.next();
  await macrotasks();
  expect(outer.next).toHaveBeenCalledTimes(2);
  await output.return!();
  await demand;
  late.resolve({ done: false, value: inner });
  await macrotasks();
  expect(inner.return).not.toHaveBeenCalled();
});

it('closes a late array-backed async cursor while observing stored rejections', async () => {
  const cursor = openCursor();
  const controller = new AbortController();
  const pending = deferred<unknown>();
  expect(
    await unhandledRejections(async () => {
      const result = execute({
        schema,
        document: parse('{ numbers }'),
        root: { numbers: pending.promise },
        signal: controller.signal,
      });
      controller.abort();
      await result;
      pending.resolve(Object.assign([late()], cursor));
    }),
  ).toEqual([]);
  expect(cursor.return).toHaveBeenCalledTimes(1);
  expect(cursor.next).not.toHaveBeenCalled();
});

it('closes an open list cursor when thenable inspection fails', async () => {
  const cursor = Object.defineProperty(openCursor(), 'then', {
    get() {
      throw new Error('broken then');
    },
  });
  const result = await execute({
    schema,
    document: parse('{ numbers }'),
    root: { numbers: cursor },
  });
  expect(result.errors).toMatchObject([{ message: 'broken then', path: ['numbers'] }]);
  expect(cursor.return).toHaveBeenCalledTimes(1);
  expect(cursor.next).not.toHaveBeenCalled();
});

it('releases an already started async generator without advancing a fresh generator', async () => {
  const opened = vi.fn();
  const closed = vi.fn();
  async function* numbers() {
    opened();
    try {
      yield 1;
    } finally {
      closed();
    }
  }
  const started = numbers();
  await started.next();
  const controller = new AbortController();
  const lists = deferred<unknown[]>();
  const result = execute({
    schema,
    document: parse('{ nested }'),
    signal: controller.signal,
    root: { nested: lists.promise },
  });
  controller.abort();
  await result;
  lists.resolve([started, numbers()]);
  await macrotasks();
  expect(opened).toHaveBeenCalledTimes(1);
  expect(closed).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  'closes a late inner cursor from a pending pull (stream = %s)',
  async streamed => {
    const cursor = openCursor();
    const controller = new AbortController();
    const pull = deferred<IteratorResult<unknown>>();
    const request = {
      schema,
      document: parse(streamed ? '{ nested @stream }' : '{ nested }'),
      signal: controller.signal,
      root: { nested: source(pull.promise) },
    };
    if (streamed) {
      const output = stream(await executeIncrementally(request));
      await output.next();
      const payload = output.next();
      await macrotasks();
      await output.return!();
      await payload;
    } else {
      const result = execute(request);
      controller.abort();
      await result;
    }
    pull.resolve({ done: false, value: Promise.resolve(cursor) });
    await macrotasks();
    expect(cursor.next).not.toHaveBeenCalled();
    expect(cursor.return).toHaveBeenCalledTimes(1);
  },
);

it('quiets the entries of a list that resolves after the request was aborted', async () => {
  expect(
    await unhandledRejections(async () => {
      const controller = new AbortController();
      const resumed = deferred<void>();
      const result = execute({
        schema,
        document: parse('{ numbers }'),
        signal: controller.signal,
        resolvers: {
          'Query.numbers': async () => {
            await resumed.promise;
            return [late(), 2, late()];
          },
        },
      });
      controller.abort();
      expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
      resumed.resolve();
    }),
  ).toEqual([]);

  expect(
    await unhandledRejections(async () => {
      const controller = new AbortController();
      expect(
        await execute({
          schema,
          document: parse('{ box { values } }'),
          signal: controller.signal,
          resolvers: {
            'Query.box': async () => ({}),
            'Box.values': () => {
              controller.abort();
              return [late(), 2];
            },
          },
        }),
      ).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    }),
  ).toEqual([]);
});

it('quiets the entries of a list that resolves or returns after the deadline', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const timed = () => ({ schema, document: parse('{ numbers }'), [operationDeadline]: 10 });
    const timeout = {
      data: { numbers: null },
      errors: [{ path: ['numbers'], extensions: { code: 'OPERATION_TIMEOUT' } }],
    };
    expect(
      await unhandledRejections(async () => {
        const resumed = deferred<void>();
        const result = execute({
          ...timed(),
          resolvers: {
            'Query.numbers': async () => {
              await resumed.promise;
              return [late(), 2];
            },
          },
        });
        clock.mockReturnValue(10);
        resumed.resolve();
        expect(await result).toMatchObject(timeout);
      }),
    ).toEqual([]);

    clock.mockReturnValue(0);
    expect(
      await unhandledRejections(async () => {
        expect(
          await execute({
            ...timed(),
            resolvers: {
              'Query.numbers': () => {
                clock.mockReturnValue(10);
                return [late(), 2];
              },
            },
          }),
        ).toMatchObject({
          data: { numbers: [null, 2] },
          errors: [{ path: ['numbers', 0], extensions: { code: 'OPERATION_TIMEOUT' } }],
        });
      }),
    ).toEqual([]);

    clock.mockReturnValue(0);
    expect(
      await unhandledRejections(async () => {
        expect(
          await execute({
            ...timed(),
            batchResolvers: {
              'Query.numbers': () => {
                clock.mockReturnValue(10);
                return [[late(), 2]];
              },
            },
          }),
        ).toMatchObject(timeout);
      }),
    ).toEqual([]);

    clock.mockReturnValue(0);
    expect(
      await unhandledRejections(async () => {
        const numbers = Object.defineProperty([0, late()], 0, {
          get() {
            clock.mockReturnValue(10);
            return 1;
          },
        });
        expect(await execute({ ...timed(), root: { numbers } })).toMatchObject({
          data: { numbers: [1, null] },
          errors: [{ path: ['numbers', 1], extensions: { code: 'OPERATION_TIMEOUT' } }],
        });
      }),
    ).toEqual([]);

    clock.mockReturnValue(0);
    expect(
      await unhandledRejections(async () => {
        expect(
          await execute({
            ...timed(),
            document: parse('{ ticks }'),
            root: { ticks: [1, late()] },
            scalars: new Map([
              [
                'Tick',
                {
                  coerceResult(value: unknown) {
                    clock.mockReturnValue(10);
                    return value;
                  },
                },
              ],
            ]),
          }),
        ).toMatchObject({
          data: { ticks: [1, null] },
          errors: [{ path: ['ticks', 1], extensions: { code: 'OPERATION_TIMEOUT' } }],
        });
      }),
    ).toEqual([]);

    clock.mockReturnValue(0);
    expect(
      await unhandledRejections(async () => {
        const pull = deferred<IteratorResult<unknown>>();
        const result = executeIncrementally({
          ...timed(),
          root: { numbers: source(pull.promise) },
        });
        clock.mockReturnValue(10);
        pull.resolve({ done: false, value: late() });
        expect(await result).toMatchObject(timeout);
      }),
    ).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});

it('quiets a list that resolves under a parent nulled by a required sibling', async () => {
  expect(
    await unhandledRejections(async () => {
      const must = deferred<number>();
      const values = deferred<unknown[]>();
      const slow = deferred<string>();
      const result = execute({
        schema,
        document: parse('{ box { must values } slow }'),
        root: { box: {} },
        resolvers: {
          'Box.must': () => must.promise,
          'Box.values': () => values.promise,
          'Query.slow': () => slow.promise,
        },
      });
      must.reject(new Error('required'));
      values.resolve([late(), 2]);
      await macrotasks();
      slow.resolve('done');
      expect(await result).toEqual({
        data: { box: null, slow: 'done' },
        errors: [
          { message: 'required', path: ['box', 'must'], extensions: { coordinate: 'Box.must' } },
        ],
      });
    }),
  ).toEqual([]);
});

it('quiets a list that resolves for a cancelled position of a pending column', async () => {
  expect(
    await unhandledRejections(async () => {
      const values = Array.from({ length: 80 }, () => deferred<unknown[]>());
      const result = execute({
        schema,
        document: parse('{ boxes { values must } }'),
        root: { boxes: values.map((_, index) => ({ index, must: index === 79 ? null : 1 })) },
        resolvers: { 'Box.values': parent => values[(parent as { index: number }).index].promise },
      });
      values[79].resolve([late(), 2]);
      await macrotasks();
      for (const value of values) value.resolve([1]);
      const { data, errors } = (await result) as { data: { boxes: unknown[] }; errors: unknown[] };
      expect(data.boxes[78]).toEqual({ values: [1], must: 1 });
      expect(data.boxes[79]).toBe(null);
      expect(errors).toMatchObject([{ path: ['boxes', 79, 'must'] }]);
    }),
  ).toEqual([]);
});

it('quiets the unvisited entries of an array whose list is nulled by an earlier entry', async () => {
  expect(
    await unhandledRejections(async () => {
      expect(
        execute({
          schema,
          document: parse('{ strict strictBoxes { id } nested }'),
          root: {
            strict: [1, null, late()],
            strictBoxes: [null, late()],
            nested: [[null], late()],
          },
        }),
      ).toMatchObject({
        data: { strict: null, strictBoxes: null, nested: null },
        errors: [{ path: ['strict', 1] }, { path: ['strictBoxes', 0] }, { path: ['nested', 0, 0] }],
      });
    }),
  ).toEqual([]);
});

it('quiets batch results for dead positions and reports live rejections', async () => {
  expect(
    await unhandledRejections(async () => {
      const labels = deferred<unknown[]>();
      const result = execute({
        schema,
        document: parse('{ boxes { label must } }'),
        root: { boxes: [{ must: null }, { must: 1 }] },
        batchResolvers: { 'Box.label': () => labels.promise },
      });
      labels.resolve([late(), Promise.reject(new Error('live'))]);
      expect(await result).toEqual({
        data: { boxes: [null, { label: null, must: 1 }] },
        errors: [
          {
            message: 'Cannot return null for non-nullable field Box.must.',
            path: ['boxes', 0, 'must'],
            extensions: { coordinate: 'Box.must' },
          },
          { message: 'live', path: ['boxes', 1, 'label'], extensions: { coordinate: 'Box.label' } },
        ],
      });
    }),
  ).toEqual([]);

  expect(
    await unhandledRejections(async () => {
      expect(
        await execute({
          schema,
          document: parse('{ boxes { values } }'),
          root: { boxes: [{}] },
          batchResolvers: { 'Box.values': async () => [[late()], [late()]] },
        }),
      ).toMatchObject({
        data: { boxes: [{ values: null }] },
        errors: [
          {
            message: 'A batch resolver must return one result per parent.',
            path: ['boxes', 0, 'values'],
          },
        ],
      });
    }),
  ).toEqual([]);

  expect(
    await unhandledRejections(async () => {
      const controller = new AbortController();
      const values = deferred<unknown[]>();
      const result = execute({
        schema,
        document: parse('{ boxes { values } }'),
        root: { boxes: [{}, {}] },
        signal: controller.signal,
        batchResolvers: { 'Box.values': () => values.promise },
      });
      controller.abort();
      expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
      values.resolve([[late()], late()]);
    }),
  ).toEqual([]);
});

it('quiets loader results for dead positions and reports live rejections', async () => {
  expect(
    await unhandledRejections(async () => {
      const must = deferred<number>();
      const loaded = deferred<unknown[]>();
      const load = vi.fn(() => loaded.promise);
      const result = execute({
        schema,
        document: parse('{ boxes { label must } }'),
        root: { boxes: [{ id: 1 }, { id: 2 }] },
        resolvers: {
          'Box.label': parent => lazy(load, (parent as { id: number }).id),
          'Box.must': parent => ((parent as { id: number }).id === 1 ? must.promise : 1),
        },
      });
      expect(load).toHaveBeenCalledTimes(1);
      must.reject(new Error('required'));
      loaded.resolve([late(), Promise.reject(new Error('live'))]);
      expect(await result).toEqual({
        data: { boxes: [null, { label: null, must: 1 }] },
        errors: [
          {
            message: 'required',
            path: ['boxes', 0, 'must'],
            extensions: { coordinate: 'Box.must' },
          },
          { message: 'live', path: ['boxes', 1, 'label'], extensions: { coordinate: 'Box.label' } },
        ],
      });
    }),
  ).toEqual([]);

  expect(
    await unhandledRejections(async () => {
      expect(
        await execute({
          schema,
          document: parse('{ boxes { values } }'),
          root: { boxes: [{}] },
          resolvers: { 'Box.values': () => lazy(async () => [[late()], late()], 1) },
        }),
      ).toMatchObject({
        data: { boxes: [{ values: null }] },
        errors: [
          { message: 'A loader must return one result per key.', path: ['boxes', 0, 'values'] },
        ],
      });
    }),
  ).toEqual([]);

  expect(
    await unhandledRejections(async () => {
      const controller = new AbortController();
      const loaded = deferred<unknown[]>();
      const result = execute({
        schema,
        document: parse('{ boxes { values } }'),
        root: { boxes: [{}] },
        signal: controller.signal,
        resolvers: { 'Box.values': () => lazy(() => loaded.promise, 1) },
      });
      controller.abort();
      expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
      loaded.resolve([[late(), 2]]);
    }),
  ).toEqual([]);
});

it('quiets unread streamed array entries and reports a rejection once its entry is read', async () => {
  expect(
    await unhandledRejections(async () => {
      const entries = [deferred<number>(), deferred<number>(), deferred<number>()];
      const output = stream(
        await executeIncrementally({
          schema,
          document: parse('{ numbers @stream }'),
          root: { numbers: entries.map(entry => entry.promise) },
        }),
      );
      expect((await output.next()).value).toEqual({
        data: { numbers: [] },
        pending: [{ id: '0', path: ['numbers'] }],
        hasNext: true,
      });
      entries[1].reject(new Error('second'));
      await macrotasks();
      entries[0].resolve(1);
      expect((await output.next()).value).toEqual({
        incremental: [{ id: '0', subPath: [0], items: [1] }],
        hasNext: true,
      });
      expect((await output.next()).value).toEqual({
        incremental: [
          {
            id: '0',
            subPath: [1],
            items: [null],
            errors: [
              {
                message: 'second',
                path: ['numbers', 1],
                extensions: { coordinate: 'Query.numbers' },
              },
            ],
          },
        ],
        hasNext: true,
      });
      entries[2].resolve(3);
      expect((await output.next()).value).toEqual({
        incremental: [{ id: '0', subPath: [2], items: [3] }],
        completed: [{ id: '0' }],
        hasNext: false,
      });
    }),
  ).toEqual([]);
});

it('quiets unread streamed array entries that reject after the stream is closed', async () => {
  expect(
    await unhandledRejections(async () => {
      const entries = [deferred<number>(), deferred<number>()];
      const output = stream(
        await executeIncrementally({
          schema,
          document: parse('{ numbers @stream }'),
          root: { numbers: entries.map(entry => entry.promise) },
        }),
      );
      expect((await output.next()).value).toMatchObject({ data: { numbers: [] }, hasNext: true });
      expect(await output.return!()).toEqual({ done: true, value: undefined });
      for (const entry of entries) entry.reject(new Error('unread'));
    }),
  ).toEqual([]);
});

it('quiets a source item that arrives after its list was nulled or its stream was closed', async () => {
  expect(
    await unhandledRejections(async () => {
      const must = deferred<number>();
      const pull = deferred<IteratorResult<unknown>>();
      const result = executeIncrementally({
        schema,
        document: parse('{ box { values must } }'),
        root: { box: { values: source(pull.promise) } },
        resolvers: { 'Box.must': () => must.promise },
      });
      must.reject(new Error('required'));
      expect(await result).toMatchObject({
        data: { box: null },
        errors: [{ message: 'required', path: ['box', 'must'] }],
      });
      pull.resolve({ done: false, value: late() });
    }),
  ).toEqual([]);

  expect(
    await unhandledRejections(async () => {
      const pull = deferred<IteratorResult<unknown>>();
      const output = stream(
        await executeIncrementally({
          schema,
          document: parse('{ numbers @stream }'),
          root: { numbers: source(pull.promise) },
        }),
      );
      expect((await output.next()).value).toMatchObject({ data: { numbers: [] }, hasNext: true });
      const payload = output.next();
      await macrotasks();
      expect(await output.return!()).toEqual({ done: true, value: undefined });
      expect(await payload).toEqual({ done: true, value: undefined });
      pull.resolve({ done: false, value: late() });
    }),
  ).toEqual([]);
});

it('observes a generator item pulled at expiry and closes without advancing', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const close = vi.fn();
  const extra = vi.fn();
  function* numbers() {
    try {
      for (let i = 0; i < iterableDeadlineStride - 1; i++) yield i;
      clock.mockReturnValue(10);
      yield late();
      extra();
    } finally {
      close();
    }
  }
  try {
    expect(
      await unhandledRejections(async () => {
        expect(
          await execute({
            schema,
            document: parse('{ numbers }'),
            root: { numbers: numbers() },
            ...{ [operationDeadline]: 10 },
          }),
        ).toMatchObject({
          data: { numbers: null },
          errors: [{ path: ['numbers'], extensions: { code: 'OPERATION_TIMEOUT' } }],
        });
      }),
    ).toEqual([]);
    expect(extra).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it('skips unread accessors and thenables while observing later stored rejections', async () => {
  const get = vi.fn(() => {
    throw new Error('unexpected read');
  });
  const then = vi.fn();
  expect(
    await unhandledRejections(async () => {
      const strict = Object.defineProperty([null, 0, { then }, late()], 1, { get });
      expect(
        await execute({ schema, document: parse('{ strict }'), root: { strict } }),
      ).toMatchObject({ data: { strict: null }, errors: [{ path: ['strict', 0] }] });
      const numbers = Object.defineProperty([0, { then }, late()], 0, { get });
      const output = stream(
        await executeIncrementally({
          schema,
          document: parse('{ numbers @stream }'),
          root: { numbers },
        }),
      );
      await output.next();
      await output.return!();
    }),
  ).toEqual([]);
  expect(get).not.toHaveBeenCalled();
  expect(then).not.toHaveBeenCalled();
});

it('reads a throwing list accessor once and observes the later rejection', async () => {
  const get = vi.fn(() => {
    throw new Error('failed read');
  });
  expect(
    await unhandledRejections(async () => {
      const numbers = Object.defineProperty([0, late()], 0, { get });
      expect(
        await execute({ schema, document: parse('{ numbers }'), root: { numbers } }),
      ).toMatchObject({
        data: { numbers: null },
        errors: [{ message: 'failed read', path: ['numbers'] }],
      });
    }),
  ).toEqual([]);
  expect(get).toHaveBeenCalledTimes(1);
});

it('observes a late stream pull once when the deadline wins', async () => {
  const deadline = new ExecutionDeadline(undefined, performance.now() + 60000);
  const pull = deferred<IteratorResult<unknown>>();
  const next = vi.fn(() => pull.promise);
  const close = vi.fn(async () => ({ done: true, value: undefined }));
  const get = vi.fn(late);
  try {
    expect(
      await unhandledRejections(async () => {
        const numbers = { [Symbol.asyncIterator]: () => ({ next, return: close }) };
        const output = stream(
          await executeIncrementally({
            schema,
            document: parse('{ numbers @stream }'),
            root: { numbers },
            ...{ [operationDeadline]: deadline },
          }),
        );
        await output.next();
        const patch = output.next();
        await macrotasks();
        deadline.expire();
        expect((await patch).value).toMatchObject({
          hasNext: false,
          completed: [{ errors: [{ path: ['numbers', 0] }] }],
        });
        await output.return!();
        pull.resolve({
          done: false,
          get value() {
            return get();
          },
        });
      }),
    ).toEqual([]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    deadline.stop();
  }
});

it('observes list rejections when an async resolver crosses the deadline before returning its promise', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    expect(
      await unhandledRejections(async () => {
        const resumed = deferred<void>();
        const result = execute({
          schema,
          document: parse('{ numbers }'),
          ...{ [operationDeadline]: 10 },
          resolvers: {
            'Query.numbers': async () => {
              clock.mockReturnValue(10);
              await resumed.promise;
              return [late()];
            },
          },
        });
        expect(await result).toMatchObject({
          data: { numbers: null },
          errors: [{ path: ['numbers'], extensions: { code: 'OPERATION_TIMEOUT' } }],
        });
        resumed.resolve();
      }),
    ).toEqual([]);
  } finally {
    clock.mockRestore();
  }
});

it('observes stored promises even when a custom array iterator yields in reverse order', async () => {
  const extra = vi.fn();
  const close = vi.fn();
  expect(
    await unhandledRejections(async () => {
      const entries = [late(), null];
      const strict = Object.assign(entries, {
        *[Symbol.iterator]() {
          try {
            yield entries[1];
            extra();
            yield entries[0];
          } finally {
            close();
          }
        },
      });
      expect(
        await execute({ schema, document: parse('{ strict }'), root: { strict } }),
      ).toMatchObject({ data: { strict: null }, errors: [{ path: ['strict', 0] }] });
    }),
  ).toEqual([]);
  expect(extra).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it('observes a custom stream array without pulling its iterator', async () => {
  const next = vi.fn(() => ({ done: true, value: undefined }));
  const close = vi.fn(() => ({ done: true, value: undefined }));
  expect(
    await unhandledRejections(async () => {
      const numbers = Object.assign([late()], {
        [Symbol.iterator]: () => ({ next, return: close }),
      });
      const output = stream(
        await executeIncrementally({
          schema,
          document: parse('{ numbers @stream }'),
          root: { numbers },
        }),
      );
      await output.next();
      await output.return!();
    }),
  ).toEqual([]);
  expect(next).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it('never invokes accessors or custom thenables on loader rows arriving after abort', async () => {
  const get = vi.fn(() => 'unexpected');
  const then = vi.fn();
  const select = vi.fn();
  expect(
    await unhandledRejections(async () => {
      const controller = new AbortController();
      const loaded = deferred<unknown[]>();
      const load = () => loaded.promise;
      const result = execute({
        schema,
        document: parse('{ boxes { label } }'),
        root: { boxes: [0, 1, 2] },
        signal: controller.signal,
        resolvers: { 'Box.label': parent => lazy(load, parent, select) },
      });
      controller.abort();
      expect(await result).toMatchObject({
        data: null,
        errors: [{ message: 'Execution was aborted.' }],
      });
      loaded.resolve(Object.defineProperty([0, { then }, Promise.resolve([late()])], 0, { get }));
    }),
  ).toEqual([]);
  expect(get).not.toHaveBeenCalled();
  expect(then).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});

it('reads a shared loader row once for its surviving subscriber and skips a dead key', async () => {
  const loaded = deferred<unknown[]>();
  const load = () => loaded.promise;
  const dead = vi.fn(() => 'dead');
  const shared = vi.fn(() => 'shared');
  const select = vi.fn((value: unknown) => value);
  const result = execute({
    schema,
    document: parse('{ boxes { label must } }'),
    root: { boxes: [0, 1, 2] },
    resolvers: {
      'Box.label': parent => lazy(load, parent === 0 ? 0 : 1, select),
      'Box.must': parent => (parent === 2 ? 1 : Promise.reject(new Error('required'))),
    },
  });
  loaded.resolve(Object.defineProperties([0, 0], { 0: { get: dead }, 1: { get: shared } }));
  expect(await result).toMatchObject({
    data: { boxes: [null, null, { label: 'shared', must: 1 }] },
    errors: [{ path: ['boxes', 0, 'must'] }, { path: ['boxes', 1, 'must'] }],
  });
  expect(dead).not.toHaveBeenCalled();
  expect(shared).toHaveBeenCalledTimes(1);
  expect(select).toHaveBeenCalledTimes(1);
});

it('observes a prefetched plain resolver rejection after a synchronous abort', async () => {
  const schema = buildTestSchema('type Query { box: Box } type Box { label: String }');
  const document = parse('{ box { label } }');
  expect(
    await unhandledRejections(async () => {
      for (let i = 0; i < 3; i++) {
        const controller = new AbortController();
        const abort = () => {
          controller.abort();
          return Promise.reject(new Error('discarded'));
        };
        const result = await execute({
          schema,
          document,
          signal: controller.signal,
          plainResolvers: {
            'Query.box': async () => ({}),
            'Box.label': abort,
          },
        });
        expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
      }
    }),
  ).toEqual([]);
});

it('observes a synchronous abort before advancing a mutation or adopting a thenable', async () => {
  const schema = buildTestSchema(
    'type Query { first: Int } type Mutation { first: Int second: Int }',
  );
  for (const query of ['mutation { first second }', '{ first }']) {
    for (const thenable of [false, true]) {
      const controller = new AbortController();
      const unused = vi.fn();
      const stop = () => {
        controller.abort();
        return thenable ? { then: unused } : 1;
      };
      const result = await execute({
        schema,
        document: parse(query),
        signal: controller.signal,
        plainResolvers: { 'Query.first': stop, 'Mutation.first': stop, 'Mutation.second': unused },
      });
      expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
      expect(unused).not.toHaveBeenCalled();
    }
  }
});

it('honors a caller abort during plain root serialization', async () => {
  const schema = buildTestSchema('scalar Token type Query { token: Token }');
  const controller = new AbortController();
  const result = await execute({
    schema,
    document: parse('{ token }'),
    signal: controller.signal,
    plainResolvers: { 'Query.token': () => 'ok' },
    scalars: new Map([
      [
        'Token',
        {
          coerceResult() {
            controller.abort();
            return 'late';
          },
        },
      ],
    ]),
  });
  expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
});
