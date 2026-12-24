// @ref LLP 0004#model-derived-schedules
// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { ExecutionDeadline, operationDeadline } from '@gqqql/execution/internal';
import { createGraphQL } from '@gqqql/runtime';
import { vi } from 'vitest';
import { deferredPromise } from '../helpers/deferred';

const api = createGraphQL({ features: { incrementalDelivery: true } });
const schema = api.schemaFromSDL(`
  type Query { rows: [Row] }
  type Row { a: Int b: Int c: Int d: Int author: Row list: [Row] }
`);
const selections = {
  bridge: 'a ... @defer(label:"left") {a ... @defer(if:false) {b}} ... @defer {b c}',
  scalar: 'a ... @defer(label:"left") {a b} end:c',
  child: 'author {a} ... @defer(label:"left") {author {a b}}',
  list: 'list {a} ... @defer(label:"left") {list {b}}',
};

async function expire({ cap, errors }, observe) {
  const schema = api.schemaFromSDL(`
    scalar Tag
    directive @defer(if: Boolean! = true, label: String, extra: Tag) on FRAGMENT_SPREAD | INLINE_FRAGMENT
    type Query { a: Int b: Int c: Int d: Int }
  `);
  const deadline = new ExecutionDeadline(undefined, Infinity);
  let hooks = 0;
  const result = await api.executeIncrementally({
    schema, validate: false, [operationDeadline]: deadline,
    document: api.parse('{ ... @defer {c} a ... @defer {a ... @defer(extra:"x") {b}} ... @defer {d} }'),
    scalars: new Map([['Tag', { coerceLiteral() {
      hooks++;
      deadline.expire();
      return 'x';
    } }]]),
  }, { maxPending: cap });
  assert.equal(hooks, 1);
  assert.equal('next' in result, false);
  assert.deepEqual(Object.keys(result.data), errors);
  assert.deepEqual(result.errors.map(e => [e.path, e.extensions.code]),
    errors.map(key => [[key], 'OPERATION_TIMEOUT']));
  observe('expired', errors);
}

export const incrementalOverlap = {
  states: ['initial', 'cancelled', 'bufferedDiscard', 'partial', 'delivered', 'expired'],
  async run(_, plan, delays, observe) {
    const { shape, cap, initial, jobs, steps, order, delivered } = plan;
    if (shape === 'expiry') return expire(plan, observe);
    const calls = [];
    const gates = new Map(jobs.map(job => [job, deferredPromise()]));
    const field = (key, job) => () => {
      calls.push(key);
      return gates.get(job)?.promise ?? key.charCodeAt(0);
    };
    const leaf = { a: field('a'), b: field('b', 'left'), c: shape === 'bridge' ? field('c') : 3,
      d: field('d', 'tail') };
    const rows = shape === 'rows'
      ? [{ a: field('x'), b: field('d', 'tail'), c: 3 }, leaf]
      : [{ ...leaf, author: leaf, list: [leaf] }];
    const body = shape === 'rows' ? selections.scalar : '... @defer(label:"tail") {d} ' + selections[shape];
    const document = shape === 'repeat'
      ? api.parse(`{rows {author {...F @defer a ...F} ... @defer(label:"left") {author {a ...F b}}}}
          fragment F on Row {... @defer(label:"tail") {d}}`)
      : api.parse('{rows {' + body + '}}');
    const flush = steps.some(step => step.buffered || step.publish?.length > 1);
    if (flush) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let stream;
    try {
      const result = await api.executeIncrementally(
        { schema, document, root: { rows } },
        { maxPending: cap, flushWindowMs: flush ? 100 : undefined },
      );
      stream = 'next' in result ? result : undefined;
      const first = stream ? (await stream.next()).value : result;
      assert.equal(first.errors, undefined);
      const notices = new Map();
      for (const notice of first.pending ?? []) {
        const job = shape === 'rows' && notice.path[1] === 0 ? 'tail' : notice.label;
        assert.equal(notice.label, shape === 'rows' ? 'left' : job);
        const path = ['rows', shape === 'rows' && job === 'left' ? 1 : 0];
        if (shape === 'repeat' && job === 'tail') path.push('author');
        assert.deepEqual(notice.path, path);
        notices.set(notice.id, job);
      }
      assert.deepEqual([...notices.values()].sort(), jobs);
      if (order.length) {
        assert.deepEqual(first.data.rows.map(row => Object.keys(shape === 'repeat' ? row.author : row)), order);
        if (shape === 'repeat') assert.deepEqual(calls, order[0]);
      }
      if (delays[0]) await turn();
      assert.deepEqual(calls.slice().sort(), initial);
      observe('initial', [shape, cap, initial]);
      if (!stream) return;
      const keys = [];
      let read;
      for (const step of steps) {
        if (step.action === 'Demand') {
          read = stream.next();
          await turn();
          assert.deepEqual(calls.slice().sort(), [...initial, ...jobs.map(j => j === 'tail' ? 'd' : 'b')].sort());
        } else if (step.settle) {
          gates.get(step.settle).resolve(step.settle === 'tail' ? 100 : 98);
          await turn();
        } else if (step.action === 'Discard') {
          if (step.buffered) assert.equal(vi.getTimerCount(), 1);
          await stream.return();
          if (read) assert.equal((await read).done, true);
          assert.equal((await stream.next()).done, true);
          if (step.buffered) {
            assert.equal(vi.getTimerCount(), 0);
            observe('bufferedDiscard', jobs);
          }
          if (!read && !keys.length) assert.deepEqual(calls.slice().sort(), initial);
          observe('cancelled', jobs);
        } else {
          const frame = (await read).value;
          read = undefined;
          assert.deepEqual(frame.completed.map(c => notices.get(c.id)).sort(), step.publish);
          assert.deepEqual(frame.incremental.map(p => notices.get(p.id)).sort(), step.publish);
          for (const patch of frame.incremental) {
            const job = notices.get(patch.id);
            assert.deepEqual(patch.subPath, shape === 'list' && job === 'left' ? ['list', 0] : (shape === 'child' || shape === 'repeat') && job === 'left' ? ['author'] : undefined);
            const key = job === 'tail' ? 'd' : 'b';
            assert.deepEqual(Object.entries(patch.data), [[shape === 'rows' ? 'b' : key, key.charCodeAt(0)]]);
            keys.push(key);
          }
          assert.equal(frame.hasNext, keys.length < jobs.length);
          if (frame.hasNext) {
            observe('partial', step.publish);
            read = stream.next();
          }
        }
      }
      assert.deepEqual(keys.sort(), delivered);
      if (!plan.discard) observe('delivered', keys);
    } finally {
      for (const gate of gates.values()) gate.resolve(0);
      await stream?.return();
      if (flush) vi.useRealTimers();
    }
  },
};
