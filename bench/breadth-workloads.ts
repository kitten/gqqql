import assert from 'node:assert/strict';
import { execute, executeIncrementally, fieldFailure } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, withIncrementalDirectives } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { buildSchema, execute as executeReference, executeSync, parse as parseReference } from 'graphql';

const makeSchema = (source: string) => schemaFromSDL(parseSchema(source));

export async function breadthCases() {
  const abstractSDL = `
    type Query { rows: [Row!]! }
    interface Row { id: Int! }
    type Product implements Row { id: Int! price: Int! }
    type Service implements Row { id: Int! minutes: Int! }
  `;
  const abstractQuery = '{ rows { id ... on Product { price } ... on Service { minutes } } }';
  const abstractSchema = makeSchema(abstractSDL);
  const abstractDocument = parse(abstractQuery);
  const referenceSchema = buildSchema(abstractSDL);
  const referenceDocument = parseReference(abstractQuery, { noLocation: true });
  const expectedRows = Array.from({ length: 1000 }, (_, id) => id % 2 === 0
    ? { id, price: id * 10 }
    : { id, minutes: id * 2 });
  const abstractRoot = {
    rows: expectedRows.map((row, index) => ({
      ...row, __typename: index % 2 === 0 ? 'Product' : 'Service',
    })),
  };
  const resolveType = (parent: unknown) => (parent as { __typename: string }).__typename;
  const resolveTypeAsync = async (parent: unknown) => resolveType(parent);
  const abstractCases = [
    { name: 'gqqql typename', asynchronous: false, run: () => execute({
      schema: abstractSchema, document: abstractDocument, root: abstractRoot,
    }) },
    { name: 'gqqql resolver', asynchronous: false, run: () => execute({
      schema: abstractSchema, document: abstractDocument, root: abstractRoot,
      abstractResolvers: { Row: resolveType },
    }) },
    { name: 'gqqql async resolver', asynchronous: true, run: () => execute({
      schema: abstractSchema, document: abstractDocument, root: abstractRoot,
      abstractResolvers: { Row: resolveTypeAsync },
    }) },
    { name: 'graphql-js 17 typename', asynchronous: false, run: () => executeSync({
      schema: referenceSchema, document: referenceDocument, rootValue: abstractRoot,
    }) },
    { name: 'graphql-js 17 resolver', asynchronous: false, run: () => executeSync({
      schema: referenceSchema, document: referenceDocument, rootValue: abstractRoot, typeResolver: resolveType,
    }) },
    { name: 'graphql-js 17 async resolver', asynchronous: true, run: () => executeReference({
      schema: referenceSchema, document: referenceDocument, rootValue: abstractRoot, typeResolver: resolveTypeAsync,
    }) },
  ];
  for (const { run } of abstractCases) {
    assert.equal(JSON.stringify(await run()), JSON.stringify({ data: { rows: expectedRows } }));
  }

  const faultSchema = makeSchema('type Query { rows: [Row]! } type Row { pending: Int! failure: Int! }');
  const faultDocument = parse('{ rows { pending failure } }');
  const faultRoot = { rows: Array.from({ length: 128 }, (_, id) => ({ id })) };
  const idOf = (parent: unknown) => (parent as { id: number }).id;
  async function runFaults(watchSignals: boolean) {
    let aborted = 0;
    const unused = new Promise<never>(() => {});
    const result = await execute({
      schema: faultSchema, document: faultDocument, root: faultRoot,
      resolvers: {
        'Row.pending'(parent, _args, _context, field) {
          const id = idOf(parent);
          if (id % 2 !== 0) return Promise.resolve(id);
          if (watchSignals) field.signal.addEventListener('abort', () => { aborted++; }, { once: true });
          return unused;
        },
        'Row.failure': parent => idOf(parent) % 2 === 0 ? fieldFailure('Unavailable') : 1,
      },
    });
    return { result, aborted };
  }
  const faultData = faultRoot.rows.map(({ id }) => id % 2 === 0 ? null : { pending: id, failure: 1 });
  const faultErrors = faultRoot.rows.filter(({ id }) => id % 2 === 0).map(({ id }) => ({
    message: 'Unavailable', path: ['rows', id, 'failure'], extensions: { coordinate: 'Row.failure' },
  }));
  const withSignals = () => runFaults(true);
  const withoutSignals = () => runFaults(false);
  const expectedFaults = { data: { rows: faultData }, errors: faultErrors };
  assert.deepEqual(JSON.parse(JSON.stringify(await withSignals())), { result: expectedFaults, aborted: faultErrors.length });
  assert.deepEqual(JSON.parse(JSON.stringify(await withoutSignals())), { result: expectedFaults, aborted: 0 });

  const streamSchema = withIncrementalDirectives(makeSchema(`
    type Query { rows(offset: Int!): [Row!]! }
    type Row { shifted(increment: Int!): Int! }
  `));
  const streamDocument = parse(`query Stream($offset: Int!, $increment: Int!) {
    rows(offset: $offset) @stream(initialCount: 1) { shifted(increment: $increment) }
  }`);
  const streamRoot = {
    rows({ offset }: { offset: number }) {
      return Array.from({ length: 96 }, (_, id) => ({
        shifted({ increment }: { increment: number }) { return id + offset + increment; },
      }));
    },
  };
  async function runStream() {
    const result = await executeIncrementally({
      schema: streamSchema, document: streamDocument, root: streamRoot,
      variables: { offset: 10, increment: 7 }, validate: false,
    });
    assert(Symbol.asyncIterator in result);
    const rows = [];
    for await (const payload of result) {
      if ('data' in payload) rows.push(...(payload.data as { rows: unknown[] }).rows);
      if ('incremental' in payload) {
        for (const patch of payload.incremental ?? []) if (patch.items) rows.push(...patch.items);
      }
    }
    return JSON.stringify(rows);
  }
  assert.equal(await runStream(), JSON.stringify(Array.from({ length: 96 }, (_, id) => ({ shifted: id + 17 }))));

  return [
    { workload: 'abstract result 1000', cases: abstractCases },
    { workload: 'null pending sibling columns', cases: [
      { name: 'gqqql', asynchronous: true, run: withSignals },
      { name: 'gqqql without signals', asynchronous: true, run: withoutSignals },
    ] },
    { workload: 'stream items with arguments', cases: [{ name: 'gqqql', asynchronous: true, run: runStream }] },
  ];
}
