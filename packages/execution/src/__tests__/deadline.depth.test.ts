// @ref LLP 0018#execution-and-delivery
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { describe, expect, it, vi } from 'vitest';
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import {
  deadlineError,
  deadlineExceeded,
  ExecutionDeadline,
  inputDeadlineExceeded,
  iterableDeadlineStride,
  operationDeadline,
} from '../deadline';
import { execute } from '../index';
import { operationCost } from '../internal';

describe('per-depth deadline enforcement', () => {
  it('makes only 3 performance.now() calls inside execute() across 50,000 synchronous rows', () => {
    const schema = buildTestSchema('type Query { rows: [Row] } type Row { id: Int label: String }');
    const document = parse('{ rows { id label } }');
    const rows = Array.from({ length: 50_000 }, (_, i) => ({ id: i, label: 'row-' + i }));
    const clock = vi.spyOn(performance, 'now');
    try {
      const deadlineAt = performance.now() + 60_000;
      const beforeExecute = clock.mock.calls.length;
      const result = execute({
        schema,
        document,
        root: { rows },
        resolvers: {
          'Row.id': parent => (parent as { id: number }).id,
          'Row.label': parent => (parent as { label: string }).label,
        },
        ...{ [operationDeadline]: deadlineAt },
      });
      const executeCalls = clock.mock.calls.length - beforeExecute;
      expect(result).not.toHaveProperty('then');
      expect(result).toEqual({ data: { rows } });
      expect(executeCalls).toBe(3);
      expect(clock).toHaveBeenCalledTimes(4);
    } finally {
      clock.mockRestore();
    }
  });

  it('cuts off deeper depths when expiry occurs during a parent resolver', () => {
    const schema = buildTestSchema('type Query { a: A } type A { b: B } type B { c: String }');
    const document = parse('{ a { b { c } } }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const resolveA = vi.fn(() => {
      now = 10;
      return {};
    });
    const resolveB = vi.fn(() => ({}));
    const resolveC = vi.fn(() => 'leaf');
    try {
      const result = execute({
        schema,
        document,
        resolvers: {
          'Query.a': resolveA,
          'A.b': resolveB,
          'B.c': resolveC,
        },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { a: { b: null } },
        errors: [{ ...deadlineError, path: ['a', 'b'] }],
      });
      expect(resolveA).toHaveBeenCalledTimes(1);
      expect(resolveB).not.toHaveBeenCalled();
      expect(resolveC).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
});

describe('condition 1: mutation root fields and publication', () => {
  it('prevents invoking subsequent serial mutation root fields after synchronous expiry', () => {
    const schema = buildTestSchema(
      'type Query { ok: Int } type Mutation { first: String second: String }',
    );
    const document = parse('mutation { first second }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const first = vi.fn(() => {
      now = 10;
      return 'wrote';
    });
    const second = vi.fn(() => 'should-not-write');
    try {
      const result = execute({
        schema,
        document,
        resolvers: { 'Mutation.first': first, 'Mutation.second': second },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { first: 'wrote', second: null },
        errors: [{ ...deadlineError, path: ['second'] }],
      });
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it('prevents invoking subsequent serial mutation root fields when an async field settles after deadline before timer fires', async () => {
    vi.useFakeTimers();
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const schema = buildTestSchema(
      'type Query { ok: Int } type Mutation { first: String second: String }',
    );
    const document = parse('mutation { first second }');
    const pending = deferredPromise<string>();
    const second = vi.fn(() => 'should-not-write');
    try {
      const execution = execute({
        schema,
        document,
        resolvers: {
          'Mutation.first': () => pending.promise,
          'Mutation.second': second,
        },
        ...{ [operationDeadline]: 50 },
      });
      now = 100;
      pending.resolve('late');
      const result = await execution;
      expect(result).toEqual({
        data: { first: null, second: null },
        errors: [
          { ...deadlineError, path: ['first'] },
          { ...deadlineError, path: ['second'] },
        ],
      });
      expect(second).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('emits publication OPERATION_TIMEOUT on a flat synchronous leaf overrun', () => {
    const schema = buildTestSchema('type Query { a: Int b: Int }');
    const document = parse('{ a b }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const result = execute({
        schema,
        document,
        resolvers: {
          'Query.a': () => 1,
          'Query.b': () => {
            now = 25;
            return 2;
          },
        },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { a: 1, b: 2 },
        errors: [deadlineError],
      });
    } finally {
      clock.mockRestore();
    }
  });
});

describe('condition 2: 1,024-item synchronous iterable bound', () => {
  it('stops an infinite generic iterable at iterableDeadlineStride and closes it', () => {
    const schema = buildTestSchema('type Query { numbers: [Int] }');
    const document = parse('{ numbers }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    let yielded = 0;
    let closed = false;
    let callsBeforeStride = 0;
    function* infinite() {
      try {
        while (true) {
          yielded++;
          if (yielded === 1) now = 10;
          if (yielded === iterableDeadlineStride) callsBeforeStride = clock.mock.calls.length;
          yield yielded;
        }
      } finally {
        closed = true;
      }
    }
    try {
      const result = execute({
        schema,
        document,
        root: { numbers: infinite() },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { numbers: null },
        errors: [{ ...deadlineError, path: ['numbers'] }],
      });
      expect(yielded).toBe(iterableDeadlineStride);
      expect(closed).toBe(true);
      expect(callsBeforeStride).toBe(1);
      expect(clock).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops an infinite custom-iterator array at iterableDeadlineStride and closes it', () => {
    const schema = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');
    const document = parse('{ nodes { value } }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    let yielded = 0;
    let closed = false;
    let callsBeforeStride = 0;
    const nodes: { value: number }[] = [];
    nodes[Symbol.iterator] = function* (): Generator<{ value: number }, undefined> {
      try {
        while (true) {
          yielded++;
          if (yielded === 1) now = 10;
          if (yielded === iterableDeadlineStride) callsBeforeStride = clock.mock.calls.length;
          yield { value: yielded };
        }
      } finally {
        closed = true;
      }
    };
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    try {
      const result = execute({
        schema,
        document,
        root: { nodes },
        plainResolvers: { 'Node.value': readValue },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { nodes: null },
        errors: [{ ...deadlineError, path: ['nodes'] }],
      });
      expect(yielded).toBe(iterableDeadlineStride);
      expect(closed).toBe(true);
      expect(readValue).not.toHaveBeenCalled();
      expect(callsBeforeStride).toBe(1);
      expect(clock).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops an infinite incremental sync cursor via @stream at iterableDeadlineStride and closes it', () => {
    const schema = withIncrementalDirectives(
      buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }'),
    );
    const document = parse('{ nodes @stream(initialCount: 2048) { value } }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    let yielded = 0;
    let closed = false;
    let callsBeforeStride = 0;
    let callsAtStart = 0;
    function* infinite() {
      try {
        while (true) {
          yielded++;
          if (yielded === 1) {
            callsAtStart = clock.mock.calls.length;
            now = 10;
          }
          if (yielded === iterableDeadlineStride) callsBeforeStride = clock.mock.calls.length;
          yield { value: yielded };
        }
      } finally {
        closed = true;
      }
    }
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    try {
      const result = execute({
        schema,
        document,
        root: { nodes: infinite() },
        plainResolvers: { 'Node.value': readValue },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { nodes: null },
        errors: [{ ...deadlineError, path: ['nodes'] }],
      });
      expect(yielded).toBe(iterableDeadlineStride);
      expect(closed).toBe(true);
      expect(readValue).not.toHaveBeenCalled();
      expect(callsBeforeStride).toBe(callsAtStart);
      expect(clock).toHaveBeenCalledTimes(callsAtStart + 1);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops an infinite synchronous async-iterator cursor under withIncrementalDirectives at iterableDeadlineStride', () => {
    const schema = withIncrementalDirectives(
      buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }'),
    );
    const document = parse('{ nodes { value } }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    let yielded = 0;
    let closed = false;
    let callsBeforeStride = 0;
    let callsAtStart = 0;
    const nodes = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            yielded++;
            if (yielded === 1) {
              callsAtStart = clock.mock.calls.length;
              now = 10;
            }
            if (yielded === iterableDeadlineStride) callsBeforeStride = clock.mock.calls.length;
            return { done: false as const, value: { value: yielded } };
          },
          return() {
            closed = true;
            return { done: true as const, value: undefined };
          },
        };
      },
    };
    const readValue = vi.fn((parent: unknown) => (parent as { value: number }).value);
    try {
      const result = execute({
        schema,
        document,
        root: { nodes },
        plainResolvers: { 'Node.value': readValue },
        ...{ [operationDeadline]: 10 },
      });
      expect(result).toEqual({
        data: { nodes: null },
        errors: [{ ...deadlineError, path: ['nodes'] }],
      });
      expect(yielded).toBe(iterableDeadlineStride);
      expect(closed).toBe(true);
      expect(readValue).not.toHaveBeenCalled();
      expect(callsBeforeStride).toBe(callsAtStart);
      expect(clock).toHaveBeenCalledTimes(callsAtStart + 2);
    } finally {
      clock.mockRestore();
    }
  });
});

describe('condition 3: policy walk scope checks', () => {
  it.each(['interface', 'union'] as const)(
    'checks deadline per concrete object scope and throws inputDeadlineExceeded on a wide %s',
    kind => {
      const names = Array.from({ length: 100 }, (_, i) => 'T' + i);
      const sdl =
        kind === 'interface'
          ? [
              'type Query { node: Node }',
              'interface Node { id: Int }',
              ...names.map(name => `type ${name} implements Node { id: Int }`),
            ].join('\n')
          : [
              'type Query { node: Any }',
              ...names.map(name => `type ${name} { id: Int }`),
              'union Any = ' + names.join(' | '),
            ].join('\n');
      const schema = buildTestSchema(sdl);
      const document = parse(kind === 'interface' ? '{ node { id } }' : '{ node { __typename } }');
      let ticks = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => (++ticks >= 6 ? 10 : 0));
      try {
        let thrown: unknown;
        try {
          execute({
            schema,
            document,
            ...{ [operationCost]: 1000, [operationDeadline]: 10 },
          });
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBe(inputDeadlineExceeded);
        expect(clock).toHaveBeenCalledTimes(6);
      } finally {
        clock.mockRestore();
      }
    },
  );
});

describe('async timeout signal and ExecutionDeadline', () => {
  it('arms a lazy setTimeout on pending work and aborts field.signal with deadlineExceeded', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const schema = buildTestSchema('type Query { fast: Int slow: Int }');
    try {
      const syncResult = execute({
        schema,
        document: parse('{ fast }'),
        resolvers: { 'Query.fast': () => 1 },
        ...{ [operationDeadline]: performance.now() + 50 },
      });
      expect(syncResult).toEqual({ data: { fast: 1 } });
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      let fieldSignal: AbortSignal | undefined;
      const execution = execute({
        schema,
        document: parse('{ slow }'),
        resolvers: {
          'Query.slow': (_parent, _args, _context, field) => {
            fieldSignal = field.signal;
            return new Promise<number>(() => {});
          },
        },
        ...{ [operationDeadline]: performance.now() + 50 },
      });
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      expect(fieldSignal?.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(50);
      expect(fieldSignal?.aborted).toBe(true);
      expect(fieldSignal?.reason).toBe(deadlineExceeded);
      expect(await execution).toEqual({
        data: { slow: null },
        errors: [{ ...deadlineError, path: ['slow'] }],
      });
    } finally {
      setTimeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('skips timer arming for Infinity deadlines', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const schema = buildTestSchema('type Query { slow: String }');
    const pending = deferredPromise<string>();
    try {
      const standalone = new ExecutionDeadline(undefined, Infinity);
      expect(standalone.watch().aborted).toBe(false);
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      const execution = execute({
        schema,
        document: parse('{ slow }'),
        resolvers: { 'Query.slow': () => pending.promise },
        ...{ [operationDeadline]: Infinity },
      });
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      pending.resolve('done');
      expect(await execution).toEqual({ data: { slow: 'done' } });
    } finally {
      setTimeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('expire() trips ExecutionDeadline immediately with zero extra performance.now() calls', async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now');
    const schema = buildTestSchema('type Query { slow: Int }');
    try {
      const standalone = new ExecutionDeadline(undefined, performance.now() + 60_000);
      const signal = standalone.watch();
      clock.mockClear();
      standalone.expire();
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe(deadlineExceeded);
      expect(standalone.expired()).toBe(true);
      expect(clock).not.toHaveBeenCalled();
      standalone.stop();

      const deadline = new ExecutionDeadline(undefined, performance.now() + 60_000);
      let fieldSignal: AbortSignal | undefined;
      const execution = execute({
        schema,
        document: parse('{ slow }'),
        resolvers: {
          'Query.slow': (_parent, _args, _context, field) => {
            fieldSignal = field.signal;
            return new Promise<number>(() => {});
          },
        },
        ...{ [operationDeadline]: deadline },
      });
      clock.mockClear();
      deadline.expire();
      expect(fieldSignal?.aborted).toBe(true);
      expect(fieldSignal?.reason).toBe(deadlineExceeded);
      expect(await execution).toEqual({
        data: { slow: null },
        errors: [{ ...deadlineError, path: ['slow'] }],
      });
      expect(clock).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });
});
