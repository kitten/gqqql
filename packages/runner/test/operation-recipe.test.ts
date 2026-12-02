// @ref LLP 0009#operation-recipes
import { Kind, type Field } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { resolveSecurity } from '../src/security';
import { schemaFromSDL, withIncrementalDirectives } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { afterEach, expect, test, vi } from 'vitest';
import { createRunner } from '../src';
import { createParseFIFO, recipeOwner, RecipeStamp, standardValidationHit, validateStandard } from '../src/document';

const sdl = 'type Query { row: Row echo(value: Int): Int } type Row { id: Int label: String }';
const schema = schemaFromSDL(parseSchema(sdl));
const host = { context: undefined };

afterEach(() => vi.restoreAllMocks());

test('admits a bounded recipe only on default FIFO stamp hits', async () => {
  const reads = vi.spyOn(RecipeStamp.prototype, 'readRecipe');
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
    for (let i = 0; i < 6; i++) {
      expect((await excluded.runOperation(input, host)).phase).toBe('execution');
    }
  }
  for (let i = 0; i < 4; i++) await run.runOperation(source, host);
  expect(reads).not.toHaveBeenCalled();
  await run.runOperation(source, host);
  await run(new Request('http://localhost/graphql?' + new URLSearchParams(source), { headers: { 'GraphQL-Require-Preflight': '1' } }));
  expect(reads).toHaveBeenCalledTimes(2);
  expect(reads.mock.results[0].value).toBeTypeOf('function');
  expect(reads.mock.results[1].value).toBe(reads.mock.results[0].value);

  const large = { query: '{ row { ' + Array.from({ length: 256 }, (_, i) => 'key' + i + ': id').join(' ') + ' } }' };
  for (let i = 0; i < 6; i++) expect((await run.runOperation(large, host)).phase).toBe('execution');
  expect(reads).toHaveBeenCalledTimes(4);
  expect(reads.mock.results.slice(2).map(result => result.value)).toEqual([undefined, undefined]);
});

test('keys the bounded slot by exact schema and selected operation identity', () => {
  const policy = resolveSecurity(schema, undefined, false);
  const read = createParseFIFO(parse, policy);
  const source = 'query A { row { id } } query B { echo(value: 2) }';
  expect(() => recipeOwner(read(source))).toThrow(TypeError);
  const document = read(source);
  const [first, second] = document.definitions;
  if (first.kind !== Kind.Operation || second.kind !== Kind.Operation) throw Error('Expected operations.');
  const build = vi.fn((value: number) => Object.freeze({ value }));
  const other = schemaFromSDL(parseSchema(sdl));
  expect(validateStandard(schema, document, policy, true)).not.toBe(standardValidationHit);
  expect(() => recipeOwner(document)).toThrow(TypeError);
  for (let i = 0; i < 2; i++) expect(validateStandard(schema, document, policy, true)).not.toBe(standardValidationHit);
  expect(validateStandard(schema, document, policy, true)).toBe(standardValidationHit);
  const owner = recipeOwner(document);
  const initial = owner.readRecipe(schema, first, build, 1);
  expect(owner.readRecipe(schema, first, build, 2)).toBe(initial);
  expect(owner.readRecipe(schema, second, build, 3)).toBeUndefined();
  expect(owner.readRecipe(other, second, build, 4)).toBeUndefined();
  for (let i = 0; i < 3; i++) expect(validateStandard(other, document, policy, true)).not.toBe(standardValidationHit);
  expect(validateStandard(other, document, policy, true)).toBe(standardValidationHit);
  expect(recipeOwner(document)).not.toBe(owner);
  expect(recipeOwner(document).readRecipe(other, second, build, 5)).toEqual({ value: 5 });
  expect(build.mock.calls).toEqual([[1], [5]]);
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

test('resolves abstract values again and isolates resolver-visible merge and scope data', async () => {
  const schema = schemaFromSDL(parseSchema(`
    type Query { item: Item }
    interface Item { id: Int }
    type First implements Item { id: Int label: String }
    type Second implements Item { id: Int other: String }
  `));
  const query = '{ item { id ...Fields } item { id } } fragment Fields on Item { ... on First { label } ... on Second { other } }';
  const views = new Set<object>();
  const scopes = new Set<object>();
  const merges = new Set<object>();
  const run = createRunner({
    schema,
    resolvers: {
      'Query.item': (_, __, value: { type: string }, field) => {
        expect(views.has(field)).toBe(false);
        expect(scopes.has(field.children!.concrete)).toBe(false);
        expect(field.children!.concrete.has(field.parentType)).toBe(false);
        expect(merges.has(field.mergedNodes!)).toBe(false);
        expect(field.mergedNodes).toHaveLength(2);
        views.add(field);
        scopes.add(field.children!.concrete);
        field.children!.concrete.set(field.parentType, new WeakMap());
        merges.add(field.mergedNodes!);
        (field.mergedNodes as Field[]).length = 0;
        Object.defineProperty(field, 'name', { value: 'local' });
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
});
