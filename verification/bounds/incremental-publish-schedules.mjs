// @ref LLP 0004#model-derived-schedules
// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { ExecutionDeadline, operationDeadline } from '@gqqql/execution/internal';
import { createGraphQL } from '@gqqql/runtime';

function deferredPromise() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export const incrementalPublish = {
  states: [
    'inlinedInitialFail',
    'capOverflowInline',
    'capOverflowLimitErr',
    'slotReusedForStream',
    'coalescedBothOk',
    'coalescedParentFirstPrune',
    'coalescedSiblingFirstPrune',
    'bufferedStreamPruned',
    'deadlineFoldedStaged',
    'deadlineCompleted',
    'published',
  ],
  run(_, plan, delays, observe) {
    const api = createGraphQL({ features: { incrementalDelivery: true } });
    return runIncrementalPublish(api, plan, delays, observe);
  },
};

export function incrementalPublishChoices({ value, out }) {
  if (value.phase === 'done') return [];
  if (value.phase === 'init') {
    return out.filter(
      e =>
        e.action === 'FinishInitial(FALSE)' ||
        (value.cap === 1 && e.action === 'FinishInitial(TRUE)'),
    );
  }
  if (value.deadline) return out.filter(e => e.action === 'CompleteTimedOut');

  if (value.cap === 1) {
    if (value.parentState === 'pending') {
      return out.filter(
        e =>
          e.action === 'SettleParent("ok")' ||
          e.action === 'SettleParent("fail")' ||
          e.action === 'SettleParent("timeout")' ||
          (value.streamBounded && e.action === 'DeadlineExpire'),
      );
    }
    return out.filter(e => e.action === 'PublishSingleParent');
  }

  if (value.parentState === 'pending' && value.siblingState === 'pending') {
    return out.filter(
      e =>
        e.action === 'SettleSibling("ok")' ||
        e.action === 'SettleSibling("fail")' ||
        e.action === 'SettleParent("ok")' ||
        e.action === 'SettleParent("fail")' ||
        (value.streamBounded && e.action === 'SettleParent("timeout")') ||
        (value.cap === 4 && value.streamBounded && e.action === 'DeadlineExpire'),
    );
  }

  if (value.parentState === 'pending' && value.siblingState === 'settledOk') {
    return out.filter(
      e =>
        e.action === 'PublishSingleSibling' ||
        (value.streamBounded && e.action === 'SettleParent("ok")') ||
        (value.cap === 4 && value.streamBounded && e.action === 'SettleParent("fail")'),
    );
  }
  if (value.parentState === 'pending' && value.siblingState === 'settledFail') {
    return out.filter(
      e =>
        e.action === 'PublishSingleSibling' ||
        (value.cap === 4 && e.action === 'SettleParent("ok")') ||
        (value.cap === 2 && value.streamBounded && e.action === 'SettleParent("ok")'),
    );
  }

  if (
    (value.parentState === 'settledOk' || value.parentState === 'settledFail') &&
    (value.siblingState === 'settledOk' || value.siblingState === 'settledFail')
  ) {
    if (value.parentState === 'settledOk' && value.siblingState === 'settledFail') {
      return out.filter(
        e =>
          e.action === 'PublishCoalesced("parentFirst")' ||
          e.action === 'PublishCoalesced("siblingFirst")',
      );
    }
    return out.filter(e => e.action === 'PublishCoalesced("parentFirst")');
  }

  if (value.parentState === 'settledOk' && value.siblingState === 'pending') {
    return out.filter(
      e =>
        e.action === 'PublishSingleParent' ||
        (value.cap === 4 && e.action === 'DeadlineExpire'),
    );
  }
  if (value.parentState === 'settledFail' && value.siblingState === 'pending') {
    return out.filter(e => e.action === 'PublishSingleParent');
  }

  if (value.siblingState === 'published' && value.parentState === 'pending') {
    return out.filter(
      e =>
        e.action === 'SettleParent("ok")' ||
        (value.cap === 2 && value.streamBounded && e.action === 'SettleParent("timeout")'),
    );
  }
  if (value.siblingState === 'published' && value.parentState === 'settledOk') {
    return out.filter(
      e =>
        e.action === 'PublishSingleParent' ||
        (value.cap === 2 && value.streamBounded && e.action === 'DeadlineExpire'),
    );
  }
  if (value.siblingState === 'published' && value.parentState === 'settledFail') {
    return out.filter(e => e.action === 'PublishSingleParent');
  }

  if (value.siblingState === 'pending') {
    return out.filter(
      e => e.action === 'SettleSibling("ok")' || e.action === 'SettleSibling("fail")',
    );
  }
  if (value.siblingState === 'settledFail' || value.siblingState === 'settledOk') {
    return out.filter(e => e.action === 'PublishSingleSibling');
  }

  if (value.streamState === 'pending' && value.childState === 'pending') {
    return out.filter(
      e =>
        e.action === 'BufferStream' ||
        (value.streamBounded && e.action === 'SettleChild("fail")') ||
        (value.streamBounded && e.action === 'DeadlineExpire'),
    );
  }
  if (value.streamState === 'buffered' && value.childState === 'pending') {
    return out.filter(
      e =>
        e.action === 'SettleChild("ok")' ||
        e.action === 'SettleChild("fail")',
    );
  }
  if (value.streamState === 'pending') {
    return out.filter(e => e.action === 'BufferStream');
  }
  if (value.childState === 'pending') {
    return out.filter(e => e.action === 'SettleChild("ok")');
  }
  return out.filter(e => e.action === 'PublishChildren');
}

export function incrementalPublishPlan(path) {
  const end = path.at(-1).to.value;
  const actions = path.map(e => e.action);
  return {
    cap: end.cap,
    streamBounded: end.streamBounded,
    actions,
    expect: {
      streamOpened: end.streamOpened,
      parentState: end.parentState,
      siblingState: end.siblingState,
      childState: end.childState,
      streamState: end.streamState,
      announced: [...end.announced.elements].sort(),
      boxInvalidated: end.boxInvalidated,
      wireParentPatch: end.wireParentPatch,
      hadStagedOnTimeout: end.hadStagedOnTimeout,
      wireChildrenFolded: end.wireChildrenFolded,
      wireTimedOut: end.wireTimedOut,
    },
  };
}

function collectErrors(frames) {
  return frames.flatMap(frame => [
    ...(frame.errors ?? []),
    ...(frame.incremental ?? []).flatMap(p => p.errors ?? []),
    ...(frame.completed ?? []).flatMap(c => c.errors ?? []),
  ]);
}

function collectPendingLabels(frames) {
  return frames.flatMap(frame => (frame.pending ?? []).map(p => p.label));
}

function verifyWireContract(frames, cap, expect, cursorClosed) {
  assert.ok(frames.length >= 1, 'Expected at least initial payload');
  assert.equal(frames.at(-1).hasNext, false, 'Final payload must have hasNext: false');

  const active = new Map();
  const everAnnounced = new Set();
  for (const frame of frames) {
    for (const p of frame.pending ?? []) {
      assert.equal(active.has(p.id), false, `Duplicate pending id ${p.id}`);
      active.set(p.id, p);
      if (p.label) everAnnounced.add(p.label);
    }
    assert.ok(
      active.size <= cap,
      `Active pending count ${active.size} exceeded maxPendingIncremental cap ${cap}`,
    );
    for (const c of frame.completed ?? []) {
      assert.ok(active.has(c.id), `Completed unknown or already-completed id ${c.id}`);
      active.delete(c.id);
    }
  }
  assert.equal(active.size, 0, 'All announced pending IDs must complete');

  const labelMap = {
    parent: 'parent',
    sibling: 'sibling',
    child: 'child',
    stream: 'nestedStream',
  };
  const expectedLabels = expect.announced.map(name => labelMap[name]).sort();
  assert.deepEqual(
    [...everAnnounced].sort(),
    expectedLabels,
    `Announced labels mismatch: got ${[...everAnnounced].sort()} expected ${expectedLabels}`,
  );

  assert.equal(cursorClosed, true, 'Nested stream cursor must be closed at delivery end');

  if (expect.streamState === 'limitErr') {
    const errors = collectErrors(frames);
    assert.ok(
      errors.some(e => e.extensions?.code === 'OPERATION_LIMIT_EXCEEDED'),
      'Unbounded stream overflow must report OPERATION_LIMIT_EXCEEDED',
    );
  }
  if (expect.wireTimedOut) {
    const errors = collectErrors(frames);
    assert.ok(
      errors.some(e => e.extensions?.code === 'OPERATION_TIMEOUT'),
      'Deadline timeout must report OPERATION_TIMEOUT',
    );
  }
}

export async function runIncrementalPublish(api, plan, delays, observe) {
  const { cap, streamBounded, actions, expect } = plan;

  const schema = api.schemaFromSDL(`
    type Query {
      box: Box
    }
    type Box {
      a: String!
      slow: String
      sub: Sub
      req: String!
    }
    type Sub {
      items: [Item]
      childObj: ChildObj!
    }
    type ChildObj {
      c: String!
    }
    type Item {
      v: String!
    }
  `);

  const queryText = `{
    box {
      ... @defer(label: "parent") {
        a
        slow
        sub {
          items @stream(initialCount: 0, label: "nestedStream") {
            v
          }
          childObj {
            ... @defer(label: "child") {
              c
            }
          }
        }
      }
      ... @defer(label: "sibling") {
        req
      }
    }
  }`;
  const document = api.parse(queryText);

  const inlineSiblingFail = actions.includes('FinishInitial(TRUE)');
  const parentOutcome = actions.includes('SettleParent("fail")')
    ? 'fail'
    : actions.includes('SettleParent("timeout")')
      ? 'timeout'
      : actions.includes('SettleParent("ok")')
        ? 'ok'
        : 'none';
  const siblingOutcome = actions.includes('SettleSibling("fail")')
    ? 'fail'
    : actions.includes('SettleSibling("ok")')
      ? 'ok'
      : 'none';
  const childOutcome = actions.includes('SettleChild("fail")')
    ? 'fail'
    : actions.includes('SettleChild("ok")')
      ? 'ok'
      : 'none';

  const parentAGate = deferredPromise();
  const parentSlowGate = deferredPromise();
  const subGate = deferredPromise();
  const siblingGate = deferredPromise();
  const childGate = deferredPromise();
  const itemVGate = deferredPromise();
  const streamPull0Gate = deferredPromise();
  const streamPull1Gate = deferredPromise();

  let cursorClosed = true;
  let streamPulls = 0;
  let childResolverCalls = 0;

  const makeItems = () => {
    if (streamBounded) {
      return [{ v: 'item-0' }];
    }
    return {
      [Symbol.asyncIterator]() {
        cursorClosed = false;
        return {
          next() {
            streamPulls++;
            if (streamPulls === 1) return streamPull0Gate.promise;
            if (streamPulls === 2) {
              return streamPull1Gate.promise.then(res => {
                if (res.done) cursorClosed = true;
                return res;
              });
            }
            cursorClosed = true;
            return Promise.resolve({ done: true, value: undefined });
          },
          async return() {
            cursorClosed = true;
            return { done: true, value: undefined };
          },
        };
      },
    };
  };

  const deadline = new ExecutionDeadline(undefined, Infinity);
  void deadline.signal;

  const isCoalesced = actions.some(a => a.startsWith('PublishCoalesced('));
  const coalescedOrder = actions.includes('PublishCoalesced("siblingFirst")')
    ? 'siblingFirst'
    : actions.includes('PublishCoalesced("parentFirst")')
      ? 'parentFirst'
      : null;
  const deadlineWhileParentSettled =
    actions.includes('DeadlineExpire') &&
    actions.indexOf('DeadlineExpire') > actions.indexOf('SettleParent("ok")') &&
    !actions.includes('PublishSingleParent');
  const bufferedThenChildFail =
    actions.includes('BufferStream') &&
    actions.includes('SettleChild("fail")');

  const useFlushWindow =
    (isCoalesced && coalescedOrder === 'parentFirst') ||
    deadlineWhileParentSettled;

  try {
    const request = Object.assign(
      {
        schema,
        document,
        root: { box: {} },
        plainResolvers: {
          'Box.a': () => parentAGate.promise,
          'Box.slow': () => parentSlowGate.promise,
          'Box.sub': () => subGate.promise,
          'Box.req': () => {
            if (cap === 1) return inlineSiblingFail ? null : 'req-ok';
            return siblingGate.promise;
          },
          'Sub.items': () => makeItems(),
          'Sub.childObj': () => ({}),
          'ChildObj.c': () => {
            childResolverCalls++;
            if (expect.childState === 'inlined') return 'c-inlined';
            return childGate.promise;
          },
          'Item.v': item => (bufferedThenChildFail && streamBounded ? itemVGate.promise : item.v),
        },
      },
      { [operationDeadline]: deadline },
    );

    const execResult = await api.executeIncrementally(request, {
      maxPending: cap,
      ...(useFlushWindow ? { flushWindowMs: 50 } : {}),
    });

    if (inlineSiblingFail) {
      assert.equal(
        Symbol.asyncIterator in execResult,
        false,
        'Inlined sibling non-null failure must prune parent and not open stream',
      );
      assert.equal(execResult.data?.box, null);
      assert.ok(execResult.errors?.some(e => e.path?.join('.') === 'box.req'));
      assert.equal(cursorClosed, true);
      observe('inlinedInitialFail', true);
      return;
    }

    assert.ok(Symbol.asyncIterator in execResult, 'Expected async incremental stream');
    const frames = [];
    const initial = await execResult.next();
    assert.equal(initial.done, false);
    assert.equal(initial.value.hasNext, true);
    frames.push(initial.value);

    const drainRemaining = async () => {
      for (;;) {
        const step = await execResult.next();
        if (step.done) break;
        frames.push(step.value);
      }
    };

    const resolveParent = outcome => {
      if (outcome === 'fail') {
        parentAGate.resolve(null);
        parentSlowGate.resolve('slow-ok');
        subGate.resolve({});
      } else {
        parentAGate.resolve('a-ok');
        parentSlowGate.resolve('slow-ok');
        subGate.resolve({});
      }
    };

    const resolveSibling = outcome => {
      siblingGate.resolve(outcome === 'fail' ? null : 'req-ok');
    };

    const finishChildren = async () => {
      if (actions.includes('DeadlineExpire')) {
        const nextRead = execResult.next();
        await turn();
        deadline.expire();
        const timed = await nextRead;
        if (!timed.done) frames.push(timed.value);
        await drainRemaining();
        return;
      }
      if (bufferedThenChildFail) {
        const nextRead = execResult.next();
        await turn();
        childGate.resolve(null);
        itemVGate.resolve('item-0');
        streamPull0Gate.resolve({ done: false, value: { v: 'item-0' } });
        const step = await nextRead;
        if (!step.done) frames.push(step.value);
        await drainRemaining();
        return;
      }
      if (childOutcome === 'fail') {
        const nextRead = execResult.next();
        await turn();
        childGate.resolve(null);
        const step = await nextRead;
        if (!step.done) frames.push(step.value);
        await drainRemaining();
        return;
      }
      childGate.resolve('c-ok');
      streamPull0Gate.resolve({ done: false, value: { v: 'item-0' } });
      streamPull1Gate.resolve({ done: true, value: undefined });
      await drainRemaining();
    };

    if (cap === 1) {
      const read = execResult.next();
      if (delays[0]) await turn();
      await turn();
      if (parentOutcome === 'none' && actions.includes('DeadlineExpire')) {
        deadline.expire();
      } else if (parentOutcome === 'timeout') {
        parentAGate.resolve('a-ok');
        subGate.resolve({});
        await turn();
        deadline.expire();
      } else {
        resolveParent(parentOutcome);
      }
      const next = await read;
      assert.equal(next.done, false);
      frames.push(next.value);
      await drainRemaining();
      verifyWireContract(frames, cap, expect, cursorClosed);
      if (expect.wireTimedOut) {
        observe('deadlineCompleted', { cap, parentOutcome });
      } else if (expect.streamState === 'limitErr') {
        observe('capOverflowLimitErr', { cap, streamBounded });
      } else if (expect.childState === 'inlined') {
        assert.equal(frames[1].incremental?.[0]?.data?.sub?.childObj?.c, 'c-inlined');
        if (expect.streamState === 'inlined') {
          assert.deepEqual(
            JSON.parse(JSON.stringify(frames[1].incremental?.[0]?.data?.sub?.items)),
            [{ v: 'item-0' }],
          );
        }
        observe('capOverflowInline', { cap, streamBounded });
      } else {
        observe('published', { cap, parentOutcome });
      }
      return;
    }

    const siblingIdx = actions.indexOf('PublishSingleSibling');
    const parentSettleIdx = actions.findIndex(a => a.startsWith('SettleParent('));
    const siblingPublishedBeforeParentSettles =
      siblingIdx >= 0 && parentSettleIdx >= 0 && siblingIdx < parentSettleIdx;

    if (siblingPublishedBeforeParentSettles) {
      const read1 = execResult.next();
      await turn();
      resolveSibling('ok');
      const p1 = await read1;
      assert.equal(p1.done, false);
      frames.push(p1.value);
      assert.equal(p1.value.hasNext, true);

      if (deadlineWhileParentSettled) {
        resolveParent('ok');
        await turn();
        deadline.expire();
        const p2 = await execResult.next();
        assert.equal(p2.done, false);
        frames.push(p2.value);
        await drainRemaining();
      } else {
        const read2 = execResult.next();
        await turn();
        if (parentOutcome === 'timeout') {
          parentAGate.resolve('a-ok');
          subGate.resolve({});
          await turn();
          deadline.expire();
        } else {
          resolveParent(parentOutcome);
        }
        const p2 = await read2;
        assert.equal(p2.done, false);
        frames.push(p2.value);
        if (p2.value.hasNext) {
          await finishChildren();
        } else {
          await drainRemaining();
        }
      }

      verifyWireContract(frames, cap, expect, cursorClosed);
      if (expect.wireTimedOut && expect.hadStagedOnTimeout) {
        assert.equal(
          collectPendingLabels(frames).includes('nestedStream'),
          false,
          'Staged stream must be folded on timeout, not announced',
        );
        observe('deadlineFoldedStaged', { cap, streamBounded });
      } else if (cap === 2 && expect.announced.includes('stream')) {
        assert.equal(
          collectPendingLabels(frames).includes('child'),
          false,
          'Overflow child defer under cap = 2 must not be announced',
        );
        observe('slotReusedForStream', { cap, streamBounded });
      } else if (bufferedThenChildFail) {
        observe('bufferedStreamPruned', { cap, streamBounded });
      } else if (expect.wireTimedOut) {
        observe('deadlineCompleted', { cap, streamBounded });
      } else {
        observe('published', { cap, streamBounded });
      }
      return;
    }

    if (isCoalesced) {
      const read1 = execResult.next();
      await turn();
      if (coalescedOrder === 'siblingFirst') {
        parentAGate.resolve('a-ok');
        subGate.resolve({});
        await turn();
        resolveSibling(siblingOutcome);
        parentSlowGate.resolve('slow-ok');
      } else {
        resolveParent(parentOutcome);
        await turn();
        resolveSibling(siblingOutcome);
      }
      const p1 = await read1;
      assert.equal(p1.done, false);
      frames.push(p1.value);

      if (p1.value.hasNext) {
        await finishChildren();
      } else {
        await drainRemaining();
      }

      verifyWireContract(frames, cap, expect, cursorClosed);
      if (parentOutcome === 'ok' && siblingOutcome === 'fail') {
        assert.equal(
          childResolverCalls,
          expect.childState === 'inlined' ? 1 : 0,
          'Pruned staged child resolver must never execute',
        );
        if (coalescedOrder === 'parentFirst') {
          assert.ok(
            frames[1].incremental?.some(p => p.id === '0'),
            'parentFirst coalesced publish preserves parent patch',
          );
          observe('coalescedParentFirstPrune', { cap, streamBounded });
        } else {
          assert.equal(
            frames[1].incremental?.some(p => p.id === '0') ?? false,
            false,
            'siblingFirst coalesced publish must skip parent patch',
          );
          observe('coalescedSiblingFirstPrune', { cap, streamBounded });
        }
      } else if (parentOutcome === 'ok' && siblingOutcome === 'ok') {
        assert.ok(
          frames[1].completed?.some(c => c.id === '0') &&
            frames[1].completed?.some(c => c.id === '1'),
          'Expected parent and sibling to coalesce in one payload',
        );
        if (bufferedThenChildFail) {
          observe('bufferedStreamPruned', { cap, coalesced: true });
        } else if (expect.wireTimedOut) {
          observe('deadlineCompleted', { cap, coalesced: true });
        } else {
          observe('coalescedBothOk', { cap, streamBounded });
        }
      } else {
        observe('published', { cap, parentOutcome, siblingOutcome });
      }
      return;
    }

    if (
      (actions.includes('DeadlineExpire') &&
        !actions.includes('PublishSingleParent') &&
        !actions.includes('PublishSingleSibling')) ||
      parentOutcome === 'timeout'
    ) {
      const read1 = execResult.next();
      await turn();
      if (parentOutcome === 'timeout') {
        parentAGate.resolve('a-ok');
        subGate.resolve({});
        await turn();
        deadline.expire();
      } else if (deadlineWhileParentSettled) {
        resolveParent('ok');
        await turn();
        deadline.expire();
      } else {
        deadline.expire();
      }
      const p1 = await read1;
      assert.equal(p1.done, false);
      frames.push(p1.value);
      await drainRemaining();
      verifyWireContract(frames, cap, expect, cursorClosed);
      if (expect.hadStagedOnTimeout) {
        const parentPatch = frames[1].incremental?.find(p => p.id === '0');
        assert.ok(parentPatch, 'Expected parent patch with folded staged children');
        assert.ok(
          parentPatch.errors?.some(e => e.path?.join('.') === 'box.sub.items.0'),
          'Expected folded nestedStream timeout error on parent patch',
        );
        if (expect.childState === 'folded') {
          assert.equal(
            parentPatch.data?.sub,
            null,
            'Non-null folded child timeout must bubble null to nullable sub boundary',
          );
          assert.ok(
            parentPatch.errors?.some(e => e.path?.join('.') === 'box.sub.childObj.c'),
            'Expected folded child timeout error on parent patch',
          );
        }
        observe('deadlineFoldedStaged', { cap, parentOutcome });
      } else {
        observe('deadlineCompleted', { cap, parentOutcome });
      }
      return;
    }

    if (
      actions.includes('PublishSingleSibling') &&
      siblingOutcome === 'fail' &&
      !actions.includes('PublishSingleParent')
    ) {
      const read1 = execResult.next();
      await turn();
      resolveSibling('fail');
      const p1 = await read1;
      assert.equal(p1.done, false);
      frames.push(p1.value);
      await drainRemaining();
      verifyWireContract(frames, cap, expect, cursorClosed);
      observe('published', { cap, prunedParent: true });
      return;
    }

    if (actions.includes('PublishSingleParent') && parentOutcome === 'fail') {
      const read1 = execResult.next();
      await turn();
      resolveParent('fail');
      const p1 = await read1;
      assert.equal(p1.done, false);
      frames.push(p1.value);
      await drainRemaining();
      verifyWireContract(frames, cap, expect, cursorClosed);
      observe('published', { cap, prunedSibling: true });
      return;
    }

    const read1 = execResult.next();
    await turn();
    resolveParent('ok');
    const p1 = await read1;
    assert.equal(p1.done, false);
    frames.push(p1.value);

    if (!p1.value.hasNext) {
      await drainRemaining();
      verifyWireContract(frames, cap, expect, cursorClosed);
      observe('published', { cap, streamBounded });
      return;
    }

    const read2 = execResult.next();
    await turn();
    resolveSibling(siblingOutcome);
    const p2 = await read2;
    assert.equal(p2.done, false);
    frames.push(p2.value);

    if (p2.value.hasNext) {
      await finishChildren();
    } else {
      await drainRemaining();
    }

    verifyWireContract(frames, cap, expect, cursorClosed);
    if (bufferedThenChildFail) {
      const streamPendingEntry = p1.value.pending?.find(p => p.label === 'nestedStream');
      if (streamPendingEntry) {
        const emittedStreamPatch = frames.some(f =>
          f.incremental?.some(patch => patch.id === streamPendingEntry.id),
        );
        assert.equal(
          emittedStreamPatch,
          false,
          'Pruned buffered nested stream must not emit its buffered item patch',
        );
      }
      observe('bufferedStreamPruned', { cap, streamBounded });
    } else if (expect.wireTimedOut) {
      observe('deadlineCompleted', { cap, afterParentPublish: true });
    } else if (expect.streamState === 'limitErr') {
      observe('capOverflowLimitErr', { cap, streamBounded });
    } else if (expect.childState === 'inlined') {
      observe('capOverflowInline', { cap, streamBounded });
    } else {
      observe('published', { cap, streamBounded });
    }
  } finally {
    parentAGate.resolve('a-ok');
    parentSlowGate.resolve('slow-ok');
    subGate.resolve({});
    siblingGate.resolve('req-ok');
    childGate.resolve('c-ok');
    itemVGate.resolve('item-0');
    streamPull0Gate.resolve({ done: true, value: undefined });
    streamPull1Gate.resolve({ done: true, value: undefined });
    deadline.stop();
    await turn();
  }
}
