import { subscribe, type ExecutionResult } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

const eventCount = 128;
const schema = schemaFromSDL(parseSchema(`
  type Query { ready: Boolean }
  type Subscription { tick: Tick! }
  type Tick { count: Int! }
`));
const document = parse('subscription { tick { sequence: count } }');
const events = Array.from({ length: eventCount }, (_, count) => ({ tick: { count } }));
const expected = Array.from({ length: eventCount }, (_, sequence) => ({ data: { tick: { sequence } } }));

async function* source() {
  yield* events;
}

const request = { schema, document, subscribeResolvers: { 'Subscription.tick': source } };

async function consume(onEvent?: (event: ExecutionResult) => void): Promise<number> {
  const stream = await subscribe(request);
  if ('errors' in stream) throw new Error('Benchmark subscription failed to start', { cause: stream.errors });
  let count = 0;
  for await (const event of stream) {
    onEvent?.(event);
    count++;
  }
  return count;
}

for (let attempt = 0; attempt < 2; attempt++) {
  const results: ExecutionResult[] = [];
  expect(await consume(event => results.push(event))).toBe(eventCount);
  expect(results).toEqual(expected);
}

describe('subscription event throughput', () => {
  bench('open and drain ' + eventCount + ' events', async () => { await consume(); }, matrixOptions);
});
