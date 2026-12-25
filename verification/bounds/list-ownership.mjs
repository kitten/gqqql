// @ref LLP 0009#discarded-resolver-values
// @ref LLP 0010#scope
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { MappedList } from '@gqqql/execution/internal';
import { createGraphQL } from '@gqqql/runtime';
import { matrix } from '../harness/property.mjs';
import { deferredPromise } from '../helpers/deferred';
import { beforeNextTurn } from './schedule-helpers.mjs';

export function listOwnershipProperties({ property }) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL('type Query { list: [Int] nested: [[Int]] }');
  const list = api.parse('{ list }');
  const nested = api.parse('{ nested }');
  const streamed = api.parse('{ nested @stream }');
  const invalid = api.parse('{ list @stream(initialCount: -1) }');
  const cases = matrix({
    boundary: [
      'abort',
      'inspection',
      'setup',
      'iterator',
      'done',
      'unread',
      'wrapper',
      'pull',
      'alias',
      'mapped',
      'mapped stream',
    ],
    shape: ['cursor', 'array', 'factory'],
  });

  property({
    name: 'execution discarded list ownership',
    states: ['discard', 'acquired', 'closed', 'settled'],
    examples: cases.examples.map(input => ({ ...input, depth: 0 })),
    arbitrary: fc
      .tuple(cases.arbitrary, fc.integer({ min: 0, max: 4 }))
      .map(([input, depth]) => ({ ...input, depth })),
    axes: input => input,
    async predicate({ boundary, shape, depth }, observe) {
      const calls = { acquired: 0, pulls: 0, returns: 0 };
      const cursor = {
        [Symbol.asyncIterator]() {
          calls.acquired++;
          return this;
        },
        next() {
          calls.pulls++;
          return { done: true };
        },
        return() {
          calls.returns++;
          return { done: true };
        },
      };
      const methods =
        shape === 'factory'
          ? {
              [Symbol.asyncIterator]() {
                calls.acquired++;
                return cursor;
              },
            }
          : cursor;
      const value = shape === 'array' ? [] : {};
      let owner = value;
      for (let i = 0; i < depth; i++) {
        const parent = Object.create(Object.getPrototypeOf(owner));
        Object.setPrototypeOf(owner, parent);
        owner = parent;
      }
      Object.assign(owner, methods);
      const late = deferredPromise();
      const alias = boundary === 'alias';
      observe('discard', { boundary, shape, depth });
      let adaptations = 0;
      const mapped = entries =>
        new MappedList(entries, entry => {
          adaptations++;
          return entry;
        });
      if (boundary === 'abort' || boundary === 'mapped') {
        const controller = new AbortController();
        const result = api.execute({
          schema,
          document: boundary === 'mapped' ? nested : list,
          root: { list: late.promise, nested: late.promise },
          signal: controller.signal,
        });
        controller.abort();
        const outcome = await beforeNextTurn(result, 'Abort waited on a cursor');
        assert.equal(outcome.errors[0].message, 'Execution was aborted.');
        late.resolve(boundary === 'mapped' ? mapped([value]) : value);
      } else if (boundary === 'inspection') {
        Object.defineProperty(value, 'then', {
          get() {
            throw Error('inspection');
          },
        });
        const result = await api.execute({ schema, document: list, root: { list: value } });
        assert.equal(result.errors[0].message, 'inspection');
      } else if (boundary === 'setup') {
        const result = await api.executeIncrementally({
          schema,
          document: invalid,
          root: { list: value },
        });
        assert.match(result.errors[0].message, /initialCount/);
      } else if (boundary === 'iterator' || boundary === 'done') {
        const outer =
          boundary === 'iterator'
            ? Object.assign([value], {
                [Symbol.iterator]() {
                  throw Error('iterator');
                },
              })
            : {
                [Symbol.asyncIterator]() {
                  return this;
                },
                next() {
                  return {
                    get done() {
                      throw Error('done');
                    },
                    value,
                  };
                },
              };
        const result = await api.execute({ schema, document: nested, root: { nested: outer } });
        assert.equal(result.errors[0].message, boundary);
      } else {
        let pulls = 0;
        let returns = 0;
        let wrapperReturns = 0;
        const outer = {
          [Symbol.asyncIterator]() {
            return this;
          },
          next() {
            if (++pulls === 1 && alias) return { done: false, value };
            return late.promise;
          },
          return() {
            returns++;
            return { done: true };
          },
        };
        const stored =
          boundary === 'unread' || boundary === 'wrapper' || boundary === 'mapped stream';
        const entries = [late.promise, late.promise];
        if (boundary === 'wrapper')
          Object.assign(entries, {
            [Symbol.asyncIterator]() {
              return outer;
            },
            next() {
              assert.fail('Pulled the wrapper');
            },
            return() {
              wrapperReturns++;
              return { done: true };
            },
          });
        const output = await api.executeIncrementally({
          schema,
          document: streamed,
          root: {
            nested: boundary === 'mapped stream' ? mapped(entries) : stored ? entries : outer,
          },
        });
        try {
          const initial = await beforeNextTurn(output.next(), 'No initial result');
          assert.deepEqual(initial.value.data.nested, []);
          if (alias) {
            const patch = await beforeNextTurn(output.next(), 'No exhausted inner list');
            assert.deepEqual(patch.value.incremental[0].items, [[]]);
            observe('acquired', { ...calls });
            assert.deepEqual(calls, { acquired: 1, pulls: 1, returns: 0 });
          }
          const demand = stored ? undefined : output.next();
          await turn();
          assert.equal(pulls, stored ? 0 : alias ? 2 : 1);
          await beforeNextTurn(output.return(), 'Stream close waited for a late item');
          if (demand) assert.ok((await beforeNextTurn(demand, 'Demand stayed pending')).done);
          observe('closed', { returns, wrapperReturns });
          assert.equal(returns, stored && boundary !== 'wrapper' ? 0 : 1);
          assert.equal(wrapperReturns, 0, 'Closed the wrapper as well as its iterator');
        } finally {
          late.resolve(stored ? value : { done: false, value });
          await beforeNextTurn(output.return(), 'Stream teardown stalled');
        }
      }
      await turn();
      observe('settled', { ...calls, adaptations });
      assert.equal(adaptations, 0, 'Adapted a discarded item');
      assert.deepEqual(
        calls,
        {
          acquired: Number(alias),
          pulls: Number(alias),
          returns: Number(!alias && shape !== 'factory' && depth <= 3),
        },
        boundary + ' cursor ownership',
      );
    },
  });
}
