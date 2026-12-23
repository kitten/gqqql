import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { SelectionIndex, RequestFields } from '../selection';
import {
  execute,
  executeIncrementally,
  getSelection,
  SelectionLimitError,
  type FieldResolver,
  type IncrementalPayload,
  type ResolverField,
  type ResolverSelection,
} from '../index';
import { findOperationRecipe, useOperationRecipe } from '../operation-recipe';
import { collectFields, plan } from '../plan';

const schema = buildTestSchema(`
  type Query { row: Row rows: [Row] }
  type Row { a: Int b: Int next: Row }
`);
const document = parse(`
  query($show: Boolean!) {
    row { first: next { same: a } first: next { ...Bits } ... on Row { second: next { same: b } } }
    row { alias: a @skip(if: $show) ...Bits @include(if: $show) }
  }
  fragment Bits on Row { b @include(if: $show) }
`);

it('collects repeated keys together and keeps aliases in separate response groups', () => {
  const operation = plan(schema, document);
  const variables = { show: true };
  const [row] = collectFields(operation, operation.root, operation.rootType, variables);
  const type = operation.schema.types.get('Row')!;
  if (type.kind !== Kind.ObjectType) throw Error();
  const children = collectFields(operation, row.children!, type, variables);
  expect(children.map(field => [field.name, field.responseKey])).toEqual([
    ['next', 'first'],
    ['next', 'second'],
    ['b', 'b'],
  ]);
  expect(children[0].mergedNodes).toHaveLength(2);
  expect(
    children
      .slice(0, 2)
      .map(field =>
        collectFields(operation, field.children!, type, variables).map(child => child.name),
      ),
  ).toEqual([['a', 'b'], ['b']]);
});

it('reads one prepared concrete group without a request map and charges its merged sets', async () => {
  const query = parse('{ row { a } row { b } }');
  for (let i = 0; i < 2; i++) await execute({ schema, document: query });
  const recipe = findOperationRecipe(query, schema, null)!;
  const operation = useOperationRecipe(schema, query, recipe);
  const [row] = collectFields(operation, operation.root, operation.rootType, {});
  const fields = new RequestFields(operation, {});
  const limited = new SelectionIndex(fields, 5).view(row);
  expect(() => limited.names()).toThrow(SelectionLimitError);
  const complete = new SelectionIndex(fields, 6).view(row);
  expect(complete.names()).toEqual(['a', 'b']);
  expect(complete.has('b')).toBe(true);
  expect(fields.fields).toBeUndefined();
});

it('keeps child order and identity when two aliases grow into a larger group', async () => {
  const query = parse(`{
    row {
      x: next { b }
      y: next { a }
      z: next { next { a } }
      w: next { next { b } __typename }
    }
  }`);
  for (let i = 0; i < 3; i++) {
    const result = await execute({
      schema,
      document: query,
      resolvers: {
        'Query.row': (_parent, _args, _context, info) => {
          const selection = getSelection(info);
          const next = selection.at('next');
          expect(new Map(selection).get('next')).toBe(next);
          expect(next.names()).toEqual(['b', 'a', 'next', '__typename']);
          expect(next.at('next').names()).toEqual(['a', 'b']);
          expect(next.forType('Row').names()).toEqual(next.names());
          return { next: { a: 1, b: 2, next: { a: 3, b: 4 } } };
        },
      },
    });
    expect(result).toEqual({
      data: {
        row: {
          x: { b: 2 },
          y: { a: 1 },
          z: { next: { a: 3 } },
          w: { next: { b: 4 }, __typename: 'Row' },
        },
      },
    });
  }
});

it('adopts groups collected before the first lookup and keeps retained metadata usable', async () => {
  const query = parse(`query($show: Boolean!) {
    row { next @include(if: $show) { a } b }
  }`);
  const retained: ResolverField[] = [];
  for (const show of [true, false, true, false]) {
    const result = await execute({
      schema,
      document: query,
      variables: { show },
      resolvers: {
        'Query.row': (_parent, _args, _context, info) => {
          retained.push(info);
          return { b: 2 };
        },
      },
      batchResolvers: {
        'Row.next': (info, parents) => {
          const selection = getSelection(retained.at(-1)!);
          expect(selection.at('next')).toBe(getSelection(info));
          expect(selection.has('next', 'a')).toBe(true);
          return parents.map(() => ({ a: 1 }));
        },
      },
    });
    expect(result).toEqual({ data: { row: show ? { next: { a: 1 }, b: 2 } : { b: 2 } } });
  }
  for (const info of retained) {
    expect(info.children).toBe(info.children);
    expect(getSelection(info).names()).toEqual(info.variables.show ? ['next', 'b'] : ['b']);
  }
});

it('matches schema names against actual children across aliases and alternating warm requests', async () => {
  const observations: ResolverSelection[] = [];
  for (const show of [false, true, false, true]) {
    const calls: string[][] = [];
    const read: FieldResolver = (_parent, _args, _context, field) => {
      calls.push([String(field.path()[1]), field.name]);
      return field.name === 'next' ? {} : 1;
    };
    const result = await execute({
      schema,
      document,
      validate: true,
      variables: { show },
      resolvers: {
        'Query.row': (_parent, _args, _context, field) => {
          expect('selection' in field).toBe(false);
          expect(getSelection(field).has('next', 'b')).toBe(true);
          observations.push(getSelection(field));
          return {};
        },
        'Row.next': read,
        'Row.a': read,
        'Row.b': read,
      },
    });
    expect(result.errors).toBeUndefined();
    const selection = observations.at(-1)!;
    expect(selection.has('next')).toBe(true);
    expect(selection.has('first')).toBe(false);
    expect(selection.has('alias')).toBe(false);
    expect(selection.has('a')).toBe(!show);
    expect(selection.has('b')).toBe(show);
    expect(selection.has('next', 'same')).toBe(false);
    expect(selection.has('next', 'a')).toBe(true);
    expect(selection.has('next', 'b')).toBe(true);
    expect(selection.names()).toEqual(['next', show ? 'b' : 'a']);
    expect(selection.at('next').names()).toEqual(['a', 'b']);
    const entries = [...selection];
    expect(entries.map(([name]) => name)).toEqual(selection.names());
    expect(entries[0][1]).toBe(selection.at('next'));
    expect(Array.from(entries[0][1], ([name]) => name)).toEqual(['a', 'b']);
    expect([...entries[1][1]]).toEqual([]);
    expect([...selection.at('absent')]).toEqual([]);
    expect(calls).toEqual([
      ['first', 'next'],
      ['second', 'next'],
      show ? ['b', 'b'] : ['alias', 'a'],
      ['first', 'a'],
      ...(show ? [['first', 'b']] : []),
      ['second', 'b'],
    ]);
  }
  expect(findOperationRecipe(document, schema, null)).toBeDefined();
  expect(observations[0].has('b')).toBe(false);
});

it('reuses inspected groups in initial and streamed rows only when no defer is active', async () => {
  const incremental = withIncrementalDirectives(schema);
  const query = parse(`query($late: Boolean!) {
    rows @stream(initialCount: 1) {
      next { a }
      ... on Row @defer(if: $late) { b }
    }
  }`);
  for (const late of [false, true, false, true]) {
    let planned: ResolverSelection | undefined;
    const executed: ResolverSelection[] = [];
    const result = await executeIncrementally({
      schema: incremental,
      document: query,
      variables: { late },
      resolvers: {
        'Query.rows': (_parent, _args, _context, info) => {
          const selection = getSelection(info);
          expect(selection.names()).toEqual(['next', 'b']);
          planned = selection.at('next');
          expect(planned.names()).toEqual(['a']);
          return [{ b: 2 }, { b: 3 }];
        },
        'Row.next': (_parent, _args, _context, info) => {
          executed.push(getSelection(info));
          return { a: 1 };
        },
      },
    });
    if (!('next' in result)) throw Error(JSON.stringify(result));
    const payloads: IncrementalPayload[] = [];
    for await (const payload of result) payloads.push(payload);
    const next = { a: 1 };
    expect(payloads[0].data).toEqual({ rows: [late ? { next } : { next, b: 2 }] });
    expect(executed).toHaveLength(2);
    if (late) {
      const patches = payloads.flatMap(payload => payload.incremental ?? []);
      expect(patches.flatMap(patch => patch.data ?? [])).toEqual([{ b: 2 }, { b: 3 }]);
      expect(patches.flatMap(patch => patch.items ?? [])).toEqual([{ next }]);
    } else {
      expect(executed[0]).toBe(planned);
      expect(executed[1]).toBe(planned);
      expect(payloads[1]).toMatchObject({ incremental: [{ items: [{ next, b: 3 }] }] });
    }
  }
  expect(findOperationRecipe(query, incremental, null)).toBeDefined();
});

it('preserves stream suppression on inspected repeated response keys', async () => {
  const result = await executeIncrementally({
    schema: withIncrementalDirectives(
      buildTestSchema('type Query { row: Row } type Row { values: [Int] }'),
    ),
    document: parse('{ row { values @stream(initialCount: 1) values } }'),
    resolvers: {
      'Query.row': (_parent, _args, _context, info) => {
        expect(getSelection(info).names()).toEqual(['values']);
        return { values: [1, 2] };
      },
    },
  });
  expect(result).toEqual({ data: { row: { values: [1, 2] } } });
});

it('iterates independently after an early exit and requires original resolver metadata', async () => {
  const result = await execute({
    schema,
    document: parse('{ row { x: next { a } b y: next { b } } }'),
    resolvers: {
      'Query.row': (_parent, _args, _context, info) => {
        expect(() => getSelection({ ...info })).toThrow(TypeError);
        const selection = getSelection(info);
        for (const [name, child] of selection) {
          expect(name).toBe('next');
          expect(child.names()).toEqual(['a', 'b']);
          expect(child).toBe(selection.at(name));
          break;
        }
        expect(Array.from(selection, ([name]) => name)).toEqual(['next', 'b']);
        return {};
      },
      'Row.b': (_parent, _args, _context, info) => {
        expect([...getSelection(info)]).toEqual([]);
        return 1;
      },
    },
  });
  expect(result).toEqual({ data: { row: { x: null, b: 1, y: null } } });
});

it('shares a projection across batch positions and returns stable empty views for missing paths', async () => {
  const batch = vi.fn((field: ResolverField, parents: readonly unknown[]) => {
    const selection = getSelection(field);
    expect(getSelection(field)).toBe(selection);
    expect(selection.at()).toBe(selection);
    expect(selection.has()).toBe(false);
    expect(selection.has('a')).toBe(true);
    expect(selection.has('a', 'b')).toBe(false);
    expect(selection.has('constructor')).toBe(false);
    expect(selection.forType('Row').names()).toEqual(['a', 'next']);
    expect(selection.forType('Query').names()).toEqual([]);
    expect(selection.at('next', 'next').names()).toEqual(['b']);
    expect(selection.at('missing').at('next').forType('Row').names()).toEqual([]);
    expect(selection.at('a').has('b')).toBe(false);
    expect(selection.names()).toBe(selection.names());
    expect(Array.from(getSelection(field), ([name]) => name)).toEqual(['a', 'next']);
    return parents.map(() => ({ a: 1 }));
  });
  expect(
    await execute({
      schema,
      document: parse('{ rows { next { a next { next { b } } } } }'),
      root: { rows: [{}, {}] },
      batchResolvers: {
        'Row.next': (field, parents) =>
          field.path().length === 3 ? batch(field, parents) : parents.map(() => null),
      },
    }),
  ).toEqual({ data: { rows: [{ next: { a: 1, next: null } }, { next: { a: 1, next: null } }] } });
  expect(batch).toHaveBeenCalledTimes(1);
  expect(batch.mock.calls[0][1]).toHaveLength(2);
});

const abstractSchema = buildTestSchema(`
  type Query { hits: [Hit] }
  union Hit = Book | Film
  interface Work { id: Int }
  type Book implements Work { id: Int pages: Int author: Person }
  type Film implements Work { id: Int minutes: Int author: Studio }
  type Person { name: String }
  type Studio { city: String }
`);

it('uses a sole prepared group only for its concrete type on a mixed abstract scope', async () => {
  const query = parse(`query($show: Boolean!) {
    hits {
      ... on Book { pages @include(if: $show) }
      ... on Film { minutes }
    }
  }`);
  for (const show of [false, true, false, true]) {
    const result = await execute({
      schema: abstractSchema,
      document: query,
      variables: { show },
      resolvers: {
        'Query.hits': (_parent, _args, _context, info) => {
          const selection = getSelection(info);
          expect(selection.forType('Film').names()).toEqual(['minutes']);
          expect(selection.forType('Book').names()).toEqual(show ? ['pages'] : []);
          expect(selection.names()).toEqual(show ? ['pages', 'minutes'] : ['minutes']);
          return [
            { __typename: 'Book', pages: 7 },
            { __typename: 'Film', minutes: 9 },
          ];
        },
      },
    });
    expect(result).toEqual({ data: { hits: [show ? { pages: 7 } : {}, { minutes: 9 }] } });
  }
  expect(findOperationRecipe(query, abstractSchema, null)).toBeTruthy();
});

it('unions concrete alternatives without mixing response keys, then narrows on either side of a path', async () => {
  const select = parse(`{
    hits {
      tag: __typename
      ... on Work { id }
      ... on Book { length: pages author { name } }
      ...FilmFields
    }
  }
  fragment FilmFields on Film { length: minutes author { city } }`);
  const types = vi.fn((value: unknown, _context: unknown, field: ResolverField) => {
    const { type } = value as { type: string };
    expect(getSelection(field).forType(type).has('id')).toBe(true);
    return type;
  });
  const calls: string[] = [];
  const read: FieldResolver = (_parent, _args, _context, field) => {
    calls.push(field.coordinate!);
    return field.children ? {} : field.namedReturnType?.name === 'String' ? 'x' : 1;
  };
  const result = await execute({
    schema: abstractSchema,
    document: select,
    validate: true,
    resolvers: {
      'Query.hits': (_parent, _args, _context, field) => {
        const selection = getSelection(field);
        expect(types).not.toHaveBeenCalled();
        expect(selection.names()).toEqual(['__typename', 'id', 'pages', 'author', 'minutes']);
        expect(selection.has('length')).toBe(false);
        expect(selection.at('author').names()).toEqual(['name', 'city']);
        expect(selection.at('author').forType('Studio').names()).toEqual(['city']);
        const book = selection.forType('Book');
        expect(book.names()).toEqual(['__typename', 'id', 'pages', 'author']);
        expect(book.at('author').names()).toEqual(['name']);
        expect(new Map(book).get('author')!.names()).toEqual(['name']);
        expect([...book.forType('Film')]).toEqual([]);
        expect(book.forType('Film').names()).toEqual([]);
        expect(selection.forType('Film').has('author', 'name')).toBe(false);
        expect(selection.forType('Work').names()).toEqual([]);
        expect(selection.forType('Missing').names()).toEqual([]);
        expect(selection.forType('Person').names()).toEqual([]);
        return [{ type: 'Film' }, { type: 'Book' }];
      },
      'Film.id': read,
      'Film.minutes': read,
      'Film.author': read,
      'Book.id': read,
      'Book.pages': read,
      'Book.author': read,
      'Studio.city': read,
      'Person.name': read,
    },
    abstractResolvers: { Hit: types },
  });
  expect(result.errors).toBeUndefined();
  expect(types).toHaveBeenCalledTimes(2);
  expect(calls).toEqual([
    'Film.id',
    'Film.minutes',
    'Film.author',
    'Book.id',
    'Book.pages',
    'Book.author',
    'Studio.city',
    'Person.name',
  ]);
});

it('charges each alternative before collection and shares one budget across paths and narrowing', () => {
  const operation = plan(
    abstractSchema,
    parse('{ hits { ... on Film { minutes } ... on Book { pages } } }'),
  );
  const [hits] = collectFields(operation, operation.root, operation.rootType, {});
  const fields = new RequestFields(operation, {});
  const index = new SelectionIndex(fields, 1);
  const view = index.view(hits);
  const iterator = view[Symbol.iterator]();
  expect(() => iterator.next()).toThrow(SelectionLimitError);
  expect(() => view.has('pages')).toThrow(SelectionLimitError);
  expect(fields.fields).toBeUndefined();
  expect(() => view.names()).toThrow(SelectionLimitError);

  const limited = new SelectionIndex(fields, 7).view(hits);
  const film = limited.forType('Film');
  expect(film.has('minutes')).toBe(true);
  expect(limited.forType('Film')).toBe(film);
  expect(() => limited.forType('Book').has('pages')).toThrow(SelectionLimitError);
  expect(() => limited.at('pages')).toThrow(SelectionLimitError);
  expect(film.names()).toEqual(['minutes']);
});

it('only expands requested levels and never publishes a partial level on exhaustion', () => {
  const operation = plan(schema, parse('{ row { next { a b @skip(if: true) } } rows { b } }'));
  const [row, rows] = collectFields(operation, operation.root, operation.rootType, {});
  const fields = new RequestFields(operation, {});
  const index = new SelectionIndex(fields, 8);
  const view = index.view(row);
  const entries = view[Symbol.iterator]();
  expect(fields.fields).toBeUndefined();
  const first = entries.next();
  if (first.done) throw Error('Missing child');
  expect(first.value[0]).toBe('next');
  expect(first.value[1]).toBe(view.at('next'));
  expect(entries.next().done).toBe(true);
  expect(view.has('next')).toBe(true);
  expect(view.names()).toEqual(['next']);
  expect(fields.fields?.size).toBe(1);
  expect(() => view.has('next', 'a')).toThrow(SelectionLimitError);
  expect(() => view.at('next').names()).toThrow(SelectionLimitError);
  expect(() => [...first.value[1]]).toThrow(SelectionLimitError);
  expect(new Map(view).get('next')).toBe(first.value[1]);
  expect(() => index.view(rows).has('b')).toThrow(SelectionLimitError);
  expect(view.has('next')).toBe(true);
  const type = operation.schema.types.get('Row')!;
  if (type.kind !== Kind.ObjectType) throw Error();
  expect(fields.fieldsFor(rows.children!, type)).toHaveLength(1);
});
