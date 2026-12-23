import { setImmediate as turn } from 'node:timers/promises';
import { parse } from '@gqqql/query-parser';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { ExecutionDeadline, operationDeadline, type DeadlineOptions } from '../deadline';
import { createLoader, execute, subscribe, type ExecutionRequest } from '../index';
import { MappedList } from '../resolver-values';

async function withoutUnhandledRejections<T>(run: () => Promise<T>): Promise<T> {
  const leaked: unknown[] = [];
  const listener = (reason: unknown) => {
    leaked.push(reason);
  };
  process.on('unhandledRejection', listener);
  try {
    const result = await run();
    await turn();
    expect(leaked).toEqual([]);
    return result;
  } finally {
    process.off('unhandledRejection', listener);
  }
}

function mockClock(initialMs: number) {
  let now = initialMs;
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
  return {
    set(ms: number) {
      now = ms;
    },
    restore() {
      spy.mockRestore();
    },
  };
}

it('enforces expired plain root deadline with and without an AbortSignal', async () => {
  const schema = buildTestSchema('type Query { nullable: String required: String! }');
  const clock = mockClock(100);
  try {
    const controller = new AbortController();
    const nullableResolver = vi.fn(() => 'should-not-run');
    const nullableRequest: ExecutionRequest & DeadlineOptions = {
      schema,
      document: parse('{ nullable }'),
      plainResolvers: { 'Query.nullable': nullableResolver },
      signal: controller.signal,
      [operationDeadline]: 50,
    };
    const nullableResult = await execute(nullableRequest);
    expect(nullableResolver).not.toHaveBeenCalled();
    expect(nullableResult).toEqual({
      data: { nullable: null },
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          path: ['nullable'],
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });

    const requiredResolver = vi.fn(() => 'expired');
    const requiredRequest: ExecutionRequest & DeadlineOptions = {
      schema,
      document: parse('{ required }'),
      plainResolvers: { 'Query.required': requiredResolver },
      [operationDeadline]: 50,
    };
    const requiredResult = await execute(requiredRequest);
    expect(requiredResult).toEqual({
      data: null,
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          path: ['required'],
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.restore();
  }
});

it('does not invoke subscribeResolver when deadline expires during root argument coercion', async () => {
  const schema = buildTestSchema(`
    scalar Gate
    type Query { ok: Boolean }
    type Subscription { events(gate: Gate!): String }
  `);
  const clock = mockClock(0);
  try {
    const subscribeResolver = vi.fn(async function* () {
      yield { events: 'never' };
    });
    const coerceLiteral = vi.fn(() => {
      clock.set(100);
      return 'open';
    });
    const subRequest: ExecutionRequest & DeadlineOptions = {
      schema,
      document: parse('subscription { events(gate: "open") }'),
      scalars: new Map([['Gate', { coerceLiteral }]]),
      subscribeResolvers: { 'Subscription.events': subscribeResolver },
      [operationDeadline]: 50,
    };
    const result = await subscribe(subRequest);
    expect(coerceLiteral).toHaveBeenCalledTimes(1);
    expect(subscribeResolver).not.toHaveBeenCalled();
    expect(result).toEqual({
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.restore();
  }
});

it('quiets rejected promises inside MappedList returned from a loader without unhandled rejections', async () => {
  const schema = buildTestSchema('type Query { left: String right: String }');
  await withoutUnhandledRejections(async () => {
    const loader = createLoader<string, unknown, string>({
      cache: false,
      batch: () => {
        const rejected = Promise.reject(new Error('mapped list inner rejection'));
        return new MappedList([rejected], entry => entry) as unknown as readonly string[];
      },
    });
    const result = await execute({
      schema,
      document: parse('{ left right }'),
      plainResolvers: {
        'Query.left': () => loader.load('l'),
        'Query.right': () => loader.load('r'),
      },
    });
    expect(result.data).toEqual({ left: null, right: null });
    expect(result.errors).toHaveLength(2);
    expect(result.errors?.[0].message).toContain('one result per key');
  });
});

it('cleans up loader slots cleanly if rootPosition dies mid-loader-result loop', async () => {
  const schema = buildTestSchema('type Query { first: String second: String }');
  await withoutUnhandledRejections(async () => {
    const controller = new AbortController();
    const loader = createLoader<string, unknown, string>({
      cache: true,
      batch: keys => {
        const values = new Array<string>(keys.length);
        Object.defineProperty(values, 0, {
          enumerable: true,
          get() {
            controller.abort(new Error('root aborted mid-loop'));
            return 'first-value';
          },
        });
        values[1] = Promise.reject(new Error('second-slot-rejection')) as unknown as string;
        return values;
      },
    });
    const result = await execute({
      schema,
      document: parse('{ first second }'),
      signal: controller.signal,
      plainResolvers: {
        'Query.first': () => loader.load('a'),
        'Query.second': () => loader.load('b'),
      },
    });
    expect(result.data).toBeNull();
    expect(result.errors?.length).toBeGreaterThanOrEqual(1);
  });
});

it('skips custom scalar coerceResult in completePlainScalarBatch after deadline expiry', async () => {
  const schema = buildTestSchema(`
    scalar Tag
    type Row { id: Int! tag: Tag }
    type Query { rows: [Row!]! }
  `);
  const clock = mockClock(0);
  const deadline = new ExecutionDeadline(undefined, 50);
  try {
    const coerceResult = vi.fn((value: unknown) => `tag:${String(value)}`);
    const batchRequest: ExecutionRequest & DeadlineOptions = {
      schema,
      document: parse('{ rows { id tag } }'),
      root: {
        rows: [
          { id: 0, tag: 'a' },
          { id: 1, tag: 'b' },
          { id: 2, tag: 'c' },
        ],
      },
      scalars: new Map([['Tag', { coerceResult }]]),
      plainResolvers: {
        'Row.tag': source => {
          const row = source as { id: number; tag: string };
          if (row.id === 1) {
            clock.set(100);
            deadline.expire();
          }
          return row.tag;
        },
      },
      signal: deadline.signal,
      [operationDeadline]: deadline,
    };
    const result = await execute(batchRequest);
    expect(coerceResult).toHaveBeenCalledTimes(1);
    expect(coerceResult).toHaveBeenCalledWith('a');
    expect(result.errors?.some(e => e.extensions?.code === 'OPERATION_TIMEOUT')).toBe(true);
  } finally {
    deadline.stop();
    clock.restore();
  }
});
