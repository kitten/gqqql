// @ref LLP 0009#executor
// @ref LLP 0023#batch-signal-lifetime
import { setImmediate as turn } from 'node:timers/promises';
import { parse } from '@gqqql/query-parser';
import { expect, it } from 'vitest';
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { execute } from '../index';

const schema = buildTestSchema(`
  type Query { parents: [Parent] }
  type Parent { trigger: String! rows: [Row!]! }
  type Row { id: Int! val: String! tags: [String] }
`);

const document = parse('{ parents { trigger rows { id val } } }');

interface ParentSource {
  readonly id: number;
  readonly rows: readonly { readonly id: number }[];
}

async function trackUnhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', listener);
  try {
    await run();
    await turn();
  } finally {
    process.off('unhandledRejection', listener);
  }
  return unhandled;
}

it('keeps shared batch signal un-aborted when dead rows resolve or reject before the last live row', async () => {
  const unhandled = await trackUnhandledRejections(async () => {
    const p1 = deferredPromise<string | null>();
    const p2 = deferredPromise<string | null>();
    const r1 = deferredPromise<string>();
    const r2 = deferredPromise<string>();
    const r3 = deferredPromise<string>();
    let sharedSignal!: AbortSignal;
    let rowSignals!: AbortSignal[];
    let abortCount = 0;

    const result = execute({
      schema,
      document,
      root: {
        parents: [
          { id: 1, rows: [{ id: 1 }, { id: 2 }] },
          { id: 2, rows: [{ id: 3 }] },
        ] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': parent => ((parent as ParentSource).id === 1 ? p1.promise : p2.promise),
      },
      batchResolvers: {
        'Row.val': (field, parents) => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          rowSignals = parents.map((_, index) => field.signalAt(index));
          return [r1.promise, r2.promise, r3.promise];
        },
      },
    });

    await turn();
    p1.resolve(null);
    await turn();
    expect(sharedSignal.aborted).toBe(false);
    expect(rowSignals.map(signal => signal.aborted)).toEqual([true, true, false]);

    r1.resolve('dead-ok');
    r2.reject(new Error('dead-reject'));
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    r3.resolve('live-ok');
    p2.resolve('ok-2');
    expect(await result).toMatchObject({
      data: { parents: [null, { trigger: 'ok-2', rows: [{ id: 3, val: 'live-ok' }] }] },
      errors: [{ path: ['parents', 0, 'trigger'] }],
    });
    expect(sharedSignal.aborted).toBe(false);
    expect(abortCount).toBe(0);
    expect(rowSignals[2].aborted).toBe(false);
  });

  expect(unhandled).toEqual([]);
});

it('aborts shared batch signal when the last live row settles while a dead row is still pending', async () => {
  const unhandled = await trackUnhandledRejections(async () => {
    const p1 = deferredPromise<string | null>();
    const p2 = deferredPromise<string | null>();
    const r1 = deferredPromise<string>();
    const r2 = deferredPromise<string>();
    const r3 = deferredPromise<string>();
    let sharedSignal!: AbortSignal;
    let abortCount = 0;

    const result = execute({
      schema,
      document,
      root: {
        parents: [
          { id: 1, rows: [{ id: 1 }, { id: 2 }] },
          { id: 2, rows: [{ id: 3 }] },
        ] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': parent => ((parent as ParentSource).id === 1 ? p1.promise : p2.promise),
      },
      batchResolvers: {
        'Row.val': field => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          return [r1.promise, r2.promise, r3.promise];
        },
      },
    });

    await turn();
    p1.resolve(null);
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    r1.resolve('dead-1');
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    r3.resolve('live-ok');
    p2.resolve('ok-2');
    expect(await result).toMatchObject({
      data: { parents: [null, { trigger: 'ok-2', rows: [{ id: 3, val: 'live-ok' }] }] },
      errors: [{ path: ['parents', 0, 'trigger'] }],
    });
    expect(sharedSignal.aborted).toBe(true);
    expect(abortCount).toBe(1);

    r2.reject(new Error('late-dead-reject'));
    await turn();
    expect(abortCount).toBe(1);
  });

  expect(unhandled).toEqual([]);
});

it('aborts shared batch signal when all parents cancel while the batch promise is still pending', async () => {
  const unhandled = await trackUnhandledRejections(async () => {
    const p1 = deferredPromise<string | null>();
    const p2 = deferredPromise<string | null>();
    const batchGate = deferredPromise<Promise<string>[]>();
    const r1 = deferredPromise<string>();
    const r2 = deferredPromise<string>();
    const r3 = deferredPromise<string>();
    let sharedSignal!: AbortSignal;
    let rowSignals!: AbortSignal[];
    let abortCount = 0;

    const result = execute({
      schema,
      document,
      root: {
        parents: [
          { id: 1, rows: [{ id: 1 }, { id: 2 }] },
          { id: 2, rows: [{ id: 3 }] },
        ] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': parent => ((parent as ParentSource).id === 1 ? p1.promise : p2.promise),
      },
      batchResolvers: {
        'Row.val': (field, parents) => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          rowSignals = parents.map((_, index) => field.signalAt(index));
          return batchGate.promise;
        },
      },
    });

    await turn();
    p1.resolve(null);
    await turn();
    expect(sharedSignal.aborted).toBe(false);
    expect(rowSignals.map(signal => signal.aborted)).toEqual([true, true, false]);

    p2.resolve(null);
    await turn();
    expect(sharedSignal.aborted).toBe(true);
    expect(abortCount).toBe(1);
    expect(rowSignals.map(signal => signal.aborted)).toEqual([true, true, true]);

    expect(await result).toMatchObject({
      data: { parents: [null, null] },
      errors: [{ path: ['parents', 0, 'trigger'] }, { path: ['parents', 1, 'trigger'] }],
    });

    batchGate.resolve([r1.promise, r2.promise, r3.promise]);
    r1.reject(new Error('late-1'));
    r2.resolve('late-2');
    r3.reject(new Error('late-3'));
    await turn();
    expect(abortCount).toBe(1);
  });

  expect(unhandled).toEqual([]);
});

it('tracks dead pending rows across indexed large batches without spurious aborts', async () => {
  const unhandled = await trackUnhandledRejections(async () => {
    const deadCount = 35;
    const p1 = deferredPromise<string | null>();
    const p2 = deferredPromise<string | null>();
    const deadRows = Array.from({ length: deadCount }, () => deferredPromise<string>());
    const liveRow = deferredPromise<string>();
    let sharedSignal!: AbortSignal;
    let abortCount = 0;

    const result = execute({
      schema,
      document,
      root: {
        parents: [
          {
            id: 1,
            rows: Array.from({ length: deadCount }, (_, index) => ({ id: index + 1 })),
          },
          { id: 2, rows: [{ id: deadCount + 1 }] },
        ] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': parent => ((parent as ParentSource).id === 1 ? p1.promise : p2.promise),
      },
      batchResolvers: {
        'Row.val': field => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          return [...deadRows.map(row => row.promise), liveRow.promise];
        },
      },
    });

    await turn();
    p1.resolve(null);
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    for (let i = deadRows.length - 1; i >= 0; i--) {
      if (i % 2 === 0) deadRows[i].resolve('dead-' + i);
      else deadRows[i].reject(new Error('dead-' + i));
    }
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    liveRow.resolve('live-ok');
    p2.resolve('ok-2');
    expect(await result).toMatchObject({
      data: {
        parents: [null, { trigger: 'ok-2', rows: [{ id: deadCount + 1, val: 'live-ok' }] }],
      },
      errors: [{ path: ['parents', 0, 'trigger'] }],
    });
    expect(sharedSignal.aborted).toBe(false);
    expect(abortCount).toBe(0);
  });

  expect(unhandled).toEqual([]);
});

it('quiets nested rejected promises returned by an abandoned pending batch row', async () => {
  const unhandled = await trackUnhandledRejections(async () => {
    const p1 = deferredPromise<string | null>();
    const p2 = deferredPromise<string | null>();
    const r1 = deferredPromise<Promise<string>[]>();
    const r2 = deferredPromise<string[]>();
    let sharedSignal!: AbortSignal;
    let abortCount = 0;

    const result = execute({
      schema,
      document: parse('{ parents { trigger rows { id tags } } }'),
      root: {
        parents: [
          { id: 1, rows: [{ id: 1 }] },
          { id: 2, rows: [{ id: 2 }] },
        ] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': parent => ((parent as ParentSource).id === 1 ? p1.promise : p2.promise),
      },
      batchResolvers: {
        'Row.tags': field => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          return [r1.promise, r2.promise];
        },
      },
    });

    await turn();
    p1.resolve(null);
    await turn();

    r1.resolve([Promise.reject(new Error('nested-dead-reject'))]);
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    r2.resolve(['live-tag']);
    p2.resolve('ok-2');
    expect(await result).toMatchObject({
      data: { parents: [null, { trigger: 'ok-2', rows: [{ id: 2, tags: ['live-tag'] }] }] },
      errors: [{ path: ['parents', 0, 'trigger'] }],
    });
    expect(sharedSignal.aborted).toBe(false);
    expect(abortCount).toBe(0);
  });

  expect(unhandled).toEqual([]);
});

it('preserves live cursor across swapped suffix settlements after a cancelled prefix', async () => {
  const unhandled = await trackUnhandledRejections(async () => {
    const deadCount = 50;
    const liveCount = 15;
    const p1 = deferredPromise<string | null>();
    const p2 = deferredPromise<string | null>();
    const deadRows = Array.from({ length: deadCount }, () => deferredPromise<string>());
    const liveRows = Array.from({ length: liveCount }, () => deferredPromise<string>());
    let sharedSignal!: AbortSignal;
    let abortCount = 0;

    const result = execute({
      schema,
      document,
      root: {
        parents: [
          {
            id: 1,
            rows: Array.from({ length: deadCount }, (_, index) => ({ id: index + 1 })),
          },
          {
            id: 2,
            rows: Array.from({ length: liveCount }, (_, index) => ({ id: deadCount + index + 1 })),
          },
        ] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': parent => ((parent as ParentSource).id === 1 ? p1.promise : p2.promise),
      },
      batchResolvers: {
        'Row.val': field => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          return [...deadRows.map(row => row.promise), ...liveRows.map(row => row.promise)];
        },
      },
    });

    await turn();
    p1.resolve(null);
    await turn();
    expect(sharedSignal.aborted).toBe(false);

    liveRows[0].resolve('live-0');
    for (let i = liveCount - 1; i >= 1; i--) {
      liveRows[i].resolve('live-' + i);
      await turn();
      expect(sharedSignal.aborted).toBe(i === 1 ? true : false);
    }

    for (let i = 0; i < deadCount; i++) deadRows[i].reject(new Error('dead-' + i));
    p2.resolve('ok-2');

    expect(await result).toMatchObject({
      data: {
        parents: [
          null,
          {
            trigger: 'ok-2',
            rows: Array.from({ length: liveCount }, (_, index) => ({
              id: deadCount + index + 1,
              val: 'live-' + index,
            })),
          },
        ],
      },
      errors: [{ path: ['parents', 0, 'trigger'] }],
    });
    expect(abortCount).toBe(1);
  });

  expect(unhandled).toEqual([]);
});

it('does not leave a phantom shared batch member when row subscription throws synchronously', async () => {
  const nullableSchema = buildTestSchema(`
    type Query { parents: [Parent] }
    type Parent { trigger: String! rows: [Row!]! }
    type Row { id: Int! val: String }
  `);
  const unhandled = await trackUnhandledRejections(async () => {
    const secondRow = deferredPromise<string>();
    let sharedSignal!: AbortSignal;
    let abortCount = 0;

    const badPromise = Promise.resolve('first');
    Object.defineProperty(badPromise, 'constructor', {
      get() {
        throw new Error('batch-row-ctor-boom');
      },
    });

    const result = execute({
      schema: nullableSchema,
      document,
      root: {
        parents: [{ id: 1, rows: [{ id: 1 }, { id: 2 }] }] satisfies ParentSource[],
      },
      plainResolvers: {
        'Parent.trigger': () => 'ok',
      },
      batchResolvers: {
        'Row.val': field => {
          sharedSignal = field.signal;
          sharedSignal.addEventListener('abort', () => abortCount++);
          return [badPromise, secondRow.promise];
        },
      },
    });

    await turn();
    expect(sharedSignal.aborted).toBe(false);
    secondRow.resolve('second-ok');
    expect(await result).toMatchObject({
      data: {
        parents: [
          {
            trigger: 'ok',
            rows: [
              { id: 1, val: null },
              { id: 2, val: 'second-ok' },
            ],
          },
        ],
      },
      errors: [{ message: 'batch-row-ctor-boom', path: ['parents', 0, 'rows', 0, 'val'] }],
    });
    expect(sharedSignal.aborted).toBe(false);
    expect(abortCount).toBe(0);
  });

  expect(unhandled).toEqual([]);
});
