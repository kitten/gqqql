// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createGraphQL } from '@gqqql/runtime';
import { matrix } from '../harness/property.mjs';
import { byNextTurn, closeQuietly, pending } from './execution-turn.mjs';

export function deliveryProperties({ property }) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(`
    type Query { rows: [Item] }
    type Mutation { save: Item }
    type Subscription { event: Item }
    type Item { id: Int b: Int c: Int more: [Int!]! }
  `);

  const rules = matrix({
    operation: ['query', 'mutation', 'subscription'],
    named: [false, true],
    defer: [true, false],
    enabled: [true, false],
  });
  property({
    name: 'operations extra incremental validation',
    states: ['root', 'nested', 'duplicate'],
    examples: rules.examples,
    arbitrary: rules.arbitrary,
    draws: 0,
    predicate({ operation, named, defer, enabled }, observe) {
      const name = defer ? 'defer' : 'stream';
      const directive = '@' + name + '(if:' + enabled + ', label:"L")';
      const field = { query: 'rows', mutation: 'save', subscription: 'event' }[operation];
      const fragment = defer ? '... ' + directive + ' { id }' : 'more ' + directive;
      const source =
        operation +
        ' Op { ' +
        field +
        ' { ' +
        (named ? '...Piece' : fragment) +
        ' } }' +
        (named ? ' fragment Piece on Item { ' + fragment + ' }' : '');
      const nested = api.validate(schema, api.parse(source));
      observe(
        'nested',
        nested.map(e => e.message),
      );
      assert.deepEqual(
        nested.map(e => e.message),
        operation === 'subscription' && enabled
          ? ['Directive @' + name + ' must be disabled in a subscription.']
          : [],
      );
      const root = api.validate(
        schema,
        api.parse(operation + ' Op { ... @defer(if:' + enabled + ') { ' + field + ' { id } } }'),
      );
      observe(
        'root',
        root.map(e => e.message),
      );
      assert.deepEqual(
        root.map(e => e.message),
        operation === 'query'
          ? []
          : ['Directive @defer cannot be used on a mutation or subscription root selection.'],
      );
      const duplicate = api.validate(
        schema,
        api.parse('{ rows @stream(label:"L"){ ' + fragment + ' } }'),
      );
      observe(
        'duplicate',
        duplicate.map(e => e.message),
      );
      assert.deepEqual(
        duplicate.map(e => e.message),
        ['Incremental directive labels must be unique.'],
      );
    },
  });

  const routes = matrix({
    maxPending: [0, 1, 2, Infinity],
    first: [0, 1, 3],
    async: [false, true],
  });
  property({
    name: 'operations extra nested deliveries',
    states: ['initial', 'items', 'deferred', 'completed', 'assembled'],
    examples: routes.examples.map(row => [row, 3]),
    arbitrary: fc.tuple(routes.arbitrary, fc.integer({ min: 1, max: 8 })),
    draws: 16,
    async predicate([{ maxPending, first, async }, count], observe) {
      const expected = Array.from({ length: count }, (_, i) => ({ id: i, b: i + 10, c: i + 20 }));
      const document = api.parse(`{
        result:rows @stream(initialCount:${first},label:"Rows") {
          id ... @defer(label:"B") { b ... @defer(label:"C"){ c } }
        }
      }`);
      const root = {
        rows: expected.map(row => (async ? { ...row, b: Promise.resolve(row.b) } : row)),
      };
      const stream = await api.executeIncrementally({ schema, document, root }, { maxPending });
      const delivered = [];
      const announced = new Set();
      const active = new Map();
      function receive(payload) {
        assert.equal(payload.errors, undefined);
        if (payload.data) {
          observe('initial', payload.data.result.length);
          delivered.push(...payload.data.result.map(row => ({ ...row })));
        }
        for (const patch of payload.incremental ?? []) {
          assert.equal(patch.errors, undefined);
          const target = active.get(patch.id);
          assert.ok(target, 'Patch without an earlier pending entry');
          if (patch.items) {
            observe('items', patch.subPath);
            assert.equal(target.label, 'Rows');
            assert.deepEqual(target.path, ['result']);
            assert.deepEqual(patch.subPath, [delivered.length]);
            delivered.push(...patch.items.map(row => ({ ...row })));
          } else {
            const index = target.path[1];
            observe('deferred', [target.label, index]);
            assert.deepEqual(target.path, ['result', index]);
            const row = delivered[index];
            assert.ok(row);
            assert.ok(Object.hasOwn(patch.data, target.label.toLowerCase()));
            for (const [key, value] of Object.entries(patch.data)) {
              assert.ok(!Object.hasOwn(row, key));
              row[key] = value;
            }
          }
        }
        for (const notice of payload.pending ?? []) {
          assert.ok(!announced.has(notice.id));
          announced.add(notice.id);
          active.set(notice.id, notice);
        }
        for (const entry of payload.completed ?? []) {
          observe('completed', entry.id);
          assert.equal(entry.errors, undefined);
          assert.ok(active.delete(entry.id));
        }
        if ('hasNext' in payload) assert.equal(payload.hasNext, active.size > 0);
      }
      if ('next' in stream) {
        try {
          for (let i = 0; ; i++) {
            assert.ok(i <= 3 * count + 2, 'Nonterminating stream');
            const read = await byNextTurn(stream.next());
            assert.notEqual(read, pending);
            if (read.done) break;
            receive(read.value);
          }
        } finally {
          await closeQuietly(stream);
        }
      } else receive(stream);
      observe('assembled', delivered);
      assert.equal(active.size, 0);
      assert.deepEqual(delivered, expected);
      if (maxPending === 0) assert.equal(announced.size, 0);
      if (maxPending === Infinity) assert.equal(announced.size, 2 * count + Number(count > first));
    },
  });
}
