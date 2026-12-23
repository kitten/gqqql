// @ref LLP 0004#model-derived-schedules
// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { vi } from 'vitest';
import { createGraphQL } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { deferredPromise } from '../helpers/deferred';

export const incrementalLifecycle = {
  states: ['preLimit', 'postLimit', 'syncDeferPrune', 'published', 'timedOut', 'returned'],
  run(_, plan, delays, observe) {
    const api = createGraphQL({ features: { incrementalDelivery: true } });
    return runIncrementalLifecycle(api, plan, delays, observe);
  },
};

function parseSseFrames(text) {
  return text
    .split('\n\n')
    .map(block => block.split('\n').find(line => line.startsWith('data: ')))
    .filter(Boolean)
    .map(line => JSON.parse(line.slice(6)));
}

export async function runIncrementalLifecycle(api, plan, _delays, observe) {
  const {
    kind,
    streamFirst,
    deferOutcome,
    streamOutcome,
    useFlush,
    deadline,
    returnEarly,
    syncDeferFail,
  } = plan;

  const schema = api.schemaFromSDL(`
    type Query {
      box: Box
      other: Other
      fail1: String
      fail2: String
    }
    type Box {
      a: String!
      child: Child
      items: [Item!]
    }
    type Child { note: String }
    type Item { id: Int! detail: String }
    type Other { tag: String }
  `);

  if (kind === 'preLimit') {
    const doc = api.parse('{ fail1 fail2 box { ... @defer { a } } }');
    const result = await api.executeIncrementally({
      schema,
      document: doc,
      maxFieldErrors: 1,
      plainResolvers: {
        'Query.fail1': () => {
          throw new Error('e1');
        },
        'Query.fail2': () => {
          throw new Error('e2');
        },
        'Query.box': () => ({ a: 'ok' }),
      },
    });
    assert.equal(Symbol.asyncIterator in result, false, 'Pre-initial limit must not open stream');
    assert.ok(result.errors?.some(e => e.extensions?.code === 'OPERATION_LIMIT_EXCEEDED'));
    observe('preLimit', true);
    return;
  }

  const deferPart =
    '... @defer(label: "dA") { a ... @defer(label: "dChild") { child { note } } }';
  const streamPart =
    'items @stream(initialCount: 0, label: "sA") { id ... @defer(label: "sChild") { detail } }';
  const body = streamFirst ? `${streamPart} ${deferPart}` : `${deferPart} ${streamPart}`;
  const queryText = `{ box { ${body} } ... @defer(label: "other") { other { tag } } }`;
  const doc = api.parse(queryText);

  const deferGate = deferredPromise();
  const otherGate = deferredPromise();
  const pullGate = deferredPromise();
  const childGate = deferredPromise();

  let streamPulls = 0;
  let itemResolvers = 0;

  const items = {
    [Symbol.asyncIterator]() {
      return {
        next() {
          streamPulls++;
          if (streamPulls === 1) return pullGate.promise;
          return Promise.resolve({ done: true, value: undefined });
        },
        async return() {
          return { done: true, value: undefined };
        },
      };
    },
  };

  if (deadline) {
    let now = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const runner = api.createRunner({
        schema,
        security: { deadlines: { queryMs: 10 }, maskErrors: false },
        plainResolvers: {
          'Query.box': () => ({ items }),
          'Query.other': () => ({ tag: 'ok' }),
          'Box.a': () => {
            now = 25;
            return deferOutcome === 'fail' ? null : 'ok';
          },
          'Box.child': () => ({ note: 'n' }),
          'Item.id': item => {
            itemResolvers++;
            return item.id;
          },
          'Item.detail': () => 'detail',
          'Other.tag': () => otherGate.promise,
        },
      });
      const handle = createFetchHandler(runner);
      const req = new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ query: queryText }),
      });
      const responsePromise = handle(req);
      await turn();
      if (streamOutcome === 'bufEmptyEnd') pullGate.resolve({ done: true, value: undefined });
      else if (streamOutcome === 'bufSourceErr') pullGate.reject(new Error('stream source err'));
      else if (streamOutcome === 'bufItemWithChild') pullGate.resolve({ done: false, value: { id: 1 } });
      else pullGate.resolve({ done: false, value: null });
      otherGate.resolve('ok');
      const response = await responsePromise;
      const frames = parseSseFrames(await response.text());
      assert.ok(frames.length >= 1);
      assert.equal(frames.at(-1).hasNext, false);
      const allErrors = frames.flatMap(f => [
        ...(f.errors ?? []),
        ...(f.incremental ?? []).flatMap(p => p.errors ?? []),
        ...(f.completed ?? []).flatMap(c => c.errors ?? []),
      ]);
      assert.ok(allErrors.some(e => e.extensions?.code === 'OPERATION_TIMEOUT'));
      observe('timedOut', true);
    } finally {
      spy.mockRestore();
      otherGate.resolve('ok');
      pullGate.resolve({ done: true, value: undefined });
      await turn();
    }
    return;
  }

  vi.useFakeTimers();
  try {
    const stream = await api.executeIncrementally(
      {
        schema,
        document: doc,
        ...(kind === 'postLimit' ? { maxFieldErrors: 1 } : {}),
        root: { box: { items }, other: { tag: 'ok' } },
        plainResolvers: {
          'Box.a': () => {
            if (syncDeferFail) return null;
            if (kind === 'postLimit') throw new Error('post-limit-1');
            return deferGate.promise;
          },
          'Box.child': () => childGate.promise,
          'Item.id': item => {
            itemResolvers++;
            return item.id;
          },
          'Item.detail': () => 'detail',
          'Other.tag': () => otherGate.promise,
        },
      },
      {
        ...(useFlush ? { flushWindowMs: 5 } : {}),
      },
    );

    assert.ok(Symbol.asyncIterator in stream, 'Expected async incremental stream');
    const initial = await stream.next();
    assert.equal(initial.done, false);
    assert.equal(initial.value.hasNext, true);

    if (returnEarly) {
      await stream.return?.();
      observe('returned', true);
      return;
    }

    if (syncDeferFail) {
      // NOTE(@kitten): Sync failing defer settles inside pump(), avoiding flushWindowMs while suppressing the sibling stream.
      const nextRead = stream.next();
      await Promise.resolve();
      assert.equal(streamPulls, 0, 'Sync failing defer must suppress sibling stream pull');
      assert.equal(vi.getTimerCount(), 0, 'Sync failing defer must not arm flushWindowMs timer');
      const firstSubsequent = await nextRead;
      assert.equal(firstSubsequent.done, false);
      otherGate.resolve('ok');
      let step = await stream.next();
      while (!step.done) step = await stream.next();
      assert.equal(streamPulls, 0);
      assert.equal(itemResolvers, 0);

      // NOTE(@kitten): Sync succeeding defer with a pending sibling arms flushWindowMs inside pump().
      const siblingGate = deferredPromise();
      const syncStream = await api.executeIncrementally(
        {
          schema,
          document: api.parse('{ box { ... @defer { a } } other { ... @defer { tag } } }'),
          root: { box: {}, other: {} },
          plainResolvers: {
            'Box.a': () => 'sync-ok',
            'Other.tag': () => siblingGate.promise,
          },
        },
        { flushWindowMs: 5 },
      );
      await syncStream.next();
      const pendingFlush = syncStream.next();
      await Promise.resolve();
      assert.equal(vi.getTimerCount(), 1, 'Sync succeeding defer must arm flushWindowMs in pump()');
      vi.advanceTimersByTime(5);
      const flushed = await pendingFlush;
      assert.equal(flushed.done, false);
      siblingGate.resolve('done');
      let rest = await syncStream.next();
      while (!rest.done) rest = await syncStream.next();
      observe('syncDeferPrune', true);
      return;
    }

    const frames = [initial.value];
    const readLoop = (async () => {
      for (;;) {
        const res = await stream.next();
        if (res.done) break;
        frames.push(res.value);
      }
    })();

    await Promise.resolve();
    await Promise.resolve();

    if (kind === 'postLimit') {
      pullGate.resolve({ done: false, value: null });
      otherGate.resolve('ok');
      childGate.resolve({ note: 'n' });
      if (useFlush) vi.advanceTimersByTime(10);
      await readLoop;
      assert.equal(frames.at(-1).hasNext, false);
      observe('postLimit', frames.length > 1);
      return;
    }

    if (deferOutcome === 'fail') deferGate.resolve(null);
    else deferGate.resolve('ok');

    if (streamOutcome === 'bufEmptyEnd') pullGate.resolve({ done: true, value: undefined });
    else if (streamOutcome === 'bufSourceErr') pullGate.reject(new Error('stream source err'));
    else if (streamOutcome === 'bufItemWithChild') pullGate.resolve({ done: false, value: { id: 1 } });
    else pullGate.resolve({ done: false, value: null });

    otherGate.resolve('ok');
    childGate.resolve({ note: 'n' });
    if (useFlush) vi.advanceTimersByTime(10);
    await readLoop;
    assert.equal(frames.at(-1).hasNext, false);
    observe('published', true);
  } finally {
    deferGate.resolve('ok');
    otherGate.resolve('ok');
    pullGate.resolve({ done: true, value: undefined });
    childGate.resolve({ note: 'n' });
    vi.useRealTimers();
    await turn();
  }
}
