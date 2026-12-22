// @ref LLP 0009#per-object-resolver-info
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { vi } from 'vitest';
import * as shim from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';
import { byNextTurn, pending } from './execution-turn.mjs';

export function executionPathProperties({ api, property }) {
  priceProperties({ api, property });
  const schema = api.schemaFromSDL(`
    type Query { rows:[Entry] }
    type Entry { id:Int child(n:Int): Child }
    interface Child { result:Int }
    type Node implements Child { result:Int }
  `);
  const routes = matrix({ count: [1, 4], promised: [false, true], readEarly: [false, true] });
  property({
    name: 'execution paths retained metadata',
    states: ['batch', 'abstract', 'position', 'result'],
    examples: routes.examples.map(row => [row, 2]),
    arbitrary: fc.tuple(routes.arbitrary, fc.integer({ min: -12, max: 12 })),
    draws: 8,
    async predicate([{ count, promised, readEarly }, n], observe) {
      const document = api.parse(
        'query Read($n:Int){rows{...F part:child(n:$n){result}}} fragment F on Entry { part:child(n:$n){result} }',
      );
      const rows = Array.from({ length: count }, (_, id) => ({ id }));
      const retained = [];
      let batch;
      const maybe = value => (promised ? Promise.resolve(value) : value);
      const result = await api.execute({
        schema,
        document,
        root: { rows },
        variables: { n },
        batchResolvers: {
          'Entry.child': (field, parents) => {
            batch = field;
            if (readEarly) for (let i = 0; i < parents.length; i++) field.signalAt(i);
            return maybe(parents.map(({ id }) => ({ id, result: id + n })));
          },
        },
        abstractResolvers: {
          Child: ({ id }, ctx, field) => {
            retained.push([id, field, readEarly ? field.signal : undefined]);
            return maybe('Node');
          },
        },
      });
      observe('result', result.errors?.length ?? 0);
      assert.equal(result.errors, undefined);
      assert.deepEqual(
        result.data.rows.map(row => row.part.result),
        rows.map(({ id }) => id + n),
      );
      observe('batch', retained.length);
      assert.equal(retained.length, count);
      for (const [id, field, signal] of [[0, batch], ...retained.reverse()]) {
        observe(field === batch ? 'batch' : 'abstract', id);
        assert.equal(field.name, 'child');
        assert.equal(field.parentType.name, 'Entry');
        assert.equal(field.coordinate, 'Entry.child');
        assert.equal(field.responseKey, 'part');
        assert.equal(field.nullable, true);
        assert.equal(field.definition.name, 'child');
        assert.equal(field.namedReturnType.name, 'Child');
        assert.equal(field.node.alias, 'part');
        assert.equal(field.mergedNodes.length, 2);
        assert.equal(field.children.sets.length, 2);
        assert.equal(field.schema, schema);
        assert.equal(field.fragments.get('F').name, 'F');
        assert.equal(field.args.n, n);
        assert.equal(field.variables.n, n);
        const { path, signalAt } = field;
        observe('position', path());
        assert.deepEqual(path(), ['rows', id, 'part']);
        assert.equal(field.signal, signalAt(field === batch && count > 1 ? -1 : 0));
        if (signal) assert.equal(field.signal, signal);
        assert.throws(() => path(count), RangeError);
        assert.throws(() => signalAt(count), RangeError);
        assert.deepEqual(batch.path(id), path());
        assert.equal(batch.signalAt(id).aborted, false);
      }
    },
  });

  // @ref LLP 0018#execution-and-delivery
  const deadline = matrix({
    abstract: [false, true],
    required: [true, false],
    iterable: [false, true],
  });
  property({
    name: 'execution paths list expiry',
    states: ['closed', 'expiry', 'cutoff', 'fields'],
    ...deadline,
    draws: 0,
    async predicate({ abstract, required, iterable }, observe) {
      const type = abstract ? 'Child' : 'Node';
      const schema = api.schemaFromSDL(
        'type Query { items:[' +
          type +
          ']' +
          (required ? '!' : '') +
          ' } interface Child { result:Int } type Node implements Child { result:Int }',
      );
      const item = { __typename: 'Node', result: 1 };
      let closed = 0,
        calls = 0,
        reads = 0;
      const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
      try {
        const items = iterable
          ? {
              *[Symbol.iterator]() {
                try {
                  clock.mockReturnValue(11);
                  for (let i = 0; i < 1025; i++) {
                    reads++;
                    yield item;
                  }
                } finally {
                  closed++;
                }
              },
            }
          : [item, item];
        if (!iterable)
          Object.defineProperty(items, 1, {
            get() {
              clock.mockReturnValue(11);
              return item;
            },
          });
        const runner = api.createRunner({
          schema,
          root: { items },
          security: { deadlines: { queryMs: 10 } },
          plainResolvers: { 'Node.result': () => ++calls },
        });
        const outcome = await byNextTurn(runner.run({ query: '{ items { result } }' }));
        assert.notEqual(outcome, pending);
        const { data, errors } = outcome.result;
        observe(
          'expiry',
          errors?.map(e => e.path),
        );
        const paths = iterable ? [['items']] : [0, 1].map(i => ['items', i, 'result']);
        assert.deepEqual(
          errors?.map(e => e.path),
          paths,
        );
        assert.ok(errors.every(e => e.extensions.code === 'OPERATION_TIMEOUT'));
        observe('fields', calls);
        assert.equal(calls, 0);
        if (iterable) {
          observe('closed', closed);
          assert.equal(closed, 1);
          observe('cutoff', reads);
          assert.equal(reads, 1024);
          if (required) assert.equal(data, null);
          else assert.equal(data.items, null);
        } else
          assert.deepEqual(
            data.items.map(row => row.result),
            [null, null],
          );
      } finally {
        clock.mockRestore();
      }
    },
  });

  const writes = api.schemaFromSDL('type Query { noop:Int } type Mutation { step:Int }');
  const timing = matrix({ promised: [true, false], offset: [-1, 0, 1], index: [0, 1, 2] });
  property({
    name: 'execution paths serial cutoff',
    states: ['writes', 'retained', 'timeout'],
    ...timing,
    draws: 0,
    async predicate({ promised, offset, index }, observe) {
      const calls = [];
      const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
      try {
        const runner = api.createRunner({
          schema: writes,
          security: { deadlines: { mutationMs: 10 } },
          resolvers: {
            'Mutation.step': (_, args, context, field) => {
              const i = calls.push(field.responseKey) - 1;
              if (i !== index) return i;
              function complete() {
                clock.mockReturnValue(10 + offset);
                return i;
              }
              return promised ? Promise.resolve().then(complete) : complete();
            },
          },
        });
        const keys = ['a', 'b', 'c', 'd'];
        const outcome = await byNextTurn(
          runner.run({ query: 'mutation { a:step b:step c:step d:step }' }),
        );
        assert.notEqual(outcome, pending);
        const { data, errors } = outcome.result;
        observe('writes', calls);
        assert.deepEqual(calls, offset < 0 ? keys : keys.slice(0, index + 1));
        const kept = offset < 0 ? keys.length : index + Number(!promised);
        observe('retained', Object.values(data));
        assert.deepEqual(
          { ...data },
          Object.fromEntries(keys.map((key, i) => [key, i < kept ? i : null])),
        );
        const timed = errors?.map(e => [e.path, e.extensions.code]) ?? [];
        observe('timeout', timed);
        assert.deepEqual(
          timed,
          keys.slice(kept).map(k => [[k], 'OPERATION_TIMEOUT']),
        );
      } finally {
        clock.mockRestore();
      }
    },
  });

  // @ref LLP 0011#lazy-resolver-info
  const kinds = ['plain', 'missing', 'returned', 'thrown', 'suspend', 'rejected'];
  property({
    name: 'execution paths shim sparse columns',
    states: ['calls', 'errors', 'paths', 'values'],
    examples: [kinds, [...kinds].reverse(), ['plain', 'suspend', 'missing'], ['plain', 'plain']],
    arbitrary: fc.array(fc.constantFrom(...kinds), { minLength: 2, maxLength: 9 }),
    draws: 16,
    async predicate(modes, observe) {
      const schema = shim.buildSchema(
        'type Query { rows:[Row!]! } type Row { child:Child } type Child { value(k:Int): Int! }',
      );
      const infos = [];
      const document = shim.parse(
        'query Q($n:Int){rows{part:child {x:value(k:$n) x:value(k:$n)}}}',
      );
      const rows = modes.map((mode, i) => ({ mode, i }));
      schema.getType('Row').getFields().child.resolve = row =>
        row.mode === 'missing' ? null : row;
      schema.getType('Child').getFields().value.resolve = (row, args, ctx, info) => {
        infos.push([row.i, info, info.getAbortSignal()]);
        if (row.mode === 'thrown') throw Error('thrown');
        if (row.mode === 'returned') return Error('returned');
        if (row.mode === 'rejected') return Promise.reject(Error('rejected'));
        const value = row.i + args.k;
        return row.mode === 'suspend' ? Promise.resolve(value) : value;
      };
      const result = await shim.execute({
        schema,
        document,
        rootValue: { rows },
        variableValues: { n: 7 },
      });
      observe(
        'calls',
        infos.map(([i]) => i),
      );
      assert.deepEqual(
        infos.map(([i]) => i),
        rows.filter(row => row.mode !== 'missing').map(row => row.i),
      );
      const fail = mode => ['returned', 'thrown', 'rejected'].includes(mode);
      const paths = result.errors?.map(e => e.path).sort((a, b) => a[1] - b[1]) ?? [];
      observe('errors', paths);
      assert.deepEqual(
        paths,
        rows.filter(row => fail(row.mode)).map(row => ['rows', row.i, 'part', 'x']),
      );
      for (const [i, info, signal] of infos.reverse()) {
        const path = [];
        for (let cursor = info.path; cursor; cursor = cursor.prev) path.unshift(cursor.key);
        observe('paths', path);
        assert.deepEqual(path, ['rows', i, 'part', 'x']);
        assert.equal(info.fieldName, 'value');
        assert.equal(info.fieldNodes.length, 2);
        assert.equal(info.getAbortSignal(), signal);
        assert.equal(info.variableValues.coerced.n, 7);
      }
      const values = result.data.rows.map(row => row.part?.x);
      observe('values', values);
      assert.deepEqual(
        values,
        rows.map(({ mode, i }) => (fail(mode) || mode === 'missing' ? undefined : i + 7)),
      );
    },
  });
}

// @ref LLP 0018#before-execution
function priceProperties({ api, property }) {
  const objects = Array.from(
    { length: 6 },
    (_, i) => `type T${i} implements Group { related: T${i} rows(n:Int): [T${i}] weight: Int }`,
  );
  const schema = api.schemaFromSDL(
    [
      'type Query { group: Group }',
      'interface Group { related:Group rows(n:Int):[Group] weight:Int }',
      ...objects,
    ].join('\n'),
    {
      fieldPolicies: {
        'Group.rows': { pagination: { sizeArgument: 'n', defaultSize: 1, maxSize: 4 } },
        'T2.weight': { costWeight: 5 },
        'T4.weight': { costWeight: 3 },
      },
    },
  );
  const selectors = matrix({ n: [0, 1, 4, 7], target: [1, 2, 4], duplicate: [true, false] });
  property({
    name: 'execution paths concrete cost slices',
    states: ['exact', 'under', 'dispatch'],
    examples: selectors.examples,
    arbitrary: fc.record({ n: fc.nat(9), target: fc.nat(5), duplicate: fc.boolean() }),
    draws: 8,
    async predicate({ n, target, duplicate }, observe) {
      const query = `query Read($n:Int!){
        group {
          ... on T${target} { extra:weight }
          related { weight }
          page:rows(n:$n) { weight }
          ${duplicate ? 'page:rows(n:$n) { weight }' : ''}
        }
      }`;
      const page = Math.min(n, 4);
      const weights = [1, 1, 5, 1, 3, 1];
      const total =
        1 +
        weights[target] +
        weights.reduce((sum, w) => sum + 1 + w + Math.max(page, 1) + page * w, 0);
      for (const maxOperationCost of [total, total - 1]) {
        let calls = 0;
        const runner = api.createRunner({
          schema,
          plainResolvers: {
            'Query.group': () => {
              calls++;
              return null;
            },
          },
          security: { limits: { maxOperationCost } },
        });
        for (let i = 0; i < 2; i++) {
          const { phase, result } = await runner.run({ query, variables: { n } });
          const accepted = maxOperationCost === total;
          observe(accepted ? 'exact' : 'under', phase);
          assert.equal(phase, accepted ? 'execution' : 'input');
          if (accepted) assert.equal(result.data.group, null);
          else assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
          observe('dispatch', calls);
          assert.equal(calls, accepted ? i + 1 : 0);
        }
      }
    },
  });
  const small = api.schemaFromSDL(
    'type Query { box: Box } type Box { child: Item items: [Item] } type Item { value:Int }',
  );
  const shapes = matrix({ trusted: [true, false], repeat: [true, false], width: [1, 12, 13] });
  property({
    name: 'execution paths conditional admission',
    states: ['cached', 'fresh', 'suppressed', 'active'],
    ...shapes,
    draws: 0,
    async predicate({ trusted, repeat, width }, observe) {
      const items = Array.from({ length: width }, (_, i) => 'a' + i + ':items {value}').join(' ');
      const query =
        'query Q($show:Boolean!) { box { ' +
        items +
        ' ' +
        (repeat ? items : '') +
        ' child @include(if:$show){value} } }';
      let starts = 0;
      const runner = api.createRunner({
        schema: small,
        trustedDocuments: trusted ? new Map([['Q', query]]) : undefined,
        plainResolvers: {
          'Query.box': () => {
            starts++;
            return null;
          },
        },
        security: { limits: { maxOperationCost: 1 + 3 * width, maxAliasesPerOperation: 32 } },
      });
      for (const [i, show] of [false, true, false, true].entries()) {
        const body = trusted ? { documentId: 'Q' } : { query };
        const { phase, result } = await runner.run({ ...body, variables: { show } });
        observe(i ? 'cached' : 'fresh', phase);
        assert.equal(phase, show ? 'input' : 'execution');
        if (show) assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
        else assert.equal(result.data.box, null);
        observe(show ? 'active' : 'suppressed', starts);
        assert.equal(starts, 1 + Math.floor(i / 2));
      }
    },
  });
}
