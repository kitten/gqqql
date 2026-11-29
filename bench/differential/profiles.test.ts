// @ref LLP 0004#seeded-differential-corpus
import assert from 'node:assert/strict';
import * as shim from '@gqqql/graphql-js';
import type { IncrementalPayload } from '@gqqql/response';
import { createGraphQL } from '@gqqql/runtime';
import * as stock from 'graphql';
import { test } from 'vitest';

const seeds = [0x65c, 0x65d, 0x65e, 0x65f];
const fragmentOptions = { fragmentArguments: true };
const referenceOptions = { experimentalFragmentArguments: true };
const fragments = createGraphQL({ features: fragmentOptions });
const incremental = createGraphQL({ features: { ...fragmentOptions, incrementalDelivery: true } });
const ordinary = createGraphQL();
const sdl = `
  type Query { left: Row! right: Row! values: [Int!]! }
  type Row { value(n: Int = 100): Int }
`;
const reference = stock.buildSchema(sdl);
const stagedReference = new stock.GraphQLSchema({
  ...reference.toConfig(),
  directives: [...reference.getDirectives(), stock.GraphQLDeferDirective, stock.GraphQLStreamDirective],
});
const fragmentSchema = fragments.schemaFromSDL(sdl);
const stagedSchema = incremental.schemaFromSDL(sdl);
const compat = shim.buildSchema(sdl);
const stagedCompat = shim.wrapSchema(stagedSchema);
const value = ({ n }: { n: number | null }) => n;

test.each(seeds)('fragment arguments with seed %i', async seed => {
  const source = `
    query ($n: Int!, $show: Boolean!) {
      left { ...Outer(n: $n, show: $show) }
      right { ...Outer(n: null, show: true) }
      fallback: right { ...Outer(show: true) }
      omitted: left { ...Omitted }
    }
    fragment Outer($n: Int = ${seed}, $show: Boolean!) on Row {
      ...Inner(n: $n) @include(if: $show)
      local: value(n: $n)
    }
    fragment Inner($n: Int) on Row { nested: value(n: $n) }
    fragment Omitted($n: Int) on Row { fieldDefault: value(n: $n) }
  `;
  assert.throws(() => ordinary.parse(source));
  assert.throws(() => shim.parse(source));
  assert.throws(() => stock.parse(source));
  const document = fragments.parse(source);
  const compatDocument = shim.parse(source, fragmentOptions);
  const stockDocument = stock.parse(source, referenceOptions);
  assert.deepEqual(fragments.validate(fragmentSchema, document), []);
  assert.deepEqual(shim.validate(compat, compatDocument), []);
  assert.deepEqual(stock.validate(reference, stockDocument), []);

  const invalid = source.replace('...Inner(n: $n)', '...Inner(n: "wrong")');
  assert.ok(fragments.validate(fragmentSchema, fragments.parse(invalid)).length);
  assert.ok(shim.validate(compat, shim.parse(invalid, fragmentOptions)).length);
  assert.ok(stock.validate(reference, stock.parse(invalid, referenceOptions)).length);

  for (const alternate of [seed, seed + 1]) {
    const merged = `{
      left { ...Conditional(show: true, n: ${seed}) }
      left { ...Conditional(show: true, n: ${alternate}) }
    }
    fragment Conditional($show: Boolean!, $n: Int!) on Row {
      value(n: $n) @include(if: $show)
    }`;
    const valid = alternate === seed;
    assert.equal(fragments.validate(fragmentSchema, fragments.parse(merged)).length === 0, valid);
    assert.equal(shim.validate(compat, shim.parse(merged, fragmentOptions)).length === 0, valid);
    assert.equal(stock.validate(reference, stock.parse(merged, referenceOptions)).length === 0, valid);
  }

  const root = { left: { value }, right: { value } };
  for (const show of [true, false]) {
    const n = seed + Number(show) + 1;
    const variables = { n, show };
    const expected = { data: {
      left: { ...(show && { nested: n }), local: n },
      right: { nested: null, local: null },
      fallback: { nested: seed, local: seed },
      omitted: { fieldDefault: 100 },
    } };
    const results = await Promise.all([
      fragments.execute({ schema: fragmentSchema, document, variables, root, resolvers: {
        'Row.value': (_parent, args) => args.n,
      } }),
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

const deliveryCases = seeds.flatMap(seed => (['defer', 'stream'] as const).map(kind => ({ seed, kind })));

test.each(deliveryCases)('$kind delivery with seed $seed', async ({ seed, kind }) => {
  const label = kind + seed;
  const count = seed % 3;
  const values = [seed, seed + 1, seed + 2, seed + 3];
  const source = kind === 'defer'
    ? `query ($enabled: Boolean!) {
        entry: left { immediate: value ...Later(n: ${seed}) @defer(if: $enabled, label: "${label}") }
      }
      fragment Later($n: Int!) on Row { late: value(n: $n) }`
    : `query ($enabled: Boolean!) {
        numbers: values @stream(if: $enabled, initialCount: ${count}, label: "${label}")
      }`;
  const document = incremental.parse(source);
  const compatDocument = shim.parse(source, fragmentOptions);
  const stockDocument = stock.parse(source, referenceOptions);
  assert.deepEqual(incremental.validate(stagedSchema, document), []);
  assert.deepEqual(shim.validate(stagedCompat, compatDocument), []);
  assert.deepEqual(stock.validate(stagedReference, stockDocument), []);
  assert.ok(fragments.validate(fragmentSchema, document).length);
  assert.ok(stock.validate(reference, stockDocument).length);

  const root = { left: { value }, values };
  for (const enabled of [false, true]) {
    const variables = { enabled };
    const [native, adapted, control] = await Promise.all([
      incremental.executeIncrementally({ schema: stagedSchema, document, variables, root, resolvers: {
        'Row.value': (_parent, args) => args.n,
      } }),
      shim.experimentalExecuteIncrementally({
        schema: stagedCompat, document: compatDocument, variableValues: variables, rootValue: root,
      }),
      stock.experimentalExecuteIncrementally({
        schema: stagedReference, document: stockDocument, variableValues: variables, rootValue: root,
      }),
    ]);
    if (!enabled) {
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
