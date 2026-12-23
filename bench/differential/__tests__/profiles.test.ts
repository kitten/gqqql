// @ref LLP 0004#seeded-differential-corpus
import assert from 'node:assert/strict';
import * as shim from '@gqqql/graphql-js';
import type { IncrementalPayload } from '@gqqql/execution';
import { createGraphQL } from '@gqqql/runtime';
import * as stock from 'graphql';
import * as legacy from 'graphql16';
import { test } from 'vitest';

import {
  deliveryCases, deliveryFixture, fragmentFixture, fragmentOptions, profileSDL as sdl, profileSeeds, stagedOptions,
} from '../profile-fixtures';

const referenceOptions = { experimentalFragmentArguments: true };
const fragments = createGraphQL({ features: fragmentOptions });
const incremental = createGraphQL({ features: stagedOptions });
const ordinary = createGraphQL();
const reference = stock.buildSchema(sdl);
const stagedReference = new stock.GraphQLSchema({
  ...reference.toConfig(),
  directives: [...reference.getDirectives(), stock.GraphQLDeferDirective, stock.GraphQLStreamDirective],
});
const fragmentSchema = fragments.schemaFromSDL(sdl);
const stagedSchema = incremental.schemaFromSDL(sdl);
const compat = shim.buildSchema(sdl);
const stagedCompat = shim.wrapSchema(stagedSchema);

test('checks incremental directives on bound and unbound shim schemas against native and both references', () => {
  const sdl = `
    type Query { value: Int values: [Int] }
    type Mutation { values: [Int] }
    type Subscription { values: [Int] event: Event }
    type Event { values: [Int] }
  `;
  const declared = `
    directive @defer(if: Boolean! = true, label: String) on INLINE_FRAGMENT | FRAGMENT_SPREAD
    directive @stream(if: Boolean! = true, label: String) on FIELD
    ${sdl}
  `;
  const native = incremental.schemaFromSDL(sdl);
  const schemas = [shim.buildSchema(declared), shim.wrapSchema(native)];
  const current = stock.buildSchema(declared);
  const previous = legacy.buildSchema(declared);
  for (const [source, currentCount, previousCount = 0] of [
    ['{ value @stream }', 1],
    ['mutation { ... @defer { values } }', 1],
    ['mutation { values @stream(if: false) }', 1],
    ['subscription { ...F @defer } fragment F on Subscription { values }', 2],
    ['subscription { values @stream }', 2],
    ['subscription { event { ... @defer { values } } }', 1],
    ['subscription { event { values @stream } }', 1],
    ['query Q($label: String) { values @stream(label: $label) }', 1],
    ['{ values @stream(label: "same") ... @defer(label: "same") { value } }', 1],
    ['{ values @stream(label: 1) }', 2, 1],
    ['{ ... @defer(label: 1) { value } }', 2, 1],
    ['subscription { event { values @stream(if: null) } }', 2, 1],
    ['subscription { event { ... @defer(if: 1) { values } } }', 2, 1],
  ] as const) {
    const expected = incremental.validate(native, incremental.parse(source));
    assert.equal(expected.length, 1, source);
    assert.equal(legacy.validate(previous, legacy.parse(source)).length, previousCount, source);
    assert.equal(stock.validate(current, stock.parse(source)).length, currentCount, source);
    const document = shim.parse(source);
    for (const schema of schemas) {
      assert.deepEqual(shim.validate(schema, document, [shim.FieldsOnCorrectTypeRule]), [], source);
      const issues = shim.validate(schema, document);
      assert.deepEqual(issues.map(error => error.message), expected.map(error => error.message), source);
      assert.equal(issues[0].extensions.coordinate, expected[0].coordinate, source);
      assert.equal(shim.validate(schema, document, [...shim.specifiedRules]).length, 1, source);
    }
  }
});

test('accepts disabled subscription directives and valid incremental queries with nullable conditions', () => {
  const declared = `
    directive @defer(if: Boolean = true) on INLINE_FRAGMENT | FRAGMENT_SPREAD
    directive @stream(if: Boolean = true) on FIELD
    type Query { value: Int values: [Int] }
    type Subscription { event: Event }
    type Event { values: [Int] }
  `;
  const native = incremental.schemaFromSDL(declared);
  const schemas = [shim.buildSchema(declared), shim.wrapSchema(native)];
  const current = stock.buildSchema(declared);
  const previous = legacy.buildSchema(declared);
  for (const [source, currentCount] of [
    ['subscription { event { values @stream(if: null) } }', 1],
    ['subscription { event { values @stream(if: false) } }', 0],
    ['subscription S($var: Boolean!) { event { values @stream(if: $var) } }', 0],
    ['subscription S($skip: Boolean!) { event { ...F @skip(if: $skip) } } fragment F on Event { values @stream }', 0],
    ['{ values @stream ... @defer { value } }', 0],
  ] as const) {
    assert.deepEqual(incremental.validate(native, incremental.parse(source)), [], source);
    const document = shim.parse(source);
    for (const schema of schemas) assert.deepEqual(shim.validate(schema, document), [], source);
    assert.deepEqual(legacy.validate(previous, legacy.parse(source)), [], source);
    assert.equal(stock.validate(current, stock.parse(source)).length, currentCount, source);
  }
});

test.each(profileSeeds)('fragment arguments with seed %i', async seed => {
  const { source, invalid, merges, requests } = fragmentFixture(seed);
  assert.throws(() => ordinary.parse(source));
  assert.throws(() => shim.parse(source));
  assert.throws(() => stock.parse(source));
  const document = fragments.parse(source);
  const compatDocument = shim.parse(source, fragmentOptions);
  const stockDocument = stock.parse(source, referenceOptions);
  assert.deepEqual(fragments.validate(fragmentSchema, document), []);
  assert.deepEqual(shim.validate(compat, compatDocument), []);
  assert.deepEqual(stock.validate(reference, stockDocument), []);

  assert.ok(fragments.validate(fragmentSchema, fragments.parse(invalid)).length);
  assert.ok(shim.validate(compat, shim.parse(invalid, fragmentOptions)).length);
  assert.ok(stock.validate(reference, stock.parse(invalid, referenceOptions)).length);

  for (const { source: merged, valid } of merges) {
    assert.equal(fragments.validate(fragmentSchema, fragments.parse(merged)).length === 0, valid);
    assert.equal(shim.validate(compat, shim.parse(merged, fragmentOptions)).length === 0, valid);
    assert.equal(stock.validate(reference, stock.parse(merged, referenceOptions)).length === 0, valid);
  }

  for (const { variables, root, resolvers, expected } of requests) {
    const results = await Promise.all([
      fragments.execute({ schema: fragmentSchema, document, variables, root, resolvers }),
      shim.execute({ schema: compat, document: compatDocument, variableValues: variables, rootValue: root }),
      stock.execute({ schema: reference, document: stockDocument, variableValues: variables, rootValue: root }),
    ]);
    for (const [index, result] of results.entries()) {
      assert.equal(JSON.stringify(result), JSON.stringify(expected), ['native', 'shim', 'stock'][index]);
    }
  }
});

type Payload = IncrementalPayload
  | shim.SubsequentIncrementalExecutionResult
  | stock.SubsequentIncrementalExecutionResult;

async function stages(
  payloads: AsyncIterable<Payload>,
  id: string,
  streamOffset: number | undefined,
  referenceAppend: boolean,
) {
  const items: unknown[] = [];
  const deferred: unknown[] = [];
  let completed = false;
  for await (const payload of payloads) {
    assert.equal(completed, false, 'Result after completion');
    assert.equal(Object.hasOwn(payload, 'data'), false);
    assert.equal('errors' in payload ? payload.errors : undefined, undefined);
    assert.equal(payload.pending, undefined);
    for (const patch of payload.incremental ?? []) {
      assert.equal(patch.id, id);
      assert.equal(patch.errors, undefined);
      if ('items' in patch && patch.items !== undefined) {
        assert.equal(Object.hasOwn(patch, 'data'), false);
        assert.ok(streamOffset !== undefined);
        // @ref LLP 0010#execution-and-validation-decisions
        const path = referenceAppend ? undefined : [streamOffset + items.length];
        assert.deepEqual(patch.subPath, path);
        assert.ok(patch.items.length);
        items.push(...patch.items);
      } else {
        assert.ok('data' in patch);
        assert.equal(streamOffset, undefined);
        assert.equal(patch.subPath, undefined);
        deferred.push(patch.data);
      }
    }
    if (payload.completed) {
      assert.deepEqual(payload.completed, [{ id }]);
      completed = true;
    }
    assert.equal(payload.hasNext, !completed);
  }
  assert.equal(completed, true, 'Missing completion');
  return JSON.stringify({ items, deferred });
}

test.each(deliveryCases)('$kind delivery with seed $seed', async ({ seed, kind }) => {
  const { source, label, count, values, requests } = deliveryFixture(seed, kind);
  const document = incremental.parse(source);
  const compatDocument = shim.parse(source, fragmentOptions);
  const stockDocument = stock.parse(source, referenceOptions);
  assert.deepEqual(incremental.validate(stagedSchema, document), []);
  assert.deepEqual(shim.validate(stagedCompat, compatDocument), []);
  assert.deepEqual(stock.validate(stagedReference, stockDocument), []);
  assert.ok(fragments.validate(fragmentSchema, document).length);
  assert.ok(stock.validate(reference, stockDocument).length);

  for (const { variables, root, resolvers } of requests) {
    const [native, adapted, control] = await Promise.all([
      incremental.executeIncrementally({ schema: stagedSchema, document, variables, root, resolvers }),
      shim.experimentalExecuteIncrementally({
        schema: stagedCompat, document: compatDocument, variableValues: variables, rootValue: root,
      }),
      stock.experimentalExecuteIncrementally({
        schema: stagedReference, document: stockDocument, variableValues: variables, rootValue: root,
      }),
    ]);
    if (!variables.enabled) {
      const expected = kind === 'defer' ? { entry: { immediate: 100, late: seed } } : { numbers: values };
      for (const result of [native, adapted, control]) {
        assert.equal(JSON.stringify(result), JSON.stringify({ data: expected }));
      }
      continue;
    }

    assert.ok('next' in native);
    assert.ok('subsequentResults' in adapted);
    assert.ok('subsequentResults' in control);
    const initial = await native.next();
    assert.equal(initial.done, false);
    const expected = kind === 'defer' ? { entry: { immediate: 100 } } : { numbers: values.slice(0, count) };
    const pendingPath = [kind === 'defer' ? 'entry' : 'numbers'];
    const offset = kind === 'stream' ? count : undefined;
    const expectedStages = JSON.stringify(kind === 'defer'
      ? { items: [], deferred: [{ late: seed }] }
      : { items: values.slice(count), deferred: [] });
    const deliveries = [
      { name: 'native', first: initial.value, rest: native },
      { name: 'shim', first: adapted.initialResult, rest: adapted.subsequentResults },
      { name: 'stock', first: control.initialResult, rest: control.subsequentResults },
    ];
    for (const { name, first, rest } of deliveries) {
      assert.equal(JSON.stringify(first.data), JSON.stringify(expected), name);
      assert.equal(first.errors, undefined, name);
      assert.equal(first.hasNext, true, name);
      assert.ok(first.pending?.length === 1, name);
      const [pending] = first.pending;
      assert.deepEqual(pending.path, pendingPath, name);
      assert.equal(pending.label, label, name);
      assert.equal(typeof pending.id, 'string', name);
      assert.equal(await stages(rest, pending.id, offset, name === 'stock'), expectedStages, name);
    }
  }
});
