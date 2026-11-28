import { subscribe, type ExecutionResult } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
export const eventCount = 128;
const schema = schemaFromSDL(parseSchema(`
  type Query { ready: Boolean }
  type Subscription { tick: Tick! }
  type Tick { count: Int! }
`));
const document = parse('subscription { tick { sequence: count } }');
const events = Array.from({ length: eventCount }, (_, count) => ({ tick: { count } }));
export const expected = Array.from({ length: eventCount }, (_, sequence) => ({ data: { tick: { sequence } } }));

async function* source() {
  yield* events;
}

const request = { schema, document, subscribeResolvers: { 'Subscription.tick': source } };

export async function consume(onEvent?: (event: ExecutionResult) => void): Promise<number> {
  const stream = await subscribe(request);
  if ('errors' in stream) throw new Error('Benchmark subscription failed to start', { cause: stream.errors });
  let count = 0;
  for await (const event of stream) {
    onEvent?.(event);
    count++;
  }
  return count;
}

export async function consumeOverlapping(onEvent?: (event: ExecutionResult) => void): Promise<number> {
  let earlyPending = false;
  let overlapped = false;
  const stream = await subscribe({
    ...request,
    resolvers: { async 'Tick.count'(event: unknown) {
      const { count } = event as { count: number };
      if (count % 2) {
        overlapped ||= earlyPending;
      } else {
        earlyPending = true;
        for (let hop = 0; hop < 12; hop++) await Promise.resolve();
        earlyPending = false;
      }
      return count;
    } },
  });
  if ('errors' in stream) throw new Error('Benchmark subscription failed to start', { cause: stream.errors });
  let count = 0;
  for (;;) {
    const next = await Promise.all([stream.next(), stream.next(), stream.next(), stream.next()]);
    for (const event of next) {
      if (event.done) return overlapped ? count : -1;
      onEvent?.(event.value);
      count++;
    }
  }
}

export async function cancelPending(): Promise<boolean> {
  let started = false;
  let closed = 0;
  const stream = await subscribe({
    ...request,
    subscribeResolvers: { 'Subscription.tick': () => ({
      [Symbol.asyncIterator]() {
        return {
          next: () => { started = true; return new Promise<IteratorResult<unknown>>(() => {}); },
          async return() { closed++; return { done: true, value: undefined }; },
        };
      },
    }) },
  });
  if ('errors' in stream) throw new Error('Benchmark subscription failed to start', { cause: stream.errors });
  const pending = stream.next();
  await Promise.resolve();
  await stream.return?.();
  return started && closed === 1 && (await pending).done === true;
}
