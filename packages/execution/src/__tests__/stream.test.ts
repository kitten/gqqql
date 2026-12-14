// @ref LLP 0009#executor
import { expect, it, vi } from 'vitest';
import { deadlineError } from '../deadline';
import { responseStream } from '../stream';

it('delivers the event timeout and releases an overlapping source pull', async () => {
  const close = vi.fn(async () => ({ done: true, value: undefined } as const));
  let pulled = false;
  const stream = responseStream({
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        if (pulled) return new Promise<never>(() => {});
        pulled = true;
        return { done: false, value: 1 };
      },
      return: close,
    }),
  }, async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    return { data: null, errors: [deadlineError] };
  });
  const [timeout, end] = await Promise.all([stream.next(), stream.next()]);
  expect(timeout).toEqual({ done: false, value: { data: null, errors: [deadlineError] } });
  expect(end.done).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});
