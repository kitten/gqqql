import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0009#operation-recipes
import { parse } from '@gqqql/query-parser';
import { resolveSecurity } from '../security';
import { withIncrementalDirectives } from '@gqqql/schema';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';
import { CachedDocument, standardValidationHit } from '../document';

const attempts = vi.hoisted(() => vi.fn());
vi.mock('@gqqql/execution/internal', async load => {
  const actual = await load<typeof import('@gqqql/execution/internal')>();
  return { ...actual, executeValidated(...args: Parameters<typeof actual.executeValidated>) {
    attempts(args[1]);
    return actual.executeValidated(...args);
  } };
});

const sdl = 'type Query { row: Row echo(value: Int): Int } type Row { id: Int label: String }';
const schema = buildTestSchema(sdl);
const host = { context: undefined };

afterEach(() => vi.restoreAllMocks());

test('admits a bounded recipe only on default FIFO stamp hits', async () => {
  const source = { query: '{ row { id } }' };
  const run = createRunner({ schema, security: { limits: { maxAliasesPerOperation: 256 } } });
  for (const options of [
    { parseCache: new Map() },
    { parseCache: false as const },
    { validationRules: [() => ({})] },
    { scalars: new Map() },
    { schema: withIncrementalDirectives(schema) },
    { trustedDocuments: new Map([['row', source.query]]) },
  ]) {
    const excluded = createRunner({ schema, ...options });
    const input = 'trustedDocuments' in options ? { documentId: 'row' } : source;
    attempts.mockClear();
    for (let i = 0; i < 6; i++) {
      expect((await excluded.runOperation(input, host)).phase).toBe('execution');
    }
    expect(attempts.mock.calls.map(args => args[0])).toEqual('schema' in options ? [] : Array(6).fill(false));
  }
  attempts.mockClear();
  for (let i = 0; i < 5; i++) await run.runOperation(source, host);
  await run(new Request('http://localhost/graphql?' + new URLSearchParams(source), { headers: { 'GraphQL-Require-Preflight': '1' } }));
  expect(attempts.mock.calls.map(args => args[0])).toEqual([false, true, true, true, true, true]);
});

test('holds validation proof separately from executor plan reuse', () => {
  const policy = resolveSecurity(schema, undefined, false);
  const read = CachedDocument.createParseFIFO(parse, policy);
  const source = 'query A { row { id } } query B { echo(value: 2) }';
  const document = read(source);
  const other = buildTestSchema(sdl);
  expect(CachedDocument.validateStandard(schema, document, policy, true)).not.toBe(standardValidationHit);
  expect(CachedDocument.validateStandard(schema, read(source), policy, true)).toBe(standardValidationHit);
  expect(CachedDocument.validateStandard(other, document, policy, true)).not.toBe(standardValidationHit);
  expect(CachedDocument.validateStandard(other, document, policy, true)).toBe(standardValidationHit);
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
    expect(result).toEqual({ data: { echo: i, row: show ? { id: 1, label: 'label' } : { id: 1 } } });
  }
});

test('shares readonly selections and merges while resolving abstract values with fresh scopes', async () => {
  const schema = buildTestSchema(`
    type Query { item: Item }
    interface Item { id: Int }
    type First implements Item { id: Int label: String }
    type Second implements Item { id: Int other: String }
  `);
  const query = '{ item { id ...Fields } item { id } } fragment Fields on Item { ... on First { label } ... on Second { other } }';
  const views = new Set<object>();
  const scopes = new Set<object>();
  const merges: object[] = [];
  const sets: object[] = [];
  const run = createRunner({
    schema,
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
