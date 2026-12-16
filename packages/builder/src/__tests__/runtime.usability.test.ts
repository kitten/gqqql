// @ref LLP 0019#builder-composition-and-native-bundle
import { expect, it } from 'vitest';
import { execute, subscribe, fieldFailure, lazy, orderResults } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { printSchema, schemaFromSDL } from '@gqqql/schema/internal';
import * as builder from '../index';

const t = builder.createBuilder();
const Query = t.objectRef<{}>()('Query');

it('exposes the native helpers and prints metadata like the equivalent SDL', () => {
  expect(builder.Kind.String).toBeDefined();
  expect(builder.fieldFailure).toBe(fieldFailure);
  expect(builder.lazy).toBe(lazy);
  expect(builder.orderResults).toBe(orderResults);
  const Color = t.enumRef<'RED' | 'BLUE'>()('Color');
  const color = t.enum(Color, {
    values: [
      { name: 'RED', value: undefined },
      { name: 'BLUE', description: 'Cool', deprecationReason: 'Use RED' },
    ],
  });
  const Filter = t.inputRef<{ old?: string | null }>()('Filter');
  const filter = t.input(Filter, {
    fields: f => ({ old: f.string({ deprecationReason: 'Removed soon' }) }),
  });
  const URL = t.scalarRef<never, string>()('URL');
  const url = t.scalar(URL, {
    specifiedByURL: 'https://example.org',
    coerceResult: value => value || undefined,
  });
  const query = t.object(Query, {
    fields: f => ({
      link: f.field({
        type: URL,
        args: {
          filter: t.arg({ type: Filter, deprecationReason: 'Use color' }),
          color: t.arg({ type: Color, default: 'RED' }),
        },
        resolve: () => 'ok',
      }),
    }),
  });
  const bundle = t.schema({ query, types: [color, filter, url] });
  const twin = schemaFromSDL(
    parseSchema(`
    type Query { link(filter: Filter @deprecated(reason: "Use color"), color: Color = RED): URL }
    enum Color { RED """Cool""" BLUE @deprecated(reason: "Use RED") }
    input Filter { old: String @deprecated(reason: "Removed soon") }
    scalar URL @specifiedBy(url: "https://example.org")
  `),
  );
  expect(builder.printSDL(bundle)).toBe(printSchema(twin));
  const document = parse(`{
    color: __type(name: "Color") { enumValues(includeDeprecated: true) { name description deprecationReason } }
    filter: __type(name: "Filter") { inputFields(includeDeprecated: true) { name deprecationReason } }
    url: __type(name: "URL") { specifiedByURL }
    query: __type(name: "Query") { fields { args(includeDeprecated: true) { name deprecationReason } } }
  }`);
  const introspection = execute({ ...bundle, document });
  expect(introspection).toEqual(execute({ schema: twin, document }));
  expect(introspection).toMatchObject({ data: { url: { specifiedByURL: 'https://example.org' } } });
  expect(execute({ ...bundle, document: parse('{ link }') })).toEqual({ data: { link: 'ok' } });
});

it('uses native typename, numeric ID and subscription property reads', async () => {
  type Item = { __typename: 'Item'; id: number | string };
  const Item = t.objectRef<Item>()('Item');
  const item = t.object(Item, { fields: f => ({ id: f.id({ nonNull: true }) }) });
  const Result = t.unionRef<Item>()('Result');
  const result = t.union(Result, { types: [Item] });
  const query = t.object(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  const subscription = t.subscription(t.objectRef<{}>()('Subscription'), {
    fields: f => ({
      changed: f.subscription(
        async function* () {
          yield { changed: { __typename: 'Item' as const, id: 42 } };
        },
        { type: Result },
      ),
    }),
  });
  const bundle = t.schema({ query, subscription, types: [item, result] });
  expect(bundle.abstractResolvers).toBeUndefined();
  expect(bundle.resolvers).toBeUndefined();
  expect(bundle.plainResolvers?.['Subscription.changed']).toBeUndefined();
  const stream = await subscribe({
    ...bundle,
    document: parse('subscription { changed { ...on Item { id } } }'),
  });
  if (!('next' in stream)) throw new Error('Expected a subscription stream');
  expect(await stream.next()).toMatchObject({ value: { data: { changed: { id: '42' } } } });
  await stream.return?.();
});

it('rejects deprecation of required inputs while allowing non-null inputs with defaults', () => {
  const unsafe = t as any;
  expect(() =>
    unsafe.object(Query, {
      fields: (f: any) => ({
        ok: f.boolean({
          args: {
            old: unsafe.arg({ type: t.string, nonNull: true, deprecationReason: 'Use new' }),
          },
          resolve: () => true,
        }),
      }),
    }),
  ).toThrow(/old.*required/i);
  const Filter = t.inputRef<{ old: string }>()('Filter');
  expect(() =>
    unsafe.input(Filter, {
      fields: (f: any) => ({ old: f.string({ nonNull: true, deprecationReason: 'Use new' }) }),
    }),
  ).toThrow(/Filter.old.*required/i);
  t.input(Filter, {
    fields: f => ({ old: f.string({ nonNull: true, default: '', deprecationReason: 'Use new' }) }),
  });
});

it('diagnoses missing objectRef parentheses and rejects complete definition recall immediately', () => {
  const unsafe = t as any;
  expect(() => unsafe.objectRef('Query')).toThrow("t.objectRef<Model>()('Name')");
  const color = t.enum(t.enumRef<'RED'>()('Color'), { values: ['RED'] });
  const slug = t.scalar(t.scalarRef<string>()('Slug'), { coerceResult: value => value });
  const input = t.input(t.inputRef<{ name?: string | null }>()('Filter'), {
    fields: f => ({ name: f.string() }),
  });
  const union = t.union(t.unionRef<{}>()('Result'), { types: [Query], resolveType: () => 'Query' });
  expect(() => unsafe.enum(color, { values: ['RED'] })).toThrow('Cannot recall enum Color');
  expect(() => unsafe.scalar(slug, {})).toThrow('Cannot recall scalar Slug');
  expect(() =>
    unsafe.input(input, {
      fields: () => {
        throw new Error('fields called');
      },
    }),
  ).toThrow('Cannot recall input Filter');
  expect(() => unsafe.union(union, { types: [Query] })).toThrow('Cannot recall union Result');
});

it('rejects distinct input definitions while allowing the same definition twice', () => {
  const Filter = t.inputRef<{ a?: string | null }>()('Filter');
  const query = t.object(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  const a = t.input(Filter, { fields: f => ({ a: f.string() }) });
  const duplicate = t.input(Filter, { fields: f => ({ a: f.string() }) });
  const b = (t as any).input(Filter, { fields: (f: builder.InputBuilder) => ({ b: f.string() }) });
  expect(() => t.schema({ query, types: [a, a] })).not.toThrow();
  expect(() => t.schema({ query, types: [a, duplicate] })).toThrow('Duplicate field Filter.a');
  expect(() => t.schema({ query, types: [a, b] })).toThrow('Duplicate input definition for Filter');
});

it('names missing declarations and unsupported defaults at untyped boundaries', () => {
  const unsafe = t as any;
  const query = t.object(Query, { fields: f => ({ ok: f.boolean({ resolve: () => true }) }) });
  expect(() => unsafe.schema({ query })).toThrow('types: []');
  expect(() => unsafe.object(undefined, {})).toThrow('Expected a builder ref');
  expect(() => unsafe.arg({ type: [t.inputRef<{}>()('Filter')], default: [] })).toThrow(
    /Filter.*defaultLiteral/,
  );
  expect(() => unsafe.arg({ type: t.scalarRef<string>()('Slug'), default: null })).toThrow(
    /Slug.*defaultLiteral/,
  );
  expect(() =>
    unsafe.enum(t.enumRef<'RED'>()('Color'), { values: [{ name: 'RED', value: 1 }] }),
  ).toThrow('Color.RED');
});

it('diagnoses the obsolete single-options subscription call at untyped boundaries', () => {
  const unsafe = t as any;
  expect(() =>
    unsafe.subscription(t.objectRef<{}>()('Subscription'), {
      fields: (f: any) => ({
        changed: f.subscription({
          type: t.string,
          subscribe: async function* () {
            yield { changed: 'ok' };
          },
        }),
      }),
    }),
  ).toThrow('f.subscription(subscribe, options)');
});
