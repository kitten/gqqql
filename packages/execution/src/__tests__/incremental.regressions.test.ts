import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives, withoutIncrementalDirectives } from '@gqqql/schema/internal';
import { validate } from '@gqqql/validation';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { execute, executeIncrementally, type IncrementalExecutionResult } from '../index';
import { operationDeadline, subscribeWithEventSchema } from '../internal';
import type { IncrementalPayload } from '../response';

const eventSchema = withIncrementalDirectives(
  buildTestSchema(`
    type Query { numbers: [Int], strict: [Int!], items: [Item] }
    type Subscription { event: Item }
    type Item { id: Int, more: [Int!]! }
  `),
);
const standardSchema = withoutIncrementalDirectives(eventSchema);

async function collectPayloads(result: IncrementalExecutionResult): Promise<IncrementalPayload[]> {
  if (!('next' in result)) throw new Error('Expected incremental payloads');
  const frames: IncrementalPayload[] = [];
  for await (const frame of result) frames.push(frame);
  return frames;
}

it.each([
  ['subscription { event { more } }', undefined],
  ['subscription { event { more @stream(if: false) } }', undefined],
  ['subscription ($on: Boolean! = false) { event { more @stream(if: $on) } }', undefined],
  ['subscription ($on: Boolean! = false) { event { more @stream(if: $on) } }', { on: false }],
  ['subscription ($on: Boolean! = false) { event { more @stream(if: $on) } }', { on: true }],
  ['subscription { event { more @stream(if: true) } }', undefined],
])(
  'completes subscription event lists under stripped request schema for %s (%j)',
  async (source, variables) => {
    const document = parse(source);
    if (!source.includes('if: true')) {
      expect(validate(eventSchema, document)).toEqual([]);
    }
    const stream = await subscribeWithEventSchema(
      {
        schema: standardSchema,
        document,
        variables,
        validate: !source.includes('if: true'),
        subscribeResolvers: {
          'Subscription.event': async function* () {
            yield { event: { more: [1, 2] } };
          },
        },
      },
      eventSchema,
    );
    if (!('next' in stream)) throw new Error('Expected subscription stream');
    try {
      expect(await stream.next()).toEqual({
        done: false,
        value: { data: { event: { more: [1, 2] } } },
      });
      expect(await stream.next()).toEqual({ done: true, value: undefined });
    } finally {
      await stream.return?.();
    }
  },
);

it('coerces @stream arguments against the active event schema on subscription lists', async () => {
  const nullVarDoc = parse('subscription ($on: Boolean) { event { more @stream(if: $on) } }');
  expect(validate(eventSchema, nullVarDoc)).toEqual([]);
  const nullStream = await subscribeWithEventSchema(
    {
      schema: standardSchema,
      document: nullVarDoc,
      variables: { on: null },
      subscribeResolvers: {
        'Subscription.event': async function* () {
          yield { event: { more: [1, 2] } };
        },
      },
    },
    eventSchema,
  );
  if (!('next' in nullStream)) throw new Error('Expected subscription stream');
  try {
    expect(await nullStream.next()).toMatchObject({
      done: false,
      value: {
        data: { event: null },
        errors: [
          {
            message: 'Expected a non-null input value.',
            path: ['event', 'more'],
            extensions: { coordinate: 'Item.more' },
          },
        ],
      },
    });
  } finally {
    await nullStream.return?.();
  }

  const negDoc = parse(
    'subscription ($on: Boolean!) { event { more @stream(if: $on, initialCount: -1) } }',
  );
  expect(validate(eventSchema, negDoc)).toEqual([]);
  for (const on of [false, true]) {
    const negStream = await subscribeWithEventSchema(
      {
        schema: standardSchema,
        document: negDoc,
        variables: { on },
        subscribeResolvers: {
          'Subscription.event': async function* () {
            yield { event: { more: [1, 2] } };
          },
        },
      },
      eventSchema,
    );
    if (!('next' in negStream)) throw new Error('Expected subscription stream');
    try {
      const first = (await negStream.next()).value;
      if (on) {
        expect(first).toMatchObject({
          data: { event: null },
          errors: [
            {
              message: 'The @stream initialCount must be non-negative.',
              path: ['event', 'more'],
              extensions: { coordinate: 'Item.more' },
            },
          ],
        });
      } else {
        expect(first).toEqual({ data: { event: { more: [1, 2] } } });
      }
    } finally {
      await negStream.return?.();
    }
  }
});

it.each(['sync', 'async'] as const)(
  'reports throwing %s iterator value getters as stream field errors and closes once',
  async kind => {
    for (const initialCount of [0, 1]) {
      const closed = vi.fn(() =>
        kind === 'async'
          ? Promise.resolve({ done: true as const, value: undefined })
          : { done: true as const, value: undefined },
      );
      const cause = new Error('value-getter-' + kind);
      let reads = 0;
      const iterator = {
        next() {
          const index = reads++;
          const step =
            index < initialCount
              ? { done: false as const, value: index + 1 }
              : {
                  done: false as const,
                  get value(): never {
                    throw cause;
                  },
                };
          return kind === 'async' ? Promise.resolve(step) : step;
        },
        return: closed,
      };
      const numbers = {
        [kind === 'async' ? Symbol.asyncIterator : Symbol.iterator]: () => iterator,
      };
      const out = await executeIncrementally({
        schema: eventSchema,
        document: parse(`{ numbers @stream(initialCount: ${initialCount}) }`),
        root: { numbers },
      });
      const frames = await collectPayloads(out);
      expect(frames).toEqual([
        {
          data: { numbers: initialCount === 0 ? [] : [1] },
          pending: [{ id: '0', path: ['numbers'] }],
          hasNext: true,
        },
        {
          completed: [
            {
              id: '0',
              errors: [
                {
                  message: 'value-getter-' + kind,
                  path: ['numbers'],
                  extensions: { coordinate: 'Query.numbers' },
                },
              ],
            },
          ],
          hasNext: false,
        },
      ]);
      expect(closed).toHaveBeenCalledOnce();
    }
  },
);

it('preserves valid prefix items when a subsequent throwing value getter fails a sync stream', async () => {
  const closed = vi.fn(() => ({ done: true as const, value: undefined }));
  const cause = new Error('second-value-getter');
  let reads = 0;
  const numbers = {
    [Symbol.iterator]() {
      return {
        next() {
          const index = reads++;
          if (index === 0) return { done: false, value: 10 };
          return {
            done: false,
            get value(): never {
              throw cause;
            },
          };
        },
        return: closed,
      };
    },
  };
  const frames = await collectPayloads(
    await executeIncrementally({
      schema: eventSchema,
      document: parse('{ numbers @stream(initialCount: 0) }'),
      root: { numbers },
    }),
  );
  expect(frames).toEqual([
    { data: { numbers: [] }, pending: [{ id: '0', path: ['numbers'] }], hasNext: true },
    {
      incremental: [{ id: '0', subPath: [0], items: [10] }],
      completed: [
        {
          id: '0',
          errors: [
            {
              message: 'second-value-getter',
              path: ['numbers'],
              extensions: { coordinate: 'Query.numbers' },
            },
          ],
        },
      ],
      hasNext: false,
    },
  ]);
  expect(closed).toHaveBeenCalledOnce();
});

it('handles throwing value getters on initialCount: 1 when item 0 throws', async () => {
  for (const kind of ['sync', 'async'] as const) {
    const closed = vi.fn(() =>
      kind === 'async'
        ? Promise.resolve({ done: true as const, value: undefined })
        : { done: true as const, value: undefined },
    );
    const cause = new Error('initial-value-' + kind);
    const numbers = {
      [kind === 'async' ? Symbol.asyncIterator : Symbol.iterator]() {
        return {
          next() {
            const step = {
              done: false as const,
              get value(): never {
                throw cause;
              },
            };
            return kind === 'async' ? Promise.resolve(step) : step;
          },
          return: closed,
        };
      },
    };
    const out = await executeIncrementally({
      schema: eventSchema,
      document: parse('{ numbers @stream(initialCount: 1) }'),
      root: { numbers },
    });
    expect(out).toEqual({
      data: { numbers: null },
      errors: [
        {
          message: 'initial-value-' + kind,
          path: ['numbers'],
          extensions: { coordinate: 'Query.numbers' },
        },
      ],
    });
    expect(closed).toHaveBeenCalledOnce();
  }
});

it('handles throwing element getters in bounded object arrays during subsequent stream batches', async () => {
  const cause = new Error('array-element-getter');
  const items: unknown[] = [{ id: 1 }];
  Object.defineProperty(items, 1, {
    enumerable: true,
    get(): never {
      throw cause;
    },
  });
  const frames = await collectPayloads(
    await executeIncrementally({
      schema: eventSchema,
      document: parse('{ items @stream(initialCount: 0) { id } }'),
      root: { items },
    }),
  );
  expect(frames).toEqual([
    { data: { items: [] }, pending: [{ id: '0', path: ['items'] }], hasNext: true },
    {
      incremental: [{ id: '0', subPath: [0], items: [{ id: 1 }] }],
      completed: [
        {
          id: '0',
          errors: [
            {
              message: 'array-element-getter',
              path: ['items'],
              extensions: { coordinate: 'Query.items' },
            },
          ],
        },
      ],
      hasNext: false,
    },
  ]);
});

it('quiets native promise values inside parked stream reads when idle or closed without invoking getters', async () => {
  const leaked: unknown[] = [];
  const onUnhandled = (reason: unknown) => leaked.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    let getterCalls = 0;
    let index = 0;
    const numbers = {
      [Symbol.iterator]() {
        return {
          next() {
            if (index === 0) {
              index++;
              return { done: false as const, value: 1 };
            }
            if (index === 1) {
              index++;
              return Promise.resolve({
                done: false as const,
                value: Promise.reject(new Error('parked-value-reject')),
              }) as unknown as IteratorResult<number>;
            }
            return { done: true as const, value: undefined };
          },
          return() {
            return { done: true as const, value: undefined };
          },
        };
      },
    };
    const stream = await executeIncrementally({
      schema: eventSchema,
      document: parse('{ numbers @stream(initialCount: 0) }'),
      root: { numbers },
    });
    expect(Symbol.asyncIterator in stream).toBe(true);
    const iter = stream as AsyncIterableIterator<IncrementalPayload>;
    const first = await iter.next();
    expect(first.done).toBe(false);
    const second = await iter.next();
    expect(second.value).toMatchObject({
      incremental: [{ id: '0', subPath: [0], items: [1] }],
      hasNext: true,
    });
    await new Promise(resolve => setImmediate(resolve));
    await iter.return?.();
    await new Promise(resolve => setImmediate(resolve));

    let accessorIndex = 0;
    const accessorNumbers = {
      [Symbol.iterator]() {
        return {
          next() {
            if (accessorIndex === 0) {
              accessorIndex++;
              return { done: false as const, value: 1 };
            }
            if (accessorIndex === 1) {
              accessorIndex++;
              return Promise.resolve({
                done: false as const,
                get value() {
                  getterCalls++;
                  return 2;
                },
              }) as unknown as IteratorResult<number>;
            }
            return { done: true as const, value: undefined };
          },
          return() {
            return { done: true as const, value: undefined };
          },
        };
      },
    };
    const stream2 = (await executeIncrementally({
      schema: eventSchema,
      document: parse('{ numbers @stream(initialCount: 0) }'),
      root: { numbers: accessorNumbers },
    })) as AsyncIterableIterator<IncrementalPayload>;
    await stream2.next();
    await stream2.next();
    await new Promise(resolve => setImmediate(resolve));
    expect(getterCalls).toBe(0);
    await stream2.return?.();
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  expect(leaked).toEqual([]);
});

it('evaluates host done getter once during initialCount collection without leaking rejecting values', async () => {
  const leaked: unknown[] = [];
  const onUnhandled = (reason: unknown) => leaked.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    for (const kind of ['sync', 'async'] as const) {
      let doneReads = 0;
      let yielded = false;
      const numbers = {
        [kind === 'async' ? Symbol.asyncIterator : Symbol.iterator]() {
          return {
            next() {
              if (yielded) {
                const end = { done: true as const, value: undefined };
                return kind === 'async' ? Promise.resolve(end) : end;
              }
              yielded = true;
              const rejected = Promise.reject(new Error('item-reject-' + kind));
              const step = {
                get done() {
                  doneReads++;
                  if (doneReads > 1) throw new Error('done read more than once');
                  return false as const;
                },
                value: rejected,
              };
              return kind === 'async' ? Promise.resolve(step) : step;
            },
            return() {
              const end = { done: true as const, value: undefined };
              return kind === 'async' ? Promise.resolve(end) : end;
            },
          };
        },
      };
      const frames = await collectPayloads(
        await executeIncrementally({
          schema: eventSchema,
          document: parse('{ numbers @stream(initialCount: 1) }'),
          root: { numbers },
        }),
      );
      await new Promise(resolve => setImmediate(resolve));
      expect(doneReads).toBe(1);
      expect(frames[0]).toMatchObject({
        data: { numbers: [null] },
        errors: [{ message: 'item-reject-' + kind, path: ['numbers', 0] }],
      });
    }
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  expect(leaked).toEqual([]);
});

it('uses request scalar hooks for authored @stream arguments on subscriptions', async () => {
  const { resolveFeatures } = await import('@gqqql/ast/internal');
  const { profileSchemaFromSDL } = await import('@gqqql/schema/internal');
  const { parseSchema } = await import('@gqqql/schema-parser');
  const authoredEventSchema = profileSchemaFromSDL(
    parseSchema(`
      scalar Tag
      directive @stream(if: Boolean! = true, initialCount: Int = 0, label: String, extra: Tag) on FIELD
      type Query { ok: Int }
      type Subscription { event: Event }
      type Event { more: [Int] }
    `),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const strippedSchema = withoutIncrementalDirectives(authoredEventSchema);
  const coerceLiteral = vi.fn((node: unknown) => node);
  const scalars = new Map([['Tag', { coerceLiteral }]]);
  const document = parse('subscription { event { more @stream(if: false, extra: "tag") } }');

  const sub = await subscribeWithEventSchema(
    {
      schema: strippedSchema,
      document,
      scalars,
      validate: false,
      subscribeResolvers: {
        'Subscription.event': async function* () {
          yield { event: { more: [1, 2] } };
        },
      },
    },
    authoredEventSchema,
  );
  if (!('next' in sub)) throw new Error('Expected subscription stream');
  expect(coerceLiteral).not.toHaveBeenCalled();
  try {
    expect(await sub.next()).toEqual({
      done: false,
      value: { data: { event: { more: [1, 2] } } },
    });
    expect(coerceLiteral).toHaveBeenCalledTimes(1);
    expect(await sub.next()).toEqual({ done: true, value: undefined });
  } finally {
    await sub.return?.();
  }
});

it('stops authored @stream hooks and skips iterator opening after abort or deadline expiry', async () => {
  const { resolveFeatures } = await import('@gqqql/ast/internal');
  const { profileSchemaFromSDL } = await import('@gqqql/schema/internal');
  const { parseSchema } = await import('@gqqql/schema-parser');
  const streamSchema = profileSchemaFromSDL(
    parseSchema(`
      scalar Tag
      directive @stream(
        if: Boolean! = true
        initialCount: Int = 0
        label: String
        first: Tag
        second: Tag
      ) on FIELD
      type Query { items: [Int] }
    `),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const document = parse('{ items @stream(first: "a", second: "b") }');

  const controller = new AbortController();
  const seenAbort: unknown[] = [];
  const openAbort = vi.fn();
  const closeAbort = vi.fn();
  const abortResult = await executeIncrementally({
    schema: streamSchema,
    document,
    signal: controller.signal,
    validate: false,
    scalars: new Map([
      [
        'Tag',
        {
          coerceLiteral(node: unknown) {
            const value = (node as { readonly value?: unknown }).value;
            seenAbort.push(value);
            controller.abort('stop');
            return value;
          },
        },
      ],
    ]),
    resolvers: {
      'Query.items': () => ({
        [Symbol.iterator]() {
          openAbort();
          return {
            next: () => ({ done: true, value: undefined }),
            return: () => {
              closeAbort();
              return { done: true, value: undefined };
            },
          };
        },
      }),
    },
  });
  expect(abortResult).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
  expect(seenAbort).toEqual(['a']);
  expect(openAbort).not.toHaveBeenCalled();
  expect(closeAbort).not.toHaveBeenCalled();

  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const seenTimeout: unknown[] = [];
    const openTimeout = vi.fn();
    const timeoutResult = await executeIncrementally({
      schema: streamSchema,
      document,
      validate: false,
      scalars: new Map([
        [
          'Tag',
          {
            coerceLiteral(node: unknown) {
              const value = (node as { readonly value?: unknown }).value;
              seenTimeout.push(value);
              clock.mockReturnValue(20);
              return value;
            },
          },
        ],
      ]),
      resolvers: {
        'Query.items': () => ({
          [Symbol.iterator]() {
            openTimeout();
            return { next: () => ({ done: true, value: undefined }) };
          },
        }),
      },
      ...{ [operationDeadline]: 10 },
    });
    expect(timeoutResult).toMatchObject({
      data: { items: null },
      errors: [{ path: ['items'], extensions: { code: 'OPERATION_TIMEOUT' } }],
    });
    expect(seenTimeout).toEqual(['a']);
    expect(openTimeout).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('defers reading done on custom next() thenables until after resolve() returns', async () => {
  const makeSource = () => {
    let calls = 0;
    let thenReads = 0;
    let doneReads = 0;
    const iterable = {
      [Symbol.asyncIterator]: () => ({
        next() {
          const index = calls++;
          let ready = false;
          const step = {
            get done() {
              doneReads++;
              if (!ready) throw new Error('done-read-before-resolve-returned');
              return index > 0;
            },
            value: index === 0 ? 7 : undefined,
          };
          return {
            get then() {
              thenReads++;
              return (resolve: (v: unknown) => void) => {
                resolve(step);
                ready = true;
              };
            },
          };
        },
      }),
    };
    return { iterable, counts: () => ({ thenReads, doneReads }) };
  };

  const ordinary = makeSource();
  expect(
    await execute({
      schema: eventSchema,
      document: parse('{ numbers }'),
      root: { numbers: ordinary.iterable },
    }),
  ).toEqual({ data: { numbers: [7] } });
  expect(ordinary.counts()).toEqual({ thenReads: 2, doneReads: 2 });

  const streamed = makeSource();
  expect(
    await collectPayloads(
      await executeIncrementally({
        schema: eventSchema,
        document: parse('{ numbers @stream(initialCount: 0) }'),
        root: { numbers: streamed.iterable },
      }),
    ),
  ).toEqual([
    { data: { numbers: [] }, pending: [{ id: '0', path: ['numbers'] }], hasNext: true },
    { incremental: [{ id: '0', subPath: [0], items: [7] }], hasNext: true },
    { completed: [{ id: '0' }], hasNext: false },
  ]);
  expect(streamed.counts()).toEqual({ thenReads: 2, doneReads: 2 });

  const makeNestedNativeSource = () => {
    let calls = 0;
    const iterable = {
      [Symbol.asyncIterator]: () => ({
        next() {
          const index = calls++;
          let ready = false;
          const step = {
            get done() {
              if (!ready) throw new Error('done-read-before-microtask-init');
              return index > 0;
            },
            value: index === 0 ? 11 : undefined,
          };
          return {
            then(resolve: (v: unknown) => void) {
              resolve(Promise.resolve(step));
              queueMicrotask(() => {
                queueMicrotask(() => {
                  ready = true;
                });
              });
            },
          };
        },
      }),
    };
    return iterable;
  };

  expect(
    await execute({
      schema: eventSchema,
      document: parse('{ numbers }'),
      root: { numbers: makeNestedNativeSource() },
    }),
  ).toEqual({ data: { numbers: [11] } });
  expect(
    await collectPayloads(
      await executeIncrementally({
        schema: eventSchema,
        document: parse('{ numbers @stream(initialCount: 0) }'),
        root: { numbers: makeNestedNativeSource() },
      }),
    ),
  ).toEqual([
    { data: { numbers: [] }, pending: [{ id: '0', path: ['numbers'] }], hasNext: true },
    { incremental: [{ id: '0', subPath: [0], items: [11] }], hasNext: true },
    { completed: [{ id: '0' }], hasNext: false },
  ]);

  class SubPromise<T> extends Promise<T> {}
  const makeSubclassSource = () => {
    let calls = 0;
    return {
      [Symbol.asyncIterator]: () => ({
        next() {
          const index = calls++;
          let ready = false;
          const step = {
            get done() {
              if (!ready) throw new Error('subclass-done-read-early');
              return index > 0;
            },
            value: index === 0 ? 19 : undefined,
          };
          queueMicrotask(() => {
            queueMicrotask(() => {
              ready = true;
            });
          });
          return SubPromise.resolve(step);
        },
      }),
    };
  };
  expect(
    await execute({
      schema: eventSchema,
      document: parse('{ numbers }'),
      root: { numbers: makeSubclassSource() },
    }),
  ).toEqual({ data: { numbers: [19] } });

  const makeOwnCtorPromiseSource = () => {
    let calls = 0;
    return {
      [Symbol.asyncIterator]: () => ({
        next() {
          const index = calls++;
          let expired = false;
          const step = {
            get done() {
              if (expired) throw new Error('own-ctor-done-read-too-late');
              return index > 0;
            },
            value: index === 0 ? 23 : undefined,
          };
          const promise = Promise.resolve(step);
          Object.defineProperty(promise, 'constructor', { value: Promise });
          queueMicrotask(() => {
            queueMicrotask(() => {
              expired = true;
            });
          });
          return promise;
        },
      }),
    };
  };
  expect(
    await execute({
      schema: eventSchema,
      document: parse('{ numbers }'),
      root: { numbers: makeOwnCtorPromiseSource() },
    }),
  ).toEqual({ data: { numbers: [23] } });

  const vm = await import('node:vm');
  for (const kind of ['getter', 'subclass', 'cross-realm'] as const) {
    let calls = 0;
    const directSource = {
      [Symbol.asyncIterator]: () => ({
        next() {
          const index = calls++;
          let expired = false;
          const step = {
            get done() {
              if (expired) throw new Error(`direct-${kind}-done-read-too-late`);
              return index > 0;
            },
            value: index === 0 ? 29 : undefined,
          };
          let promise: Promise<unknown>;
          if (kind === 'getter') {
            promise = Promise.resolve(step);
            Object.defineProperty(promise, 'constructor', { get: () => Promise });
          } else if (kind === 'subclass') {
            promise = SubPromise.resolve(step);
            Object.defineProperty(promise, 'constructor', { value: Promise });
          } else {
            const makeCross = vm.runInNewContext('(v) => Promise.resolve(v)') as (
              v: unknown,
            ) => Promise<unknown>;
            promise = makeCross(step);
            Object.defineProperty(promise, 'constructor', { value: Promise });
          }
          queueMicrotask(() => {
            queueMicrotask(() => {
              expired = true;
            });
          });
          return promise;
        },
      }),
    };
    expect(
      await execute({
        schema: eventSchema,
        document: parse('{ numbers }'),
        root: { numbers: directSource },
      }),
    ).toEqual({ data: { numbers: [29] } });
  }

  let ctorReads = 0;
  const throwingCtorSource = {
    [Symbol.asyncIterator]: () => ({
      next() {
        const promise = Promise.resolve({ done: false, value: 1 });
        Object.defineProperty(promise, 'constructor', {
          get() {
            if (ctorReads++ === 0) throw new Error('ctor-first-read-boom');
            return Promise;
          },
        });
        return promise;
      },
    }),
  };
  expect(
    await execute({
      schema: eventSchema,
      document: parse('{ numbers }'),
      root: { numbers: throwingCtorSource },
    }),
  ).toMatchObject({
    data: { numbers: null },
    errors: [{ message: 'ctor-first-read-boom', path: ['numbers'] }],
  });
  expect(ctorReads).toBeGreaterThanOrEqual(1);

  const overriddenThenSource = {
    [Symbol.asyncIterator]: () => ({
      next() {
        const promise = Promise.resolve({ done: false, value: 1 });
        Object.defineProperty(promise, 'then', {
          value(resolve: (v: unknown) => void) {
            resolve({ done: true, value: undefined });
          },
        });
        Object.defineProperty(promise, 'constructor', {
          get() {
            throw new Error('overridden-then-ctor-boom');
          },
        });
        return promise;
      },
    }),
  };
  expect(
    await execute({
      schema: eventSchema,
      document: parse('{ numbers }'),
      root: { numbers: overriddenThenSource },
    }),
  ).toMatchObject({
    data: { numbers: null },
    errors: [{ message: 'overridden-then-ctor-boom', path: ['numbers'] }],
  });

  const leaked: unknown[] = [];
  const onUnhandled = (reason: unknown) => leaked.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    let rejCtorReads = 0;
    const rejectedCtorSource = {
      [Symbol.asyncIterator]: () => ({
        next() {
          const promise = Promise.reject(new Error('underlying-pull-reject'));
          Object.defineProperty(promise, 'constructor', {
            get() {
              if (rejCtorReads++ === 0) throw new Error('rejected-ctor-boom');
              return Promise;
            },
          });
          return promise;
        },
      }),
    };
    expect(
      await execute({
        schema: eventSchema,
        document: parse('{ numbers }'),
        root: { numbers: rejectedCtorSource },
      }),
    ).toMatchObject({
      data: { numbers: null },
      errors: [{ message: 'rejected-ctor-boom', path: ['numbers'] }],
    });
    await new Promise(resolve => setTimeout(resolve, 0));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  expect(leaked).toEqual([]);
});

it('honors authored @stream(if: Boolean! = false) default during subscription validation', async () => {
  const { resolveFeatures } = await import('@gqqql/ast/internal');
  const { profileSchemaFromSDL } = await import('@gqqql/schema/internal');
  const { parseSchema } = await import('@gqqql/schema-parser');
  const disabledDefaultSchema = profileSchemaFromSDL(
    parseSchema(`
      directive @stream(if: Boolean! = false, initialCount: Int = 0, label: String) on FIELD
      type Query { ok: Int }
      type Subscription { event: Event }
      type Event { more: [Int] }
    `),
    resolveFeatures({ incrementalDelivery: true }),
  );
  expect(validate(disabledDefaultSchema, parse('subscription { event { more @stream } }'))).toEqual(
    [],
  );
  expect(
    validate(disabledDefaultSchema, parse('subscription { event { more @stream(if: true) } }')),
  ).toMatchObject([{ message: 'Directive @stream must be disabled in a subscription.' }]);

  const listIfSchema = profileSchemaFromSDL(
    parseSchema(`
      directive @stream(if: [Boolean!]! = false, initialCount: Int = 0) on FIELD
      type Query { ok: Int }
      type Subscription { event: Event }
      type Event { more: [Int] }
    `),
    resolveFeatures({ incrementalDelivery: true }),
  );
  expect(validate(listIfSchema, parse('subscription { event { more @stream } }'))).toMatchObject([
    { message: 'Directive @stream must be disabled in a subscription.' },
  ]);
  expect(
    validate(listIfSchema, parse('subscription { event { more @stream(if: false) } }')),
  ).toMatchObject([{ message: 'Directive @stream must be disabled in a subscription.' }]);
  expect(
    validate(listIfSchema, parse('subscription { event { more @stream(if: [false]) } }')),
  ).toMatchObject([{ message: 'Directive @stream must be disabled in a subscription.' }]);

  const customIfSchema = profileSchemaFromSDL(
    parseSchema(`
      scalar Flag
      directive @stream(if: Flag = false, initialCount: Int = 0) on FIELD
      type Query { ok: Int }
      type Subscription { event: Event }
      type Event { more: [Int] }
    `),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const flagScalars = new Map([['Flag', { coerceLiteral: () => true }]]);
  expect(
    validate(customIfSchema, parse('subscription { event { more @stream } }'), {
      scalars: flagScalars,
    }),
  ).toMatchObject([{ message: 'Directive @stream must be disabled in a subscription.' }]);
  expect(
    validate(customIfSchema, parse('subscription { event { more @stream(if: false) } }'), {
      scalars: flagScalars,
    }),
  ).toMatchObject([{ message: 'Directive @stream must be disabled in a subscription.' }]);
});

it('rejects primitive sync and async iterator results and closes the iterator once', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
      type Query { items: [Int] }
    `),
  );

  let syncClosed = 0;
  const syncIterable = {
    [Symbol.iterator]() {
      return {
        next() {
          return 42 as unknown as IteratorResult<number>;
        },
        return() {
          syncClosed++;
          return { done: true, value: undefined };
        },
      };
    },
  };
  const syncDelivery = await executeIncrementally({
    schema,
    document: parse('{ items @stream(initialCount: 2) }'),
    root: { items: syncIterable },
  });
  expect('next' in syncDelivery).toBe(false);
  expect(syncDelivery).toMatchObject({
    data: { items: null },
    errors: [{ message: 'Iterator result is not an object', path: ['items'] }],
  });
  expect(syncClosed).toBe(1);

  let asyncClosed = 0;
  const asyncIterable = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          return 42 as unknown as IteratorResult<number>;
        },
        return() {
          asyncClosed++;
          return Promise.resolve({ done: true, value: undefined });
        },
      };
    },
  };
  const delivery = await executeIncrementally({
    schema,
    document: parse('{ items @stream(initialCount: 0) }'),
    root: { items: asyncIterable },
  });
  const payloads = await collectPayloads(delivery);
  expect(payloads[0]).toEqual({
    data: { items: [] },
    pending: [{ id: '0', path: ['items'] }],
    hasNext: true,
  });
  expect(payloads[1]).toMatchObject({
    completed: [
      {
        id: '0',
        errors: [{ message: 'Iterator result is not an object' }],
      },
    ],
    hasNext: false,
  });
  expect(asyncClosed).toBe(1);
});

it('preserves Promise.resolve.then microtask ordering when an iterator thenable rejects', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
      type Query {
        items: [Int]!
        sibling: Int!
      }
    `),
  );
  let rejectSibling!: (cause: Error) => void;
  const siblingPromise = new Promise<number>((_resolve, reject) => {
    rejectSibling = reject;
  });
  const iterable = {
    [Symbol.asyncIterator]() {
      return {
        next() {
          return {
            then(
              _resolve: (value: IteratorResult<number>) => void,
              reject: (cause: Error) => void,
            ) {
              reject(new Error('list-rejected'));
              rejectSibling(new Error('sibling-rejected'));
            },
          };
        },
      };
    },
  };
  const result = await executeIncrementally({
    schema,
    document: parse('{ items @stream(initialCount: 2) sibling }'),
    root: { items: iterable, sibling: siblingPromise },
  });
  expect('next' in result).toBe(false);
  expect(result).toMatchObject({
    data: null,
    errors: [{ message: 'sibling-rejected', path: ['sibling'] }],
  });
});

it('bounds async @stream backpressure to streamBatchSize and does not re-read after completion', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { items: [Int] slow: Int }'),
  );
  let pulls = 0;
  const iterable = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          pulls++;
          if (pulls > 200) return { done: true as const, value: undefined };
          return { done: false as const, value: pulls };
        },
      };
    },
  };
  const delivery = await executeIncrementally(
    {
      schema,
      document: parse('{ items @stream(initialCount: 0) }'),
      root: { items: iterable },
    },
    { flushWindowMs: 25 },
  );
  if (!('next' in delivery)) throw new Error('Expected incremental delivery');
  const first = await delivery.next();
  expect(first.done).toBe(false);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(pulls).toBeLessThanOrEqual(65);
  await delivery.return?.();

  let shortPulls = 0;
  let releaseSlow!: (value: number) => void;
  const slow = new Promise<number>(resolve => {
    releaseSlow = resolve;
  });
  const shortIterable = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          shortPulls++;
          if (shortPulls === 1) return { done: false as const, value: 1 };
          return { done: true as const, value: undefined };
        },
      };
    },
  };
  const secondDelivery = await executeIncrementally(
    {
      schema,
      document: parse('{ items @stream(initialCount: 0) ... @defer { slow } }'),
      root: { items: shortIterable, slow },
    },
    { flushWindowMs: 20 },
  );
  if (!('next' in secondDelivery)) throw new Error('Expected incremental delivery');
  await secondDelivery.next();
  const nextFrame = secondDelivery.next();
  await new Promise(resolve => setTimeout(resolve, 5));
  releaseSlow(99);
  await nextFrame;
  for await (const _ of secondDelivery) {
  }
  expect(shortPulls).toBe(2);
});

it('quiets rejected promises inside dense arrays exceeding 1024 items on bailout', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { items: [Int] fail: Int! }'),
  );
  const leaked: unknown[] = [];
  const onLeak = (cause: unknown) => {
    leaked.push(cause);
  };
  process.on('unhandledRejection', onLeak);
  try {
    const dense: unknown[] = Array.from({ length: 4096 }, (_, i) =>
      i === 4095 ? Promise.reject(new Error('dense-4095')) : i,
    );
    const result = await execute({
      schema,
      document: parse('{ items fail }'),
      root: { items: dense, fail: null },
    });
    expect(result.data).toBeNull();
    for (let i = 0; i < 3; i++) await new Promise(resolve => setTimeout(resolve, 0));
  } finally {
    process.off('unhandledRejection', onLeak);
  }
  expect(leaked).toEqual([]);
});
