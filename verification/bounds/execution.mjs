// @ref LLP 0009#executor
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { vi } from 'vitest';
import { compileLeafResultCoercion } from '@gqqql/values';
import { deferredPromise } from '../helpers/deferred';
import { byNextTurn, pending } from './execution-turn.mjs';

const bindings = ['batch', 'rich', 'plain', 'method'];

export function executionProperties({ api, property }) {
  const schema = api.schemaFromSDL(
    'type Query { rows: [Row] } type Row { gate: Int! value(k: Int): Int }',
  );
  property({
    name: 'execution live columns',
    states: ['cold', 'warm', 'lookups', 'dispatch', 'paths', 'rows'],
    arbitrary: fc.tuple(
      fc.array(fc.boolean(), { minLength: 2, maxLength: 12 }),
      fc.constantFrom(...bindings),
      fc.boolean(),
    ),
    axes: ([live, first, promised]) => ({
      first,
      promised,
      width: live.length <= 2 ? 'pair' : live.length <= 6 ? 'mid' : 'wide',
      alive: live.every(Boolean) ? 'all' : live.some(Boolean) ? 'mixed' : 'none',
    }),
    examples: bindings.flatMap(binding => [
      [[false, false], binding, false],
      [[false, true, false, true], binding, true],
      [[true, true], binding, false],
    ]),
    async predicate([live, first, promised], observe) {
      const document = api.parse('{ rows { gate a:value(k:1) b:value(k:2) } }');
      const ids = live.flatMap((alive, i) => (alive ? [i] : []));
      const next = bindings[(bindings.indexOf(first) + 1) % bindings.length];
      for (const [pass, binding] of [first, next].entries()) {
        const reads = [];
        const calls = [];
        const value = (id, k) => 100 * pass + 20 * k + id;
        function registry(kind, callback) {
          return {
            get 'Row.value'() {
              reads.push(kind);
              return kind === binding ? callback : undefined;
            },
          };
        }
        function single(kind, { id }, { k }) {
          calls.push([kind, k, id]);
          return promised && id === ids[0] ? Promise.resolve(value(id, k)) : value(id, k);
        }
        const rows = live.map((alive, id) => ({
          id,
          gate: alive ? id : null,
          value(args) {
            return single('method', this, args);
          },
        }));
        const result = await byNextTurn(
          api.execute({
            schema,
            document,
            root: { rows },
            batchResolvers: registry('batch', (field, parents) => {
              const { k } = field.args;
              calls.push([
                'batch',
                k,
                parents.map(({ id }) => id),
                parents.map((_, i) => field.path(i)),
              ]);
              const values = parents.map(({ id }) => value(id, k));
              return promised ? Promise.resolve(values) : values;
            }),
            resolvers: registry('rich', (parent, args) => single('rich', parent, args)),
            plainResolvers: registry('plain', (parent, args) => single('plain', parent, args)),
          }),
        );
        observe(pass ? 'warm' : 'cold', { binding, live });
        assert.notEqual(result, pending);
        const keys = ids.length ? ['a', 'b'] : [];
        const expected = bindings.slice(0, Math.min(3, bindings.indexOf(binding) + 1));
        observe('lookups', reads);
        assert.deepEqual(
          reads,
          keys.flatMap(() => expected),
        );
        observe('dispatch', calls);
        assert.deepEqual(
          calls,
          keys.flatMap((key, i) =>
            binding === 'batch'
              ? [['batch', i + 1, ids, ids.map(id => ['rows', id, key])]]
              : ids.map(id => [binding, i + 1, id]),
          ),
        );
        const paths = result.errors?.map(error => error.path) ?? [];
        observe('paths', paths);
        assert.deepEqual(
          paths,
          live.flatMap((alive, i) => (alive ? [] : [['rows', i, 'gate']])),
        );
        const actual = result.data?.rows?.map(row => row && { ...row });
        observe('rows', actual);
        assert.deepEqual(
          actual,
          live.map((alive, i) => (alive ? { gate: i, a: value(i, 1), b: value(i, 2) } : null)),
        );
      }
    },
  });

  // @ref LLP 0009#default-property-scheduling-contract
  property({
    name: 'execution mixed rows',
    states: [
      'calls',
      'subscriptions',
      'blocked',
      'rejected',
      'signals',
      'settled',
      'errors',
      'values',
    ],
    arbitrary: fc.tuple(
      fc.constantFrom(...bindings),
      fc.integer({ min: 2, max: 65 }),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
    ),
    axes: ([binding, width, required, rejectThenable, thenableFirst]) => ({
      binding,
      band: width < 8 ? 'small' : width < 63 ? 'mid' : width <= 64 ? String(width) : '65+',
      required,
      rejectThenable,
      thenableFirst,
    }),
    examples: bindings.flatMap(binding => [
      [binding, 2, false, false, false],
      [binding, 6, true, false, true],
      [binding, 63, false, true, true],
      [binding, 64, true, true, false],
      [binding, 65, true, false, true],
    ]),
    async predicate([binding, width, required, rejectThenable, thenableFirst], observe) {
      const gate = deferredPromise();
      const failed = deferredPromise();
      const calls = [];
      const subscriptions = [];
      const signals = [];
      const field = required ? 'gate' : 'value';
      const thenableId = thenableFirst ? 1 : width;
      const failedId = rejectThenable ? thenableId : thenableFirst ? width : 1;
      const rows = Array.from({ length: width + 2 }, (_, id) => ({
        id,
        [field]() {
          return read(this);
        },
      }));
      const ids = rows.map(row => row.id);
      function read({ id }) {
        calls.push(id);
        if (id === 0 || id > width) return id;
        const work = id === failedId ? failed.promise : gate.promise.then(() => 100 + id);
        if (id !== thenableId) return work;
        return {
          then(resolve, reject) {
            subscriptions.push(id);
            work.then(resolve, reject);
          },
        };
      }
      const coordinate = 'Row.' + field;
      const request = api.execute({
        schema,
        document: api.parse('{ rows { n:' + field + ' } }'),
        root: { rows },
        batchResolvers:
          binding === 'batch' ? { [coordinate]: (_, parents) => parents.map(read) } : undefined,
        resolvers:
          binding === 'rich'
            ? {
                [coordinate]: (parent, _, __, field) => {
                  signals.push(field.signal);
                  return read(parent);
                },
              }
            : undefined,
        plainResolvers: binding === 'plain' ? { [coordinate]: read } : undefined,
      });
      try {
        const before = await byNextTurn(request);
        observe('calls', [...calls]);
        assert.deepEqual(calls, ids);
        observe('subscriptions', [...subscriptions]);
        assert.deepEqual(subscriptions, [thenableId]);
        observe('blocked', before === pending);
        assert.equal(before, pending);
        failed.reject(new Error('row failure'));
        const after = await byNextTurn(request);
        observe('rejected', after === pending);
        assert.equal(after, pending);
        if (binding === 'rich') {
          const aborted = signals.map(signal => signal.aborted);
          observe('signals', aborted);
          assert.deepEqual(
            aborted,
            ids.map(() => false),
          );
        }
        gate.resolve();
        const result = await byNextTurn(request);
        observe('settled', result !== pending);
        assert.notEqual(result, pending);
        assert.deepEqual(calls, ids);
        assert.deepEqual(subscriptions, [thenableId]);
        const errors = result.errors?.map(({ path, message }) => [path, message]);
        observe('errors', errors);
        assert.deepEqual(errors, [[['rows', failedId, 'n'], 'row failure']]);
        const values = result.data?.rows?.map(row => row && { ...row });
        observe('values', values);
        assert.deepEqual(
          values,
          ids.map(id => {
            if (id === failedId) return required ? null : { n: null };
            return { n: id === 0 || id > width ? id : 100 + id };
          }),
        );
      } finally {
        gate.resolve();
        failed.resolve();
      }
    },
  });

  // @ref LLP 0009#executor
  const scalarCases = {
    Int: [
      [-2147483648, -0, 2147483647],
      [-2147483649, 2147483648, 1.5],
    ],
    ID: [
      [-0, 1e21, '01', 42n],
      [1.5, '\ud800', false],
    ],
    String: [
      ['', 'a😀'],
      ['\udc00', 'a\ud800', 1],
    ],
    Float: [
      [-0, 1.5],
      [NaN, Infinity, -Infinity],
    ],
    Boolean: [
      [true, false],
      [0, 1, 'true'],
    ],
  };
  const types = Object.keys(scalarCases);
  const lists = api.schemaFromSDL(
    'type Query { ' + types.map(type => 'list' + type + ':[' + type + ']').join(' ') + ' }',
  );
  property({
    name: 'execution scalar lists',
    states: ['coercion', 'hooks', 'errors', 'output'],
    arbitrary: fc.tuple(
      fc.constantFrom(...types),
      fc.integer({ min: 0, max: 2 }),
      fc.integer({ min: 0, max: 4 }),
      fc.boolean(),
    ),
    axes: ([type, sample, offset, promised]) => ({
      type,
      sample,
      pos: offset === 0 ? 'start' : offset >= 3 ? 'end' : 'mid',
      promised,
    }),
    examples: types.flatMap(type => [
      [type, 0, 0, false],
      [type, 1, 1, true],
      [type, 2, scalarCases[type][0].length, false],
    ]),
    async predicate([type, sample, offset, promised], observe) {
      const [valid, invalid] = scalarCases[type];
      const field = 'list' + type;
      const document = api.parse('{ values:' + field + ' }');
      const index = Math.min(offset, valid.length);
      const input = [...valid];
      input.splice(index, 0, invalid[sample]);
      const output = valid.map(value =>
        type === 'ID' ? (value === 1e21 ? '1000000000000000000000' : String(value)) : value,
      );
      output.splice(index, 0, null);
      const message = 'Expected a result value of type "' + type + '".';
      const calls = [];
      const scalars = new Map([
        [
          type,
          {
            coerceResult() {
              calls.push(type);
              return null;
            },
          },
        ],
      ]);
      const plan = compileLeafResultCoercion(lists.types.get(type), { scalars });
      const results = input.map(value => plan.coerce(value));
      observe('coercion', results);
      assert.deepEqual(
        results,
        output.map((value, i) =>
          i === index ? { ok: false, error: { message } } : { ok: true, value },
        ),
      );
      for (const asyncEntry of [promised, !promised]) {
        const entries = [...input];
        if (asyncEntry) entries[index] = Promise.resolve(entries[index]);
        const result = await byNextTurn(
          api.execute({
            schema: lists,
            document,
            root: { [field]: entries },
            scalars,
          }),
        );
        observe('hooks', [...calls]);
        assert.notEqual(result, pending);
        assert.deepEqual(calls, []);
        const errors = result.errors?.map(({ path, message }) => [path, message]);
        observe('errors', errors);
        assert.deepEqual(errors, [[['values', index], message]]);
        observe('output', result.data?.values);
        assert.deepEqual(result.data?.values, output);
      }
    },
  });

  property({
    name: 'execution batch signals',
    states: ['batch', 'row signals', 'shared signal', 'settled', 'narrowed', 'paths', 'rows'],
    arbitrary: fc.array(fc.boolean(), { minLength: 1, maxLength: 65 }),
    axes: live => ({
      width: live.length === 1 ? '1' : live.length <= 8 ? 'small' : live.length <= 32 ? 'mid' : 'wide',
      alive: live.every(Boolean) ? 'all' : live.some(Boolean) ? 'mixed' : 'none',
      first: live[0],
      last: live.at(-1),
    }),
    examples: [
      [false],
      [true],
      [true, false],
      [false, true],
      Array(64).fill(false),
      Array(33).fill(true),
      [false, ...Array(32).fill(true)],
    ],
    async predicate(live, observe) {
      const gate = deferredPromise();
      const abandoned = deferredPromise();
      const rows = [true, ...live].map((alive, i) => ({ gate: alive ? i : null }));
      const batches = [];
      let shared;
      let signals;
      const request = api.execute({
        schema,
        document: api.parse('{rows{value gate}}'),
        root: { rows },
        batchResolvers: {
          'Row.value': (field, parents) => {
            batches.push(parents.length);
            shared = field.signal;
            signals = parents.map((_, i) => field.signalAt(i));
            return parents.map((_, i) =>
              i === 0 ? 0 : live[i - 1] ? gate.promise : abandoned.promise,
            );
          },
        },
      });
      try {
        const before = await byNextTurn(request);
        observe('batch', batches);
        assert.deepEqual(batches, [rows.length]);
        const aborted = signals.map(signal => signal.aborted);
        observe('row signals', aborted);
        assert.deepEqual(aborted, [false, ...live.map(alive => !alive)]);
        const allDead = !live.includes(true);
        observe('shared signal', shared.aborted);
        assert.equal(shared.aborted, allDead);
        assert.equal(before !== pending, allDead);
        gate.resolve(42);
        const result = await byNextTurn(request);
        observe('settled', result !== pending);
        assert.notEqual(result, pending);
        observe('narrowed', shared.aborted);
        assert.equal(shared.aborted, live.includes(false));
        assert.deepEqual(
          signals.map(signal => signal.aborted),
          aborted,
        );
        const paths = result.errors?.map(error => error.path) ?? [];
        observe('paths', paths);
        assert.deepEqual(
          paths,
          live.flatMap((alive, i) => (alive ? [] : [['rows', i + 1, 'gate']])),
        );
        const actual = result.data?.rows?.map(row => row && { ...row });
        observe('rows', actual);
        assert.deepEqual(actual, [
          { value: 0, gate: 0 },
          ...live.map((alive, i) => (alive ? { value: 42, gate: i + 1 } : null)),
        ]);
      } finally {
        gate.resolve(42);
        abandoned.resolve(0);
      }
    },
  });

  // @ref LLP 0018#execution-and-delivery
  const timed = api.schemaFromSDL('type Query { value(n:Int): Int }');
  property({
    name: 'execution context handoff',
    states: ['caller abort', 'phase', 'error', 'dispatch'],
    arbitrary: fc.tuple(fc.boolean(), fc.integer({ min: -10, max: 10 })),
    examples: [
      [false, 1],
      [true, 0],
    ],
    async predicate([readSignal, n], observe) {
      const controller = new AbortController();
      const calls = [];
      let signal;
      const runner = api.createRunner({
        schema: timed,
        security: { deadlines: { queryMs: 10 }, maskErrors: false },
        createContext(context) {
          calls.push('context');
          if (readSignal) signal = context.signal;
          // NOTE(@kitten): Abort after context adoption and before the runner resumes for input coercion.
          queueMicrotask(() => queueMicrotask(() => controller.abort('caller')));
          return {};
        },
        plainResolvers: {
          'Query.value': () => {
            calls.push('resolve');
            return n;
          },
        },
      });
      vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
      try {
        const request = runner.run(
          { query: 'query($n:Int){value(n:$n)}', variables: { n } },
          { signal: controller.signal },
        );
        const outcome = await byNextTurn(request);
        observe('caller abort', controller.signal.reason);
        assert.equal(controller.signal.reason, 'caller');
        if (readSignal) assert.equal(signal.reason, 'caller');
        observe('phase', outcome.phase);
        assert.equal(outcome.phase, 'execution');
        const { data, errors } = outcome.result;
        const messages = errors?.map(error => error.message);
        observe('error', messages);
        assert.equal(data, null);
        assert.deepEqual(messages, ['Execution was aborted.']);
        observe('dispatch', calls);
        assert.deepEqual(calls, ['context']);
      } finally {
        vi.useRealTimers();
      }
    },
  });
}
