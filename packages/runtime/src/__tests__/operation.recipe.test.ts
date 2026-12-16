import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0009#operation-recipes
import { parse } from '@gqqql/query-parser';
import { resolveSecurity } from '../security';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import { createWebSocketRunner, graphqlTransportWs } from '../websocket';
import { CachedDocument, standardValidationHit } from '../document';

const attempts = vi.hoisted(() => vi.fn());
vi.mock('@gqqql/execution/internal', async load => {
  const actual = await load<typeof import('@gqqql/execution/internal')>();
  return {
    ...actual,
    executeValidated(...args: Parameters<typeof actual.executeValidated>) {
      attempts(args[1]);
      return actual.executeValidated(...args);
    },
  };
});

const sdl = 'type Query { row: Row echo(value: Int): Int } type Row { id: Int label: String }';
const schema = buildTestSchema(sdl);
const host = { context: undefined };

test('admits a bounded recipe only for eligible default FIFO documents', async () => {
  const source = { query: '{ row { id } }' };
  for (const options of [
    { parseCache: new Map() },
    { parseCache: false as const },
    { additionalRules: [() => ({})] },
    { trustedDocuments: new Map([['row', source.query]]), parseCache: false as const },
  ]) {
    const excluded = createRunner({ schema, ...options });
    const input = 'trustedDocuments' in options ? { documentId: 'row' } : source;
    attempts.mockClear();
    for (let i = 0; i < 6; i++) {
      expect((await excluded.runOperation(input, host)).phase).toBe('execution');
    }
    expect(attempts.mock.calls.map(args => args[0])).toEqual(Array(6).fill(false));
  }
  for (const active of [schema, withIncrementalDirectives(schema)]) {
    const run = createRunner({
      schema: active,
      security: { limits: { maxAliasesPerOperation: 256 } },
    });
    attempts.mockClear();
    for (let i = 0; i < 5; i++) await run.runOperation(source, host);
    await run(
      new Request('http://localhost/graphql?' + new URLSearchParams(source), {
        headers: { 'GraphQL-Require-Preflight': '1' },
      }),
    );
    expect(attempts.mock.calls.map(args => args[0])).toEqual([false, true, true, true, true, true]);
  }
});

test.each([false, true])(
  'requires WebSocket admission proof for reuse (trusted %s)',
  async trusted => {
    const query = '{ row { id } }';
    const connection = createWebSocketRunner({
      schema,
      trustedDocuments: trusted ? new Map([['row', query]]) : undefined,
    })({ protocol: graphqlTransportWs, send() {}, close: vi.fn() });
    await connection.receive('{"type":"connection_init"}');
    attempts.mockClear();
    const payload = trusted ? { documentId: 'row' } : { query };
    for (let i = 0; i < 3; i++)
      await connection.receive(JSON.stringify({ type: 'subscribe', id: '1', payload }));
    expect(attempts.mock.calls.map(args => args[0])).toEqual([trusted, true, true]);
    connection.closed();
  },
);

test('skips recipe lookup for trusted sources too large for the FIFO', async () => {
  const query = '{ row { id } }';
  const large = query + ' '.repeat(8 * 1024 * 1024);
  const run = createRunner({
    schema,
    trustedDocuments: new Map([
      ['large', large],
      ['small', query],
    ]),
  });
  attempts.mockClear();
  for (const documentId of ['small', 'large', 'large', 'small']) {
    expect((await run.runOperation({ documentId }, host)).phase).toBe('execution');
  }
  expect(attempts.mock.calls.map(args => args[0])).toEqual([true, false, false, true]);
});

test.each([false, true])(
  'binds fresh scalar variables on warm recipes (trusted %s)',
  async trusted => {
    const query = 'query($key: Key!) { lookup(key: $key) }';
    const run = createRunner({
      schema: buildTestSchema('scalar Key type Query { lookup(key: Key!): Int }'),
      trustedDocuments: trusted ? new Map([['lookup', query]]) : undefined,
      scalars: new Map([['Key', { coerceInput: value => Number(value) + 1 }]]),
      resolvers: { 'Query.lookup': (_, args) => args.key },
    });
    attempts.mockClear();
    const input = trusted ? { documentId: 'lookup' } : { query };
    for (let i = 0; i < 6; i++) {
      const { result } = await run.runOperation({ ...input, variables: { key: String(i) } }, host);
      expect(result).toEqual({ data: { lookup: i + 1 } });
    }
    expect(attempts.mock.calls.map(args => args[0])).toEqual([
      trusted,
      true,
      true,
      true,
      true,
      true,
    ]);
  },
);

test('holds validation proof separately from executor plan reuse', () => {
  const policy = resolveSecurity(schema, undefined, false);
  const read = CachedDocument.createParseFIFO(parse, policy);
  const source = 'query A { row { id } } query B { echo(value: 2) }';
  const document = read(source);
  const other = buildTestSchema(sdl);
  expect(CachedDocument.validateStandard(schema, document, policy, true)).not.toBe(
    standardValidationHit,
  );
  expect(CachedDocument.validateStandard(schema, read(source), policy, true)).toBe(
    standardValidationHit,
  );
  expect(CachedDocument.validateStandard(other, document, policy, true)).not.toBe(
    standardValidationHit,
  );
  expect(CachedDocument.validateStandard(other, document, policy, true)).toBe(
    standardValidationHit,
  );
});

test('recoerces arguments and evaluates variable-driven selection and merging on every hit', async () => {
  const run = createRunner({
    schema,
    root: { row: { id: 1, label: 'label' } },
    resolvers: { 'Query.echo': (_, args) => args.value },
  });
  const query = `query Test($n: Int!, $show: Boolean!) {
    echo(value: $n)
    row { id ... @include(if: $show) { id label } }
  }`;
  for (const [i, show] of [true, false, true, false, true, false, true].entries()) {
    const { result } = await run.runOperation({ query, variables: { n: i, show } }, host);
    expect(result).toEqual({
      data: { echo: i, row: show ? { id: 1, label: 'label' } : { id: 1 } },
    });
  }
});

test('shares readonly selections and merges while resolving abstract values with fresh scopes', async () => {
  const schema = buildTestSchema(`
    type Query { item: Item }
    interface Item { id: Int }
    type First implements Item { id: Int label: String }
    type Second implements Item { id: Int other: String }
  `);
  const query =
    '{ item { id ...Fields } item { id } } fragment Fields on Item { ... on First { label } ... on Second { other } }';
  const views = new Set<object>();
  const scopes = new Set<object>();
  const merges: object[] = [];
  const sets: object[] = [];
  const run = createRunner({
    schema,
    context: () => ({ type: 'First' }),
    resolvers: {
      'Query.item': (_, __, value: { type: string }, field) => {
        expect(views.has(field)).toBe(false);
        expect(scopes.has(field.children!.concrete)).toBe(false);
        expect(field.children!.concrete.has(field.parentType)).toBe(false);
        expect(field.children).toBe(field.children);
        expect(field.children!.sets).toHaveLength(2);
        expect(field.mergedNodes).toHaveLength(2);
        views.add(field);
        scopes.add(field.children!.concrete);
        merges.push(field.mergedNodes!);
        sets.push(field.children!.sets);
        return { type: value.type, id: 1, label: 'first', other: 'second' };
      },
    },
    abstractResolvers: { Item: value => (value as { type: string }).type },
  });
  for (const type of ['First', 'Second', 'First', 'Second', 'First', 'Second', 'First']) {
    const { result } = await run.runOperation({ query }, { context: { type } });
    const item = type === 'First' ? { id: 1, label: 'first' } : { id: 1, other: 'second' };
    expect(result).toEqual({ data: { item } });
  }
  for (const lists of [sets, merges]) {
    expect(lists[3]).not.toBe(lists[2]);
    for (const list of lists.slice(4)) expect(list).toBe(lists[3]);
  }
});

test('prepared trusted queries share field groups from the first request and bind fresh inputs', async () => {
  const query = `query Read($show: Boolean!) {
    row { id }
    row { label @include(if: $show) }
  }`;
  const merges: object[] = [];
  const run = createRunner({
    schema,
    prepareTrustedQueries: true,
    trustedDocuments: new Map([['read', query]]),
    context: () => ({ id: 0 }),
    resolvers: {
      'Query.row': (_, __, context: { id: number }, field) => {
        merges.push(field.mergedNodes!);
        return { id: context.id, label: 'visible' };
      },
    },
  });
  const input = { documentId: 'read' };
  await run.ready;
  expect(merges).toHaveLength(0);
  for (const id of [1, 2]) {
    const variables = { show: id === 1 };
    const { result } = await run.runOperation({ ...input, variables }, { context: { id } });
    expect(result).toEqual({ data: { row: id === 1 ? { id, label: 'visible' } : { id } } });
  }
  expect((await run.runOperation(input, { context: { id: 0 } })).result.errors).toBeDefined();
  expect(merges).toHaveLength(2);
  expect(merges[0]).toHaveLength(2);
  expect(merges[1]).toBe(merges[0]);
});
