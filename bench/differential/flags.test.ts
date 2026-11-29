// @ref LLP 0004#differential-mutation-coverage
import assert from 'node:assert/strict';
import * as shim from '@gqqql/graphql-js';
import { createGraphQL } from '@gqqql/runtime';
import * as stock from 'graphql';
import { test } from 'vitest';
import { fragmentFixture, incrementalFixture, profileSeeds } from './profile-fixtures';

test.each(profileSeeds)('fragment argument validation and execution (seed %i)', async seed => {
  const fixture = fragmentFixture(seed);
  const api = createGraphQL({ features: fixture.features });
  const schema = api.schemaFromSDL(fixture.sdl);
  const document = api.parse(fixture.source);
  const compat = shim.buildSchema(fixture.sdl);
  const compatDocument = shim.parse(fixture.source, { fragmentArguments: true });
  const reference = stock.buildSchema(fixture.sdl);
  const referenceDocument = stock.parse(fixture.source, { experimentalFragmentArguments: true });
  const resolve = fixture.resolvers['Query.echo'];
  compat.getQueryType()!.getFields().echo.resolve = resolve;
  reference.getQueryType()!.getFields().echo.resolve = resolve;
  assert.deepEqual(api.validate(schema, document), []);
  assert.deepEqual(shim.validate(compat, compatDocument), []);
  assert.deepEqual(stock.validate(reference, referenceDocument), []);
  const results = await Promise.all([
    api.execute({ schema, document, variables: fixture.variables, resolvers: fixture.resolvers }),
    shim.execute({ schema: compat, document: compatDocument, variableValues: fixture.variables }),
    stock.execute({ schema: reference, document: referenceDocument, variableValues: fixture.variables }),
  ]);
  for (const result of results) assert.equal(JSON.stringify(result), JSON.stringify({ data: fixture.data }));
});

const deliverySDL = `
  directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT
  directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD
`;

interface Payload {
  readonly data?: unknown;
  readonly errors?: readonly unknown[];
  readonly hasNext: boolean;
  readonly pending?: readonly { id: string; path: readonly (string | number)[]; label?: string }[];
  readonly completed?: readonly { id: string; errors?: readonly unknown[] }[];
  readonly incremental?: readonly { id: string; items?: readonly unknown[]; data?: unknown; errors?: readonly unknown[] }[];
}

async function inspect(payloads: AsyncIterable<Payload>, fixture: ReturnType<typeof incrementalFixture>) {
  let first = true;
  let id: string | undefined;
  let completed = 0;
  let hasNext = true;
  const deltas: unknown[] = [];
  for await (const result of payloads) {
    assert.equal(hasNext, true);
    assert.ok(!result.errors?.length);
    hasNext = result.hasNext;
    if (first) {
      first = false;
      assert.equal(JSON.stringify(result.data), JSON.stringify(fixture.initial));
      assert.equal(result.pending?.length, 1);
      const pending = result.pending![0];
      assert.deepEqual(pending.path, fixture.path);
      assert.equal(pending.label, fixture.label);
      id = pending.id;
    } else {
      assert.equal(result.pending?.length ?? 0, 0);
    }
    for (const patch of result.incremental ?? []) {
      assert.equal(patch.id, id);
      assert.equal(completed, 0);
      assert.ok(!patch.errors?.length);
      if (fixture.stream) {
        assert.ok(patch.items);
        deltas.push(...patch.items);
      } else {
        deltas.push(patch.data);
      }
    }
    for (const entry of result.completed ?? []) {
      assert.equal(entry.id, id);
      assert.ok(!entry.errors?.length);
      completed++;
    }
  }
  assert.equal(hasNext, false);
  assert.equal(completed, 1);
  assert.equal(JSON.stringify(deltas), JSON.stringify(fixture.stream ? fixture.patch : [fixture.patch]));
}

async function* fromPublic(result: { initialResult: Payload; subsequentResults: AsyncIterable<Payload> }) {
  yield result.initialResult;
  yield* result.subsequentResults;
}

test.each(profileSeeds)('incremental initial and patch results (seed %i)', async seed => {
  const fixture = incrementalFixture(seed);
  const api = createGraphQL({ features: fixture.features });
  const schema = api.schemaFromSDL(fixture.sdl);
  const document = api.parse(fixture.source);
  const compat = shim.buildSchema(fixture.sdl + deliverySDL);
  const compatDocument = shim.parse(fixture.source);
  const reference = stock.buildSchema(fixture.sdl + deliverySDL);
  const referenceDocument = stock.parse(fixture.source);
  assert.deepEqual(api.validate(schema, document), []);
  assert.deepEqual(shim.validate(compat, compatDocument), []);
  assert.deepEqual(stock.validate(reference, referenceDocument), []);
  const native = await api.executeIncrementally({ schema, document, variables: fixture.variables, root: fixture.root });
  const adapted = await shim.experimentalExecuteIncrementally({
    schema: compat, document: compatDocument, variableValues: fixture.variables, rootValue: fixture.root,
  });
  const baseline = await stock.experimentalExecuteIncrementally({
    schema: reference, document: referenceDocument, variableValues: fixture.variables, rootValue: fixture.root,
  });
  assert.ok(Symbol.asyncIterator in native && 'initialResult' in adapted && 'initialResult' in baseline);
  await inspect(native, fixture);
  await inspect(fromPublic(adapted), fixture);
  await inspect(fromPublic(baseline), fixture);
});
