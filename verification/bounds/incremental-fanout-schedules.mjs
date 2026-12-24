// @ref LLP 0004#model-derived-schedules
// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createGraphQL } from '@gqqql/runtime';
import { deferredPromise } from '../helpers/deferred';

const api = createGraphQL({ features: { incrementalDelivery: true } });
const schema = api.schemaFromSDL(`
  type Query { a: Int b: Int! c: Int rows: [Row] }
  type Row { id: Int value: Int! detail: Int }
`);
const documents = {
  nested: api.parse('{ rows { id } ... @defer(label:"A") { rows { value ... @defer(label:"N") { detail } } } }'),
  list: api.parse('{ rows { id } ... @defer(label:"A") { rows { value } } }'),
  shared: api.parse('{ ... @defer(label:"A") { a b } ... @defer(label:"B") { b c } }'),
};

async function nested({ cap, actions, notices }, observe) {
  const parent = deferredPromise();
  const child = deferredPromise();
  const calls = [];
  const root = { rows: [{
    id: 0,
    value() { calls.push('a'); return cap ? parent.promise : 1; },
    detail() { calls.push('n'); return cap >= 2 ? child.promise : 2; },
  }] };
  const result = await api.executeIncrementally({schema, document: documents.nested, root}, {maxPending: cap});
  observe('admitted', ['nested', cap]);
  if (!cap) {
    assert.deepEqual(Object.entries(result.data.rows[0]), [['id',0],['value',1],['detail',2]]);
    return;
  }
  try {
    const initial = (await result.next()).value;
    assert.deepEqual(initial.pending, [{ id:'0', label:'A', path:[] }]);
    assert.deepEqual(calls, []);
    let read;
    let published = 0;
    for (const action of actions) {
      if (action === 'Demand') {
        read = result.next();
        await turn();
        assert.deepEqual(calls, published || cap === 1 ? ['a','n'] : ['a']);
      } else if (action === 'Publish') {
        if (!published) parent.resolve(1);
        else child.resolve(2);
        const frame = (await read).value;
        read = undefined;
        const next = notices[published];
        assert.deepEqual((frame.pending ?? []).map(entry => entry.label), next);
        if (next.length) {
          assert.deepEqual(frame.pending, [{id:'1', label:'N', path:['rows',0]}]);
          assert.deepEqual(calls, ['a']);
        }
        assert.deepEqual(frame.completed, [{id:String(published)}]);
        assert.equal(frame.hasNext, !!next.length);
        assert.equal(frame.incremental.length, 1);
        const [patch] = frame.incremental;
        assert.equal(patch.id, String(published));
        assert.deepEqual(patch.subPath, published ? undefined : ['rows',0]);
        assert.deepEqual(Object.entries(patch.data), published ? [['detail',2]] :
          cap === 1 ? [['value',1],['detail',2]] : [['value',1]]);
        observe(next.length ? 'partial' : 'finished', published++);
      } else if (action === 'Discard') {
        await result.return();
        if (read) assert.equal((await read).done, true);
        observe('cancelled', published);
      }
    }
    assert.equal((await result.next()).done, true);
  } finally {
    await result.return?.();
    parent.resolve(1);
    child.resolve(2);
  }
}

export const incrementalFanout = {
  states: ['admitted', 'partial', 'failed', 'cancelled', 'finished'],
  async run(_, plan, delays, observe) {
    const { shape, cap, jobs, ids, steps, demand, discard } = plan;
    if (shape === 'nested') return nested(plan, observe);
    const list = shape === 'list';
    const keys = list ? ['a', 'c'] : ['a', 'b', 'c'];
    const gates = new Map(jobs.map(key => [key, deferredPromise()]));
    const calls = [];
    const resolve = key => () => {
      calls.push(key);
      return gates.get(key)?.promise ?? key.charCodeAt(0);
    };
    const root = list
      ? { rows: keys.map((key, id) => ({ id, value: resolve(key) })) }
      : Object.fromEntries(keys.map(key => [key, resolve(key)]));
    const result = await api.executeIncrementally(
      { schema, document: documents[shape], root }, { maxPending: cap },
    );
    const stream = 'next' in result ? result : undefined;
    try {
      const first = stream ? (await stream.next()).value : result;
      assert.equal(first.errors, undefined);
      const names = new Map((first.pending ?? []).map(notice => {
        assert.deepEqual(notice.path, []);
        return [notice.id, notice.label];
      }));
      assert.deepEqual([...names.values()].sort(), ids);
      const immediate = keys.filter(key => !jobs.includes(key));
      assert.deepEqual(calls.slice().sort(), immediate);
      if (list) {
        assert.deepEqual(first.data.rows.map(row => Object.keys(row)),
          keys.map(key => jobs.includes(key) ? ['id'] : ['id', 'value']));
      } else assert.deepEqual(Object.keys(first.data), immediate);
      observe('admitted', [shape, cap, jobs, ids]);
      if (!jobs.length) {
        assert.equal(stream, undefined);
        return;
      }
      let read;
      if (demand) {
        read = stream.next();
        await turn();
        assert.deepEqual(calls.slice().sort(), keys);
      }
      for (const { job, batch, fail, completed, errors, more } of steps) {
        if (delays[0]) await turn();
        for (const key of batch) gates.get(key).resolve(fail ? null : key.charCodeAt(0));
        if (fail) observe('failed', [shape, errors]);
        if (fail && !completed.length) {
          await turn();
          continue;
        }
        const frame = (await read).value;
        assert.equal(frame.hasNext, more);
        assert.deepEqual((frame.completed ?? []).map(entry => names.get(entry.id)).sort(), completed);
        for (const entry of frame.completed ?? []) {
          const expected = errors.includes(names.get(entry.id));
          assert.deepEqual(entry.errors?.map(e => e.path), expected ? [list ? ['rows', 0, 'value'] : ['b']] : undefined);
        }
        if (fail) assert.equal(frame.incremental, undefined);
        else {
          assert.equal(frame.incremental.length, batch.length);
          for (const [index, patch] of frame.incremental.entries()) {
            const key = batch[index];
            assert.equal(names.get(patch.id), !list && key === 'c' ? 'B' : 'A');
            assert.deepEqual(patch.subPath, list ? ['rows', keys.indexOf(key)] : undefined);
            assert.deepEqual(Object.entries(patch.data), [[list ? 'value' : key, key.charCodeAt(0)]]);
          }
        }
        if (more) observe('partial', job);
        read = more ? stream.next() : undefined;
      }
      if (discard) {
        await stream.return();
        if (read) assert.equal((await read).done, true);
        observe('cancelled', jobs);
      } else observe('finished', ids);
      assert.equal((await stream.next()).done, true);
      assert.deepEqual(calls.sort(), demand ? keys : immediate);
    } finally {
      await stream?.return();
      for (const gate of gates.values()) gate.resolve(0);
    }
  },
};
