// @ref LLP 0011#lazy-resolver-info
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as g from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';
import { byNextTurn, closeQuietly, pending } from './execution-turn.mjs';

export function shimExecutionProperties({ property }) {
  property({
    name: 'shim extra retained resolver info',
    states: ['selected', 'results', 'retained'],
    ...matrix({
      count: [1, 4],
      mutation: ['none', 'assign', 'define', 'delete', 'freeze'],
      signalled: [false, true],
    }),
    draws: 0,
    async predicate({ count, mutation, signalled }, observe) {
      const schema = g.buildSchema('type Query { rows: [Row] } type Row { value(n: Int): Int }');
      const document = g.parse(
        'query Q($x: Int) { list: rows { ...F } } fragment F on Row { a: value(n: $x) }',
      );
      const [operation, fragment] = document.definitions;
      const field = schema.getType('Row').getFields().value;
      const retained = [];
      field.resolve = (parent, args, context, info) => {
        retained.push({ parent, args, context, info });
        return parent.i + args.n;
      };
      const abortSignal = signalled ? new AbortController().signal : undefined;
      for (const x of [5, -2]) {
        const rows = Array.from({ length: count }, (_, i) => ({ i }));
        const request = {
          schema,
          document,
          rootValue: { rows },
          variableValues: { x },
          abortSignal,
          contextValue: { x },
        };
        const selected = g.validateExecutionArgs(request);
        observe('selected', selected.operation?.name.value);
        assert.equal(selected.operation, operation);
        assert.equal(selected.fragments.F.definition, fragment);
        assert.equal(selected.externalAbortSignal, abortSignal);
        assert.equal(selected.rawVariableValues, request.variableValues);
        const result = await g.execute(request);
        observe('results', result.data?.list.length);
        assert.equal(result.errors, undefined);
        assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
          list: rows.map(row => ({ a: row.i + x })),
        });
      }
      observe('retained', retained.length);
      assert.equal(retained.length, count * 2);
      for (const [index, { parent, args, context, info }] of retained.entries()) {
        const x = index < count ? 5 : -2;
        if (mutation === 'assign') info.extra = 1;
        if (mutation === 'define') Object.defineProperty(info, 'extra', { value: 1 });
        if (mutation === 'delete') delete info.extra;
        if (mutation === 'freeze') Object.freeze(info);
        const copy = { ...info };
        assert.equal(context.x, x);
        assert.equal(args.n, x);
        assert.equal(copy.rootValue.rows[index % count], parent);
        assert.equal(copy.schema, schema);
        assert.equal(copy.returnType, field.type);
        assert.equal(copy.parentType, schema.getType('Row'));
        assert.equal(copy.operation, operation);
        assert.equal(copy.fragments.F, fragment);
        assert.equal(copy.fieldNodes[0], fragment.selectionSet.selections[0]);
        assert.equal(copy.variableValues.sources.x.value, x);
        assert.equal(copy.variableValues.coerced.x, x);
        assert.deepEqual(g.responsePathAsArray(copy.path), ['list', index % count, 'a']);
        assert.equal(copy.getAbortSignal().aborted, false);
        assert.equal(copy.getAbortSignal(), info.getAbortSignal());
        assert.deepEqual(await copy.getAsyncHelpers().promiseAll([x, Promise.resolve(1)]), [x, 1]);
      }
    },
  });

  // @ref LLP 0011#execution-limits
  property({
    name: 'shim extra request stages',
    states: ['parse', 'schema', 'validate', 'variables', 'budget', 'valid', 'calls'],
    ...matrix({
      stage: ['parse', 'schema', 'validate', 'variables', 'budget', 'valid'],
      size: [1, 4],
    }),
    draws: 0,
    async predicate({ stage, size }, observe) {
      const rows = Array.from({ length: size }, (_, n) => n);
      const source = 'query Q($n: Int!) { values(n: $n) }';
      const schema = g.buildSchema('type Query { values(n: Int!): [Int] }');
      const request = {
        schema: stage === 'schema' ? new g.GraphQLSchema({}) : schema,
        source: stage === 'parse' ? '{' : stage === 'validate' ? '{ missing }' : source,
        variableValues: { n: stage === 'variables' ? 'text' : size },
        options: { maxResponseNodes: stage === 'budget' ? size : size + 1 },
      };
      const calls = [];
      schema.getQueryType().getFields().values.resolve = (_, args) => {
        calls.push(args.n);
        return rows;
      };
      for (const run of [g.graphqlSync, g.graphql]) {
        const result = await run(request);
        observe(stage, result.errors?.length ?? 0);
        if (stage === 'valid') {
          assert.equal(result.errors, undefined);
          assert.deepEqual(result.data.values, rows);
        } else {
          assert.ok(result.errors[0] instanceof g.GraphQLError);
          if (stage === 'budget') {
            assert.equal(result.data, null);
            assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
          } else {
            assert.equal(result.data, undefined);
          }
        }
      }
      observe('calls', calls);
      assert.deepEqual(calls, stage === 'valid' || stage === 'budget' ? [size, size] : []);
    },
  });

  // @ref LLP 0011#subscription-boundary
  property({
    name: 'shim extra subscription lifecycle',
    states: ['events', 'return', 'throw', 'exhaust', 'cleanup'],
    ...matrix({ finish: ['return', 'throw', 'exhaust'], count: [1, 3], rejected: [true, false] }),
    draws: 0,
    async predicate({ finish, count, rejected }, observe) {
      const schema = g.buildSchema('type Query { a: Int } type Subscription { event: Int }');
      let closes = 0;
      const failure = new Error('failure');
      schema.getSubscriptionType().getFields().event.subscribe = async function* () {
        try {
          for (let i = 0; i < count; i++) yield { event: rejected && i === 0 ? failure : i };
        } finally {
          closes++;
        }
      };
      const output = await g.subscribe({
        schema,
        document: g.parse('subscription { alias: event }'),
      });
      assert.ok('next' in output);
      try {
        const events = await byNextTurn(
          Promise.all(Array.from({ length: count }, () => output.next())),
        );
        assert.notEqual(events, pending);
        const values = events.map(event => event.value.data.alias);
        observe('events', values);
        assert.deepEqual(
          values,
          Array.from({ length: count }, (_, i) => (rejected && i === 0 ? null : i)),
        );
        if (rejected) {
          const [error] = events[0].value.errors;
          assert.equal(error.originalError, failure);
          assert.deepEqual(error.path, ['alias']);
        }
        observe(finish, closes);
        if (finish === 'throw')
          await assert.rejects(byNextTurn(output.throw(failure)), cause => cause === failure);
        else
          assert.equal(
            (await byNextTurn(finish === 'return' ? output.return() : output.next())).done,
            true,
          );
        observe('cleanup', closes);
        assert.equal(closes, 1);
        assert.equal((await byNextTurn(output.next())).done, true);
        assert.equal(closes, 1);
      } finally {
        await closeQuietly(output);
      }
    },
  });

  property({
    name: 'shim extra incremental reuse',
    states: ['ordinary', 'initial', 'patch', 'complete'],
    ...matrix({ stream: [true, false], failed: [true, false] }),
    draws: 0,
    async predicate({ stream, failed }, observe) {
      const schema = g.buildSchema('type Query { a: Int values: [Int] }');
      const document = g.parse(
        stream ? '{ a values @stream(initialCount: 1) }' : '{ a ... @defer { values } }',
      );
      const error = new Error('item');
      const request = { schema, document, rootValue: { a: 0, values: [1, failed ? error : 2] } };
      const expected = [1, failed ? null : 2];
      const ordinary = () => {
        const result = g.executeSync(request);
        observe('ordinary', result.data.values);
        assert.deepEqual(result.data.values, expected);
      };
      ordinary();
      const output = await g.experimentalExecuteIncrementally(request);
      assert.ok('subsequentResults' in output);
      const { initialResult, subsequentResults } = output;
      try {
        observe('initial', initialResult.data);
        assert.deepEqual({ ...initialResult.data }, stream ? { a: 0, values: [1] } : { a: 0 });
        assert.equal(initialResult.hasNext, true);
        const first = await byNextTurn(subsequentResults.next());
        assert.equal(first.done, false);
        const { value } = first;
        const [patch] = value.incremental;
        observe('patch', patch.id);
        assert.equal(patch.id, initialResult.pending[0].id);
        assert.deepEqual(
          stream ? patch.items : patch.data.values,
          stream ? expected.slice(1) : expected,
        );
        if (failed) {
          assert.equal(patch.errors[0].originalError, error);
          assert.deepEqual(patch.errors[0].path, ['values', 1]);
        }
        let end = value;
        if (value.hasNext) {
          const next = await byNextTurn(subsequentResults.next());
          assert.equal(next.done, false);
          end = next.value;
        }
        observe('complete', end.hasNext);
        assert.equal(end.hasNext, false);
        assert.equal((await byNextTurn(subsequentResults.next())).done, true);
        ordinary();
      } finally {
        await closeQuietly(subsequentResults);
      }
    },
  });
}
