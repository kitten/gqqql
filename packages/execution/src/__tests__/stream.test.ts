// @ref LLP 0009#executor
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { expect, it, vi } from 'vitest';
import { deadlineError } from '../deadline';
import { responseStream, StreamCancellation } from '../stream';

it('delivers the event timeout and releases an overlapping source pull', async () => {
  const close = vi.fn(async () => ({ done: true, value: undefined }) as const);
  let pulled = false;
  const stream = responseStream(
    {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          if (pulled) return new Promise<never>(() => {});
          pulled = true;
          return { done: false, value: 1 };
        },
        return: close,
      }),
    },
    async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
      return { data: null, errors: [deadlineError] };
    },
  );
  const [timeout, end] = await Promise.all([stream.next(), stream.next()]);
  expect(timeout).toEqual({ done: false, value: { data: null, errors: [deadlineError] } });
  expect(end.done).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

it.each(['reject', 'block', 'cancel'])('orders a failed pull behind an event (%s)', async mode => {
  const first = deferredPromise<{ data: { n: number } }>();
  const failed = deferredPromise<void>();
  const cause = new Error('source');
  const close = vi.fn(async () => {
    if (mode === 'block') return new Promise<never>(() => {});
    throw new Error('cleanup');
  });
  const next = vi
    .fn()
    .mockResolvedValueOnce({ done: false, value: 1 })
    .mockImplementationOnce(async () => {
      failed.resolve();
      throw cause;
    });
  const stream = responseStream(
    {
      [Symbol.asyncIterator]: () => ({ next, return: close }),
    },
    () => first.promise,
  );
  const a = stream.next();
  const b = stream.next();
  const c = stream.next();
  await failed.promise;
  expect(close).not.toHaveBeenCalled();
  first.resolve({ data: { n: 1 } });
  expect(await a).toEqual({ done: false, value: { data: { n: 1 } } });
  if (mode === 'cancel') {
    await expect(stream.return!()).rejects.toThrow('cleanup');
    expect((await b).done).toBe(true);
  } else {
    await expect(b).rejects.toBe(cause);
  }
  expect((await c).done).toBe(true);
  expect(next).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledOnce();
});

it('closes a blocked source even if the caller stops abort propagation', async () => {
  const controller = new AbortController();
  controller.signal.addEventListener('abort', event => event.stopImmediatePropagation());
  const close = vi.fn(async () => ({ done: true, value: undefined }) as const);
  const next = vi.fn(() => new Promise<never>(() => {}));
  const stream = responseStream(
    { [Symbol.asyncIterator]: () => ({ next, return: close }) },
    () => ({ data: null }),
    controller.signal,
  );
  const read = stream.next();
  await Promise.resolve();
  expect(next).toHaveBeenCalledOnce();
  controller.abort();
  expect(close).toHaveBeenCalledOnce();
  expect((await read).done).toBe(true);
});

it('shares the first default abort reason with a late signal observer', () => {
  const cancellation = new StreamCancellation();
  cancellation.abort();
  cancellation.abort('later');
  expect(cancellation.reason).toMatchObject({ name: 'AbortError' });
  expect(cancellation.signal.reason).toBe(cancellation.reason);
});

it('cancels overlapping listeners once in registration order after removal', () => {
  const cancellation = new StreamCancellation();
  const calls: number[] = [];
  const listeners = [1, 2, 3].map(id => () => calls.push(id));
  for (const listener of listeners) cancellation.addEventListener('abort', listener);
  cancellation.removeEventListener('abort', listeners[0]);
  cancellation.addEventListener('abort', listeners[1]);
  cancellation.addEventListener('abort', listeners[0]);
  cancellation.abort();
  expect(calls).toEqual([2, 3, 1]);
});

it('rejects a synchronously throwing pull and releases queued reads', async () => {
  const cause = new Error('pull');
  const stream = responseStream(
    {
      [Symbol.asyncIterator]: () => ({
        next() {
          throw cause;
        },
      }),
    },
    () => ({ data: null }),
  );
  const first = stream.next();
  const second = stream.next();
  await expect(first).rejects.toBe(cause);
  expect((await second).done).toBe(true);
});
