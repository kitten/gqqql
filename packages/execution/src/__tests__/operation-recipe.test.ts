import { inputDeadlineExceeded } from '../deadline';
import { executeValidated, operationCost, operationDeadline, responseLimits } from '../internal';
import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0009#operation-recipes
import { Kind, type Operation } from '@gqqql/ast';
import * as values from '@gqqql/values';
import { InputPlan } from '@gqqql/values/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import * as validation from '@gqqql/validation/internal';
import type { ValidationRule } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import {
  execute,
  fieldFailure,
  lazy,
  type BatchResolver,
  type FieldResolver,
  type ObjectLoader,
  type ResolverField,
} from '../index';
import { findOperationRecipe, preparedArguments } from '../operation-recipe';

const schema = buildTestSchema('type Query { row: Row } type Row { one: Int two: Int row: Row }');
const query =
  'query Read($show: Boolean!) { row { one ... @include(if: $show) { one two } row { one } } }';

test('checks membership of large interfaces and unions for every abstract result', async () => {
  const names = Array.from({ length: 64 }, (_, i) => 'T' + i);
  const schema = buildTestSchema(
    [
      'type Query { nodes: [Node] } interface Node { id: Int } type Other { id: Int }',
      ...names.map(name => 'type ' + name + ' implements Node { id: Int }'),
      'union Selected = ' + names.filter((_, i) => i % 2).join(' | '),
    ].join('\n'),
  );
  const document = parse('{ nodes { id ... on Selected { tag: __typename } } }');
  const nodes = ['T0', 'T32', 'T63', 'Other'].map((__typename, id) => ({ __typename, id }));
  const result = await execute({ schema, document, root: { nodes } });
  expect(result.data).toEqual({ nodes: [{ id: 0 }, { id: 1 }, { id: 2, tag: 'T63' }, null] });
  expect(result.errors?.map(error => error.path)).toEqual([['nodes', 3]]);
});

test('shares inspection across fixed interface fields and charges their common child once', async () => {
  const schema = buildTestSchema(`
    type Query { product: Product }
    interface Product { id: Int name: String featured: Boolean supplier: Supplier }
    type Hardcover implements Product { id: Int name: String featured: Boolean supplier: Supplier }
    type Paperback implements Product { id: Int name: String featured: Boolean supplier: Supplier }
    type Supplier { id: Int name: String description: String }
  `);
  const document = parse('{ product { id name featured supplier { id name description } } }');
  const supplier = { id: 2, name: 'Store', description: 'Bookshop' };
  for (const __typename of ['Hardcover', 'Paperback', 'Hardcover']) {
    const product = { __typename, id: 1, name: 'Book', featured: true, supplier };
    expect(
      await execute({
        schema,
        document,
        root: { product },
        plainResolvers: { 'Hardcover.name': () => 'Bound' },
      }),
    ).toEqual({
      data: {
        product: {
          id: 1,
          name: __typename === 'Hardcover' ? 'Bound' : 'Book',
          featured: true,
          supplier,
        },
      },
    });
  }
  const program = findOperationRecipe(document, schema, null)!;
  const child = program.root.fields(program.rootType)![0].children;
  expect(child).toMatchObject({
    groups: [{ fields: expect.any(Array) }, { fields: expect.any(Array) }],
  });
  expect(program.budget.remaining).toBeGreaterThanOrEqual(0);
});

test('keeps concrete siblings when an abstract group exceeds the recipe budget', async () => {
  const schema = buildTestSchema(
    [
      'type Query { row: Row } type Row { value: Int node: Node } interface Node { ids: [[Int]] }',
      ...Array.from({ length: 12 }, (_, i) => 'type T' + i + ' implements Node { ids: [[Int]] }'),
    ].join('\n'),
  );
  const document = parse(
    'query($show: Boolean!){ row { value node @include(if:$show) { __typename ids } } }',
  );
  const load = vi.fn((__typename: string) => ({ value: 1, node: { __typename, ids: [[2]] } }));
  const run = (name: string, show: boolean, cost = 100, ordinary = Infinity) =>
    execute({
      schema,
      document,
      variables: { show },
      plainResolvers: { 'Query.row': () => load(name) },
      ...{
        [operationCost]: cost,
        [responseLimits]: { total: Infinity, ordinary, introspection: Infinity },
      },
    });
  for (const name of ['T1', 'T2', 'T11']) {
    expect(await run(name, true)).toEqual({
      data: { row: { value: 1, node: { __typename: name, ids: [[2]] } } },
    });
  }
  const recipe = findOperationRecipe(document, schema, null)!;
  expect(recipe.budget.remaining).toBeGreaterThanOrEqual(0);
  expect(recipe).toMatchObject({ policyFree: false, expansion: 'unknown' });
  const row = recipe.root.fields(recipe.rootType)![0].children;
  expect(row).toMatchObject({
    conditional: [{ fields: [{ name: 'value' }, { name: 'node', children: { groups: [] } }] }],
  });
  expect(await run('T0', false)).toEqual({ data: { row: { value: 1 } } });
  load.mockClear();
  expect(await run('T0', true, 2)).toMatchObject({
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(load).not.toHaveBeenCalled();
  expect(await run('T0', true, 100, 0)).toMatchObject({
    data: null,
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
});

test('keeps the selected object branch and collects other concrete types on demand', async () => {
  const schema = buildTestSchema(
    [
      'type Query { items: [Item] } interface Item { id: Int }',
      ...Array.from({ length: 48 }, (_, i) => 'type T' + i + ' implements Item { id: Int }'),
    ].join('\n'),
  );
  const document = parse('{items{...Details __typename}} fragment Details on T1 {id}');
  const items = [
    { __typename: 'T1', id: 1 },
    { __typename: 'T2', id: 2 },
  ];
  for (let i = 0; i < 5; i++) {
    expect(await execute({ schema, document, root: { items } })).toEqual({
      data: { items: [{ __typename: 'T1', id: 1 }, { __typename: 'T2' }] },
    });
  }
  const recipe = findOperationRecipe(document, schema, null)!;
  expect(recipe.root.fields(recipe.rootType)![0].children).toMatchObject({
    groups: [{ type: { name: 'T1' }, fields: [{ name: 'id' }, { name: '__typename' }] }],
  });
});

test('checks pages on unprepared interface members before a mutation write', async () => {
  const schema = schemaFromSDL(
    parseSchema(
      [
        'type Query { ok: Boolean } type Mutation { save: Item } interface Item { page(n: Int): [Int] }',
        ...Array.from(
          { length: 32 },
          (_, i) => 'type T' + i + ' implements Item { page(n: Int): [Int] }',
        ),
      ].join('\n'),
    ),
    { fieldPolicies: { 'Item.page': { pagination: { sizeArgument: 'n' } } } },
  );
  const document = parse('mutation($n: Int!) { save { page(n: $n) } }');
  const save = vi.fn(() => null);
  const run = (n: number, limit: number) =>
    execute({
      schema,
      document,
      variables: { n },
      plainResolvers: { 'Mutation.save': save },
      ...{ [operationCost]: limit },
    });
  for (let i = 0; i < 5; i++) expect(await run(2, 100)).toEqual({ data: { save: null } });
  expect(findOperationRecipe(document, schema, null)).toMatchObject({
    policyFree: false,
    expansion: 'unknown',
  });
  save.mockClear();
  expect(await run(-1, Infinity)).toMatchObject({
    errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }],
  });
  expect(await run(10, 3)).toMatchObject({
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(save).not.toHaveBeenCalled();
});

test('admits a frozen parser-owned direct document on its second execution', async () => {
  const document = parse('{ row { one } }');
  expect(Object.getPrototypeOf(document)).toBe(Object.prototype);
  expect(Reflect.ownKeys(document)).toEqual(['kind', 'definitions']);
  Object.freeze(document);
  const request = { schema, document, root: { row: { one: 12 } } };
  const expected = { data: { row: { one: 12 } } };
  expect(await execute(request)).toEqual(expected);
  expect(await execute(request)).toEqual(expected);
  expect(findOperationRecipe(document, schema, null)).toMatchObject({
    operation: document.definitions[0],
  });
});

test('reuses a bounded projection while checking nested resolver overrides on every request', async () => {
  const document = parse('{ row { one row { alias: two } } }');
  const request = { schema, document, root: { row: { one: 1, row: { two: 2 } } } };
  const expected = { data: { row: { one: 1, row: { alias: 2 } } } };
  for (let i = 0; i < 2; i++) expect(await execute(request)).toEqual(expected);
  const projection = findOperationRecipe(document, schema, null)?.projection;
  expect(projection?.coordinates.has('Row.two')).toBe(true);
  expect(await execute({ ...request, plainResolvers: { 'Row.two': () => 3 } })).toEqual({
    data: { row: { one: 1, row: { alias: 3 } } },
  });
  expect(await execute(request)).toEqual(expected);
  expect(findOperationRecipe(document, schema, null)?.projection).toBe(projection);
});

test('projects concrete type names without reading source discriminators', async () => {
  const document = parse('{ row { __typename one row { kind: __typename } } }');
  const read = vi.fn(() => 'Wrong');
  const row = {
    get __typename() {
      return read();
    },
    one: 1,
  };
  const request = { schema, document, root: { row: Object.assign(Object.create(row), { row }) } };
  const expected = { data: { row: { __typename: 'Row', one: 1, row: { kind: 'Row' } } } };
  for (let i = 0; i < 2; i++) expect(await execute(request)).toEqual(expected);
  expect(findOperationRecipe(document, schema, null)?.projection?.coordinates).toEqual(
    new Set(['Row.one', 'Row.row']),
  );
  expect(await execute({ ...request, plainResolvers: { 'Row.one': () => 1 } })).toEqual(expected);
  expect(read).not.toHaveBeenCalled();
});

test.each([
  '{ row { kind: __typename one } }',
  '{ row { ...More } } fragment More on Row { kind: __typename one }',
  '{ row { kind: __typename } row { one } }',
  '{ row { one } row { kind: __typename } }',
])('retains timed sibling paths after warming %s', source => {
  const document = parse(source);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const readOne = vi.fn(() => 1);
  try {
    const root = {
      get row() {
        clock.mockReturnValue(10);
        return {
          get one() {
            return readOne();
          },
        };
      },
    };
    for (let i = 0; i < 2; i++) execute({ schema, document, root });
    expect(findOperationRecipe(document, schema, null)?.projection).toBeDefined();
    readOne.mockClear();
    clock.mockReturnValue(0);
    expect(execute({ schema, document, root, ...{ [operationDeadline]: 10 } })).toMatchObject({
      data: { row: null },
      errors: (source.indexOf('kind') < source.indexOf('one')
        ? ['kind', 'one']
        : ['one', 'kind']
      ).map(name => ({
        path: ['row', name],
        extensions: { code: 'OPERATION_TIMEOUT' },
      })),
    });
    expect(readOne).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

test('projects alternating enums and Float directly', async () => {
  const schema = buildTestSchema(`
    type Query { rows: [Row] } type Row { ratio: Float tag: Tag size: Size }
    enum Tag { A B } enum Size { S L }
  `);
  const document = parse('{ rows { ratio tag size } }');
  const root = {
    rows: [
      { ratio: 0.5, tag: 'A', size: 'L' },
      { ratio: 1, tag: 'B', size: 'S' },
    ],
  };
  const compile = vi.spyOn(values, 'compileLeafResultCoercion');
  try {
    for (let i = 0; i < 2; i++) {
      compile.mockClear();
      expect(await execute({ schema, document, root })).toEqual({ data: root });
      expect(compile).not.toHaveBeenCalled();
    }
  } finally {
    compile.mockRestore();
  }
  expect(
    findOperationRecipe(document, schema, null)?.projection?.coordinates.has('Row.ratio'),
  ).toBe(true);
});

test('falls back at invalid enum properties and list entries in a warmed projection', async () => {
  const schema = buildTestSchema(
    'type Query { row: Row } type Row { tag: Tag tags: [Tag] } enum Tag { A B }',
  );
  const document = parse('{ row { tag tags } }');
  const row = { tag: 'A', tags: ['B', null] };
  for (let i = 0; i < 2; i++)
    expect(await execute({ schema, document, root: { row } })).toEqual({ data: { row } });
  const property = await execute({ schema, document, root: { row: { ...row, tag: 'C' } } });
  expect(property.data).toEqual({ row: { tag: null, tags: row.tags } });
  expect(property.errors?.map(error => error.path)).toEqual([['row', 'tag']]);
  const list = await execute({ schema, document, root: { row: { ...row, tags: ['A', 'C', 1] } } });
  expect(list.data).toEqual({ row: { tag: 'A', tags: ['A', null, null] } });
  expect(list.errors?.map(error => error.path)).toEqual([
    ['row', 'tags', 1],
    ['row', 'tags', 2],
  ]);
});

test('checks the deadline before publishing a warmed enum projection', () => {
  const schema = buildTestSchema('type Query { row: Row } type Row { tag: Tag } enum Tag { A B }');
  const document = parse('{ row { tag } }');
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const root = {
      row: {
        get tag() {
          clock.mockReturnValue(10);
          return 'A';
        },
      },
    };
    for (let i = 0; i < 2; i++) execute({ schema, document, root });
    clock.mockReturnValue(0);
    expect(execute({ schema, document, root, ...{ [operationDeadline]: 10 } })).toEqual({
      data: { row: null },
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          path: ['row'],
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

test('rejects invalid Float properties and list entries at their original paths', async () => {
  const schema = buildTestSchema(
    'type Query { row: Row } type Row { ratio: Float values: [Float] }',
  );
  const document = parse('{ row { ratio values } }');
  const row = { ratio: 0.5, values: [0.25] };
  for (let i = 0; i < 2; i++)
    expect(await execute({ schema, document, root: { row } })).toEqual({ data: { row } });
  const result = await execute({
    schema,
    document,
    root: { row: { ratio: Infinity, values: [1, '2', true, NaN] } },
  });
  expect(result.data).toEqual({ row: { ratio: null, values: [1, null, null, null] } });
  expect(result.errors?.map(error => error.path)).toEqual([
    ['row', 'ratio'],
    ['row', 'values', 1],
    ['row', 'values', 2],
    ['row', 'values', 3],
  ]);
});

test('keeps oversized projection instructions out of an otherwise eligible recipe', async () => {
  const document = parse(
    '{ row { ' + Array.from({ length: 320 }, (_, i) => 'f' + i + ': one').join(' ') + ' } }',
  );
  const request = { schema, document, root: { row: { one: 7 } } };
  for (let i = 0; i < 3; i++) expect((await execute(request)).data?.row).toMatchObject({ f319: 7 });
  const recipe = findOperationRecipe(document, schema, null);
  expect(recipe).toBeDefined();
  expect(recipe?.projection).toBeUndefined();
});

test('reuses structural work while binding current resolvers and variables only for the request', async () => {
  const document = parse(query);
  const root = { row: { row: {}, two: 10 } };
  for (let i = 0; i < 7; i++) {
    const show = i % 2 === 0;
    const one = vi.fn(() => i);
    const result = await execute({
      schema,
      document,
      root,
      variables: { show },
      plainResolvers: { 'Row.one': one },
    });
    expect(result).toEqual({
      data: { row: { one: i, ...(show && { two: 10 }), row: { one: i } } },
    });
    expect(one).toHaveBeenCalledTimes(2);
  }
  expect(findOperationRecipe(document, schema, null)).toMatchObject({
    operation: document.definitions[0],
  });
});

test.each([null, 'A'])(
  'shares a sole operation across selector forms after admission with %s',
  async operationName => {
    const document = parseWithFragmentArguments(
      'query A { ...F } fragment F on Query { row { one } }',
    );
    const request = { schema, document, operationName, root: { row: { one: 1 } } };
    for (let i = 0; i < 2; i++) await execute(request);
    const program = findOperationRecipe(document, schema, operationName);
    expect(program).toBeTruthy();
    for (const name of [undefined, 'A', null, 'A']) {
      expect(await execute({ ...request, operationName: name })).toEqual({
        data: { row: { one: 1 } },
      });
      expect(findOperationRecipe(document, schema, name ?? null)).toBe(program);
    }
    expect(findOperationRecipe(document, schema, operationName === null ? 'A' : null)).toBe(
      program,
    );
    expect(await execute({ ...request, operationName: 'B' })).toHaveProperty('errors');
    expect(await execute({ ...request, operationName: '' })).toHaveProperty('errors');
  },
);

test('keeps the admitted direct recipe while alternating operations and schemas', async () => {
  const document = parse('query A { row { x: one } } query B { row { x: two } }');
  const other = buildTestSchema('type Query { row: Row } type Row { one: String two: String }');
  const a = { schema, document, operationName: 'A', root: { row: { one: 7, two: 8 } } };
  for (let call = 0; call < 2; call++)
    expect(await execute(a)).toEqual({ data: { row: { x: 7 } } });
  const recipe = findOperationRecipe(document, schema, 'A');
  expect(recipe).toMatchObject({ operation: document.definitions[0] });

  expect(await execute({ ...a, operationName: null })).toHaveProperty('errors');
  for (let call = 0; call < 5; call++) {
    expect(await execute({ ...a, operationName: 'B' })).toEqual({ data: { row: { x: 8 } } });
    expect(await execute({ ...a, schema: other, root: { row: { one: 'a' } } })).toEqual({
      data: { row: { x: 'a' } },
    });
    expect(await execute(a)).toEqual({ data: { row: { x: 7 } } });
    expect(findOperationRecipe(document, schema, 'A')).toBe(recipe);
  }
});

test('keeps the admitted recipe when a stamped runner document selects another operation', async () => {
  const document = Object.freeze({
    ...parse('query A { row { x: one } } query B { row { x: two } }'),
  });
  const [a, b] = document.definitions;
  if (a.kind !== Kind.Operation || b.kind !== Kind.Operation)
    throw new Error('Expected operations');
  const request = { schema, document, root: { row: { one: 7, two: 8 } } };
  const run = (operation: Operation) => executeValidated(request, true, operation);
  for (let call = 0; call < 3; call++) expect(await run(a)).toEqual({ data: { row: { x: 7 } } });
  const recipe = findOperationRecipe(document, schema, 'A', a);
  expect(recipe).toMatchObject({ operation: a });
  expect(await execute(request)).toHaveProperty('errors');
  for (let call = 0; call < 5; call++) {
    expect(await run(b)).toEqual({ data: { row: { x: 8 } } });
    expect(await run(a)).toEqual({ data: { row: { x: 7 } } });
    expect(findOperationRecipe(document, schema, 'A', a)).toBe(recipe);
  }
});

test('keeps structural documents request-local without extra recipe validation', async () => {
  const document = Object.freeze({ ...parse('query A { row { one } } query B { row { two } }') });
  const root = { row: { one: 1, two: 2 } };
  const request = { schema, document, root, operationName: 'A' };
  const validate = vi.spyOn(validation, 'validate');
  try {
    expect(await execute(request)).toEqual({ data: { row: { one: 1 } } });
    expect(validate).not.toHaveBeenCalled();
    expect(await execute(request)).toEqual({ data: { row: { one: 1 } } });
    expect(validate).not.toHaveBeenCalled();
    expect(await execute({ ...request, operationName: 'B' })).toEqual({
      data: { row: { two: 2 } },
    });
    expect(await execute({ schema, document, root })).toHaveProperty('errors');
    expect(validate).not.toHaveBeenCalled();
  } finally {
    validate.mockRestore();
  }
});

test('still checks unselected operations on explicit structural validation', async () => {
  const document = { ...parse('query A { row { one } } query B { unknown }') };
  const request = { schema, document, operationName: 'A' };
  for (let call = 0; call < 3; call++)
    expect(await execute(request)).toEqual({ data: { row: null } });
  expect(await execute({ ...request, validate: true })).toHaveProperty('errors');
});

test.each([true, {}, { maxErrors: 1 }] as const)(
  'uses requested standard validation %j for recipe admission',
  async option => {
    const document = parse('{ row { one } }');
    const request = { schema, document, validate: option, root: { row: { one: 7 } } };
    const validate = vi.spyOn(validation, 'validate');
    try {
      expect(await execute(request)).toEqual({ data: { row: { one: 7 } } });
      validate.mockClear();
      expect(await execute(request)).toEqual({ data: { row: { one: 7 } } });
      expect(validate).toHaveBeenCalledOnce();
      expect(findOperationRecipe(document, schema, null)).toMatchObject({
        operation: document.definitions[0],
      });
    } finally {
      validate.mockRestore();
    }
  },
);

test.each([{ maxErrors: 0 }, { rules: [] }, { rules: [() => ({})] }])(
  'does not treat partial validation %j as admission for an invalid document',
  async validate => {
    const document = parse('query A { row { one } } query B { unknown }');
    const request = { schema, document, operationName: 'A', validate };
    for (let call = 0; call < 3; call++)
      expect(await execute(request)).toEqual({ data: { row: null } });
    expect(findOperationRecipe(document, schema, 'A')).toBeUndefined();
  },
);

test('runs configured validation even when the same operation already has a plan', async () => {
  const document = parse('{ row { one } }');
  for (let call = 0; call < 4; call++) await execute({ schema, document });
  const rule = vi.fn<ValidationRule>(context => {
    context.report('host rule');
    return {};
  });
  expect(await execute({ schema, document, validate: { rules: [rule] } })).toMatchObject({
    errors: [{ message: 'host rule' }],
  });
  expect(rule).toHaveBeenCalledOnce();
});

test.each([5, 6, 8, 9, 32, 33, 64])(
  'binds prepared aliases in definition order at width %i',
  async width => {
    const names = Array.from({ length: width }, (_, i) => 'a' + i);
    const schema = buildTestSchema(
      'type Query { echo(' + names.map(name => name + ':Int = -1').join(' ') + '):String }',
    );
    const args = names.map((name, i) => name + ':' + (i === 0 ? '$v' : i));
    const document = parse(`query($v:Int) {
    first:echo
    full:echo(${args.join(' ')})
    prefix:echo(a0:$v a1:1)
    reverse:echo(${[...args].reverse().join(' ')})
    sparse:echo(a0:$v ${args[width - 1]})
    last:echo(${args[width - 1]})
    empty:echo
  }`);
    const records = new Set<object>();
    const echo = (_parent: unknown, args: Record<string, unknown>) => {
      records.add(args);
      return Object.values(args).join(',');
    };
    const request = { schema, document, plainResolvers: { 'Query.echo': echo } };
    for (const v of [3, 4, undefined, 6]) {
      const empty = names.map(() => -1).join(',');
      const full = names.map((_, i) => i || (v ?? -1)).join(',');
      const prefix = names.map((_, i) => (i === 0 ? (v ?? -1) : i === 1 ? 1 : -1)).join(',');
      const sparse = names
        .map((_, i) => (i === 0 ? (v ?? -1) : i === width - 1 ? i : -1))
        .join(',');
      const last = names.map((_, i) => (i === width - 1 ? i : -1)).join(',');
      expect(await execute({ ...request, variables: v === undefined ? {} : { v } })).toEqual({
        data: { first: empty, full, prefix, reverse: full, sparse, last, empty },
      });
    }
    const recipe = findOperationRecipe(document, schema, null)!;
    const layouts = recipe.root.fields(recipe.rootType)!.map(preparedArguments);
    if (width <= 8) {
      expect(layouts.every(layout => typeof layout === 'number')).toBe(true);
    } else {
      const last = 1 << (width - 1);
      expect(layouts).toEqual([
        'prefix',
        'prefix',
        'prefix',
        'indexed',
        width <= 32 ? last | 1 : 'indexed',
        width <= 32 ? last : 'indexed',
        'prefix',
      ]);
    }
    expect(records.size).toBe(28);
  },
);

test('prepares only adjacent aliases and binds each at its own turn', async () => {
  const schema = buildTestSchema(
    'type Query { f(i: Int! = 1, label: String): Int g(i: Int): Int }',
  );
  const document = parse(
    'query($v:Int) { first:f(i:$v label:"first") second:f(i:2) g(i:3) last:f(i:4) }',
  );
  const calls: unknown[] = [];
  const echo = (_parent: unknown, args: Record<string, unknown>) => {
    calls.push(args.i);
    return args.i;
  };
  const request = { schema, document, plainResolvers: { 'Query.f': echo, 'Query.g': echo } };
  const scalars = new Map([['Extra', { coerceLiteral: () => 1 }]]);
  for (let i = 0; i < 3; i++) {
    expect(await execute({ ...request, scalars, validate: true })).toEqual({
      data: { first: 1, second: 2, g: 3, last: 4 },
    });
    expect(
      (await execute({ ...request, scalars, validate: true, variables: { v: null } })).errors?.[0]
        .path,
    ).toEqual(['first']);
  }
  for (let i = 0; i < 2; i++) {
    expect(await execute(request)).toEqual({ data: { first: 1, second: 2, g: 3, last: 4 } });
  }
  const recipe = findOperationRecipe(document, schema, null)!;
  expect(recipe.root.fields(recipe.rootType)!.map(preparedArguments)).toEqual([
    expect.any(Number),
    expect.any(Number),
    undefined,
    undefined,
  ]);
  calls.length = 0;
  const ordinary = vi.spyOn(InputPlan.prototype, 'arguments');
  try {
    const result = await execute({ ...request, variables: { v: null } });
    expect(result.data).toEqual({ first: null, second: 2, g: 3, last: 4 });
    expect(result.errors?.[0].path).toEqual(['first']);
    expect(calls).toEqual([2, 3, 4]);
    expect(ordinary.mock.calls.map(([, node]) => node)).toEqual(
      recipe.root
        .fields(recipe.rootType)!
        .slice(2)
        .map(field => field.node),
    );
  } finally {
    ordinary.mockRestore();
  }
});

test('reports the failed prepared list item and continues with the next alias', async () => {
  const schema = buildTestSchema('type Query { echo(xs:[Int!]):String }');
  const document = parse('query($v:Int = 5) { a:echo(xs:[1,$v]) b:echo(xs:[2]) }');
  const echo = vi.fn((_parent: unknown, args: Record<string, unknown>) => JSON.stringify(args.xs));
  const request = { schema, document, plainResolvers: { 'Query.echo': echo } };
  for (let i = 0; i < 2; i++) {
    expect(await execute(request)).toEqual({ data: { a: '[1,5]', b: '[2]' } });
  }
  const recipe = findOperationRecipe(document, schema, null)!;
  expect(preparedArguments(recipe.root.fields(recipe.rootType)![0])).toEqual(expect.any(Number));
  echo.mockClear();
  const result = await execute({ ...request, variables: { v: null } });
  expect(result.data).toEqual({ a: null, b: '[2]' });
  expect(result.errors).toMatchObject([{ path: ['a'], extensions: { inputPath: ['xs', 1] } }]);
  expect(echo).toHaveBeenCalledOnce();
});

test('switches argument compilers between adjacent groups with different defaults', async () => {
  const schema = buildTestSchema(
    'type Query { f(xs:[Int!] = [1]):String g(xs:[Int] = [2]):String }',
  );
  const document = parse(`query($v:Int) {
    a:f b:f(xs:[3]) c:g d:g(xs:[$v]) e:f f:f(xs:[4])
  }`);
  const echo = (_parent: unknown, args: Record<string, unknown>) => JSON.stringify(args.xs);
  const request = { schema, document, plainResolvers: { 'Query.f': echo, 'Query.g': echo } };
  for (const v of [5, 6, null, 7]) {
    expect(await execute({ ...request, variables: { v } })).toEqual({
      data: { a: '[1]', b: '[3]', c: '[2]', d: JSON.stringify([v]), e: '[1]', f: '[4]' },
    });
  }
  const recipe = findOperationRecipe(document, schema, null)!;
  expect(recipe.root.fields(recipe.rootType)!.map(preparedArguments)).toEqual([
    0,
    expect.any(Number),
    0,
    expect.any(Number),
    0,
    expect.any(Number),
  ]);
});

test('stops reading caller-owned argument names at the first coercion failure', async () => {
  const schema = buildTestSchema('type Query { f(a:Int!, b:Int!):Int }');
  const document = structuredClone(parse('{ one:f(a:1 b:2) two:f(b:2 a:false) }'));
  const operation = document.definitions[0] as Operation;
  const field = operation.selectionSet.selections[1];
  if (field.kind !== Kind.Field) throw new Error('Expected field');
  const read = vi.fn(() => 'a');
  Object.defineProperty(field.arguments[1], 'name', { get: read });
  const result = await execute({ schema, document, validate: false, root: { f: 1 } });
  expect(result.data).toEqual({ one: 1, two: null });
  expect(result.errors?.[0].extensions?.inputPath).toEqual(['a']);
  expect(read).toHaveBeenCalledOnce();
});

test('binds the current variables to scalar arguments without changing defaults or errors', async () => {
  const localSchema = buildTestSchema(
    'type Query { echo(n: Int! = 7, flag: Boolean, key: ID): String }',
  );
  const source =
    'query Bind($n: Int, $flag: Boolean, $key: ID) { echo(n: $n, flag: $flag, key: $key) }';
  const document = parse(source);
  const echo = vi.fn((_parent, args) => {
    expect(Object.getPrototypeOf(args)).toBeNull();
    expect(Object.isFrozen(args)).toBe(process.env.NODE_ENV === 'development');
    return JSON.stringify(args);
  });
  const request = { schema: localSchema, document, plainResolvers: { 'Query.echo': echo } };
  expect(await execute(request)).toEqual({ data: { echo: '{"n":7}' } });
  expect(await execute(request)).toEqual({ data: { echo: '{"n":7}' } });
  const recipe = findOperationRecipe(document, localSchema, null);
  expect(recipe?.fieldInputs?.size).toBe(1);
  expect(await execute({ ...request, variables: { n: 9, flag: false, key: 23 } })).toEqual({
    data: { echo: '{"n":9,"flag":false,"key":"23"}' },
  });
  for (const variables of [{ n: null }, { n: 'bad' }, Object.create({ n: 99 }) as { n?: number }]) {
    expect(await execute({ ...request, variables })).toEqual(
      await execute({ ...request, document: parse(source), variables }),
    );
  }
});

test.each([
  [1, 0, 1],
  [4, 0, 1],
  [128, 0, undefined],
  [128, 20, 1],
] as const)(
  'checks recipe admission for %i arguments and %i extra selections',
  async (width, extra, compiled) => {
    const names = Array.from({ length: width }, (_, i) => 'a' + i);
    const schema = buildTestSchema(
      'type Query { echo(' + names.map(name => name + ':Int').join(' ') + '):Int }',
    );
    const supplied = [...names]
      .reverse()
      .map(name => name + ':$v')
      .join(' ');
    const document = parse(
      'query($v:Int){' + '__typename '.repeat(extra) + 'echo(' + supplied + ')}',
    );
    const request = {
      schema,
      document,
      variables: { v: 7 },
      plainResolvers: {
        'Query.echo': (_parent: unknown, args: Record<string, unknown>) => args.a0,
      },
    };
    const expected = { data: extra ? { __typename: 'Query', echo: 7 } : { echo: 7 } };
    expect(await execute(request)).toEqual(expected);
    expect(await execute(request)).toEqual(expected);
    const recipe = findOperationRecipe(document, schema, null);
    expect(recipe).toBeDefined();
    expect(recipe?.fieldInputs?.size).toBe(compiled);
    expect((await execute({ ...request, variables: { v: 12 } })).data?.echo).toBe(12);
  },
);

test.each([100, 192, 250])(
  'admits %i authored columns within the structural budget',
  async width => {
    const document = parse(
      '{ row { ' + Array.from({ length: width }, (_, i) => 'f' + i + ': one').join(' ') + ' } }',
    );
    for (let one = 1; one <= 3; one++) {
      const result = await execute({ schema, document, root: { row: { one } } });
      expect(result.data?.row).toMatchObject({ ['f' + (width - 1)]: one });
    }
    expect(findOperationRecipe(document, schema, null)).toBeTruthy();
  },
);

test('does not retain a plan that exceeds the bounded structure budget', async () => {
  const document = parse(
    '{ row { ' + Array.from({ length: 512 }, (_, i) => 'field' + i + ': one').join(' ') + ' } }',
  );
  for (let call = 0; call < 5; call++)
    expect((await execute({ schema, document })).data).toEqual({ row: null });
  expect(findOperationRecipe(document, schema, null)).toBeUndefined();
});

test('never retains previous rich, plain or batch bindings for fixed scopes', async () => {
  const document = parse('{ row { a: one row { b: one } } }');
  const root = { row: { one: 1, row: { one: 2 } } };
  for (let call = 0; call < 4; call++) await execute({ schema, document, root });
  expect(findOperationRecipe(document, schema, null)).toMatchObject({
    operation: document.definitions[0],
  });
  const result = await execute({
    schema,
    document,
    root,
    context: 4,
    resolvers: { 'Row.one': (_, __, context, field) => field.path().length + context },
    plainResolvers: { 'Row.one': () => 999 },
  });
  expect(result).toEqual({ data: { row: { a: 6, row: { b: 7 } } } });
  expect(
    await execute({
      schema,
      document,
      root,
      batchResolvers: { 'Row.one': (_field, parents) => parents.map(() => 3) },
    }),
  ).toEqual({ data: { row: { a: 3, row: { b: 3 } } } });
  expect(await execute({ schema, document, root })).toEqual({
    data: { row: { a: 1, row: { b: 2 } } },
  });
});

test('keeps sibling dispatch ahead of descendant work when a reused plan encounters a promise', async () => {
  const localSchema = buildTestSchema('type Query { row: Row } type Row { a: Row b: Row n: Int }');
  const document = parse('{ row { a { n } b { n } } }');
  const calls: string[] = [];
  let resolveLater!: (value: { n: number }) => void;
  const later = new Promise<{ n: number }>(resolve => {
    resolveLater = resolve;
  });
  let suspend = false;
  const request = {
    schema: localSchema,
    document,
    root: { row: {} },
    plainResolvers: {
      'Row.a': () => {
        calls.push('a');
        return { n: 1 };
      },
      'Row.b': () => {
        calls.push('b');
        return suspend ? later : { n: 2 };
      },
      'Row.n': (parent: unknown) => {
        const value = (parent as { n: number }).n;
        calls.push('n' + value);
        return value;
      },
    },
  };
  const expected = { data: { row: { a: { n: 1 }, b: { n: 2 } } } };
  expect(await execute(request)).toEqual(expected);
  expect(await execute(request)).toEqual(expected);
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
  expect(calls).toEqual(['a', 'b', 'n1', 'n2', 'a', 'b', 'n1', 'n2']);
  calls.length = 0;
  suspend = true;
  const pending = execute(request);
  expect(calls).toEqual(['a', 'b', 'n1']);
  resolveLater({ n: 2 });
  expect(await pending).toEqual(expected);
  expect(calls).toEqual(['a', 'b', 'n1', 'n2']);
});

test('does not dispatch a queued child invalidated by a later non-null sibling', async () => {
  const localSchema = buildTestSchema(
    'type Query { row: Row } type Row { child: Row gate: Int! n: Int }',
  );
  const document = parse('{ row { child { n } gate } }');
  const n = vi.fn(() => 3);
  let invalid = false;
  const request = {
    schema: localSchema,
    document,
    root: { row: {} },
    plainResolvers: {
      'Row.child': () => ({}),
      'Row.gate': () => (invalid ? null : 1),
      'Row.n': n,
    },
  };
  for (let i = 0; i < 2; i++)
    expect(await execute(request)).toEqual({ data: { row: { child: { n: 3 }, gate: 1 } } });
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
  n.mockClear();
  invalid = true;
  const result = await execute(request);
  expect(result).toMatchObject({ data: { row: null }, errors: [{ path: ['row', 'gate'] }] });
  expect(n).not.toHaveBeenCalled();
});

test('keeps abstract resolution ahead of queued descendant work under a reused plan', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Row }
    interface Member { key: Int }
    type Row implements Member { child: Row member: Member key: Int }
  `);
  const document = parse('{ row { child { key } member { key } } }');
  const calls: string[] = [];
  const request = {
    schema: localSchema,
    document,
    root: { row: {} },
    plainResolvers: {
      'Row.child': () => {
        calls.push('child');
        return { key: 1 };
      },
      'Row.member': () => {
        calls.push('member');
        return { key: 2 };
      },
      'Row.key': (source: unknown) => {
        const key = (source as { key: number }).key;
        calls.push('key' + key);
        return key;
      },
    },
    abstractResolvers: {
      Member: () => {
        calls.push('type');
        return 'Row';
      },
    },
  };
  for (let i = 0; i < 4; i++) {
    calls.length = 0;
    expect(await execute(request)).toEqual({
      data: { row: { child: { key: 1 }, member: { key: 2 } } },
    });
    expect(calls).toEqual(['child', 'member', 'type', 'key1', 'key2']);
  }
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
});

test('keeps completed fields when a deadline expires inside a prepared group', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const localSchema = buildTestSchema(
      'type Query { row: Row } type Row { first: Int second: Int }',
    );
    const document = parse('{ row { first second } }');
    let expire = false;
    const request = {
      schema: localSchema,
      document,
      root: { row: {} },
      [operationDeadline]: 10,
      plainResolvers: {
        'Row.first': () => 1,
        'Row.second': () => {
          if (expire) clock.mockReturnValue(10);
          return 2;
        },
      },
    };
    for (let i = 0; i < 2; i++)
      expect(await execute(request)).toEqual({ data: { row: { first: 1, second: 2 } } });
    expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
      operation: document.definitions[0],
    });
    expire = true;
    expect(await execute(request)).toEqual({
      data: { row: { first: 1, second: 2 } },
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

test('drains lazy values before the prepared child groups and preserves group order', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Row }
    type Row { left: Item right: Item later: Item }
    type Item { key: Int }
  `);
  const document = parse('{ row { left { key } right { key } later { key } } }');
  const calls: string[] = [];
  const request = {
    schema: localSchema,
    document,
    root: { row: {} },
    plainResolvers: {
      'Row.left': () => {
        calls.push('left');
        return { key: 1 };
      },
      'Row.right': () => {
        calls.push('right');
        return { key: 2 };
      },
      'Row.later': () => {
        calls.push('later');
        return lazy(() => {
          calls.push('load');
          return [{ key: 3 }];
        }, 3);
      },
      'Item.key': (source: unknown) => {
        const { key } = source as { key: number };
        calls.push('key' + key);
        return key;
      },
    },
  };
  for (let i = 0; i < 4; i++) {
    calls.length = 0;
    expect(await execute(request)).toEqual({
      data: { row: { left: { key: 1 }, right: { key: 2 }, later: { key: 3 } } },
    });
    expect(calls).toEqual(['left', 'right', 'later', 'load', 'key1', 'key2', 'key3']);
  }
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
});

test('keeps a ready multi-parent group intact when a competing group needs the queue', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Row }
    type Row { left: [Item!]! right: [Item!]! }
    type Item { key: Int }
  `);
  const document = parse('{ row { left { key } right { key } } }');
  const groups: number[][] = [];
  const request = {
    schema: localSchema,
    document,
    root: { row: { left: [{ key: 1 }, { key: 2 }], right: [{ key: 3 }, { key: 4 }] } },
    batchResolvers: {
      'Item.key': (_field: unknown, parents: readonly unknown[]) => {
        const keys = parents.map(parent => (parent as { key: number }).key);
        groups.push(keys);
        return keys;
      },
    },
  };
  for (let i = 0; i < 4; i++) {
    groups.length = 0;
    expect(await execute(request)).toEqual({
      data: { row: { left: [{ key: 1 }, { key: 2 }], right: [{ key: 3 }, { key: 4 }] } },
    });
    expect(groups).toEqual([
      [1, 2],
      [3, 4],
    ]);
  }
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
});

test('selects the cursor for one fixed concrete root group even beside scalar fields', async () => {
  const localSchema = buildTestSchema(`
    interface Member { key: Int }
    type Item implements Member { key: Int }
    type Query { label: String left: Item right: Item abstract: Member }
  `);
  const root = {
    label: 'ready',
    left: { key: 1 },
    right: { key: 2 },
    abstract: { __typename: 'Item', key: 3 },
  };
  for (const [source, cursor] of [
    ['{ label left { key } }', true],
    ['{ left { key } right { key } }', false],
    ['{ left { key } abstract { key } }', false],
  ] as const) {
    const document = parse(source);
    const request = { schema: localSchema, document, root };
    const expected = await execute(request);
    for (let i = 0; i < 3; i++) expect(await execute(request)).toEqual(expected);
    expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
      cursorTarget: cursor ? { name: 'Item' } : undefined,
    });
  }
});

test('completes prepared built-in properties without changing order, paths or fallback', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Row }
    type Row { id: ID! label: String count: Int valid: Boolean }
  `);
  const document = parse('{ row { __proto__: id label count valid } }');
  const validRow = { id: BigInt(18), label: 'ready', count: 6, valid: true };
  const request = { schema: localSchema, document, root: { row: validRow } };
  const expected = {
    data: { row: { ['__proto__']: '18', label: 'ready', count: 6, valid: true } },
  };
  for (let i = 0; i < 3; i++) expect(await execute(request)).toEqual(expected);
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });

  const count = vi.fn(() => Promise.resolve(6));
  const result = await execute({
    ...request,
    root: { row: { ...validRow, label: '\ud800', count } },
  });
  expect(result).toMatchObject({
    data: { row: { ['__proto__']: '18', label: null, count: 6, valid: true } },
    errors: [{ message: 'Expected a result value of type "String".', path: ['row', 'label'] }],
  });
  expect(count).toHaveBeenCalledTimes(1);
  const row = (result as typeof expected).data.row;
  expect(Object.getPrototypeOf(row)).toBeNull();
  expect(Object.keys(row)).toEqual(['__proto__', 'label', 'count', 'valid']);

  expect(await execute({ ...request, root: { row: { ...validRow, id: null } } })).toMatchObject({
    data: { row: null },
    errors: [{ path: ['row', '__proto__'] }],
  });
});

test('reads each live resolver registry entry at its breadth dispatch turn on a reused plan', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Row }
    type Row { id: Int! child: Row gate: Int! }
  `);
  const document = parse('{ row { id child { id } gate } }');
  const calls: string[] = [];
  const resolvers = {
    get 'Row.id'() {
      calls.push('lookup id');
      return (source: unknown) => {
        const id = (source as { id: number }).id;
        calls.push('resolve ' + id);
        return id;
      };
    },
    get 'Row.child'() {
      calls.push('lookup child');
      return (source: unknown) => {
        calls.push('resolve child');
        return (source as { child: unknown }).child;
      };
    },
  };
  const row = { id: 1, child: { id: 2 }, gate: 3 };
  const request = { schema: localSchema, document, root: { row }, resolvers };
  for (let i = 0; i < 4; i++) {
    calls.length = 0;
    expect(await execute(request)).toEqual({ data: { row: { id: 1, child: { id: 2 }, gate: 3 } } });
    expect(calls).toEqual([
      'lookup id',
      'resolve 1',
      'lookup child',
      'resolve child',
      'lookup id',
      'resolve 2',
    ]);
  }
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
  calls.length = 0;
  expect(await execute({ ...request, root: { row: { ...row, gate: null } } })).toMatchObject({
    data: { row: null },
    errors: [{ path: ['row', 'gate'] }],
  });
  expect(calls).toEqual(['lookup id', 'resolve 1', 'lookup child', 'resolve child']);
});

const cursorKinds = ['scalar', 'object', 'lazy'];
const cursorCases = cursorKinds.flatMap(a =>
  cursorKinds.flatMap(b => cursorKinds.map(c => [a, b, c])),
);

test.each(cursorCases)('keeps cursor order for %s, %s, %s', async (a, b, c) => {
  const fields: Record<string, string> = { a, b, c };
  const names = Object.keys(fields);
  const selection = names.map(
    name => name + (fields[name] === 'object' ? ': row { two }' : ': one'),
  );
  const document = parse('{ row { ' + selection.join(' ') + ' } }');
  const calls: string[] = [];
  const load = (keys: readonly string[]) => {
    calls.push('flush');
    return keys.map(() => 1);
  };
  const expected = Object.fromEntries(
    names.map(name => [name, fields[name] === 'object' ? { two: 2 } : 1]),
  );
  const order = [
    ...names,
    ...([a, b, c].includes('lazy') ? ['flush'] : []),
    ...names.filter(name => fields[name] === 'object').map(name => name + '.two'),
  ];
  for (let run = 0; run < 3; run++) {
    calls.length = 0;
    const result = await execute({
      schema,
      document,
      root: { row: {} },
      resolvers: {
        'Row.one': (_source, _args, _context, field) => {
          calls.push(field.responseKey);
          return fields[field.responseKey] === 'lazy' ? lazy(load, field.responseKey) : 1;
        },
        'Row.row': (_source, _args, _context, field) => {
          calls.push(field.responseKey);
          return {};
        },
        'Row.two': (_source, _args, _context, field) => {
          calls.push(field.path().slice(1).join('.'));
          return 2;
        },
      },
    });
    expect(result).toEqual({ data: { row: expected } });
    expect(calls).toEqual(order);
  }
});

test('hands a singleton chain back to the queue before competing children run', async () => {
  const document = parse('{ row { row { row { left: row { one } two right: row { one } } } } }');
  const calls: string[] = [];
  const paths: (() => readonly (string | number)[])[] = [];
  const parent = { row: { one: 1 }, two: 2 };
  for (let run = 0; run < 4; run++) {
    calls.length = paths.length = 0;
    const result = await execute({
      schema,
      document,
      root: { row: { row: { row: parent } } },
      resolvers: {
        'Row.row': (source, _args, _context, field) => {
          calls.push(field.responseKey);
          paths.push(() => field.path());
          return (source as typeof parent).row;
        },
        'Row.two': () => {
          calls.push('two');
          return run === 3 ? Promise.resolve(2) : 2;
        },
        'Row.one': (_source, _args, _context, field) => {
          calls.push(String(field.path().at(-2)) + '.one');
          return 1;
        },
      },
    });
    expect(result).toEqual({
      data: { row: { row: { row: { left: { one: 1 }, two: 2, right: { one: 1 } } } } },
    });
    expect(calls).toEqual(['row', 'row', 'left', 'two', 'right', 'left.one', 'right.one']);
    expect(paths.map(path => path())).toEqual([
      ['row', 'row'],
      ['row', 'row', 'row'],
      ['row', 'row', 'row', 'left'],
      ['row', 'row', 'row', 'right'],
    ]);
  }
});

test('selects a late batch resolver before reading the rich registry in a singleton group', async () => {
  const localSchema = buildTestSchema(
    'type Query { row: Row } type Row { set: Int! value: Int! last: Int! }',
  );
  const document = parse('{ row { set value last } }');
  const calls: string[] = [];
  let install = false;
  let current: BatchResolver | undefined;
  const batch: BatchResolver = (field, parents) => {
    calls.push('call batch');
    expect(parents).toEqual([{}]);
    expect(field.path(0)).toEqual(['row', 'value']);
    return Promise.resolve([5]);
  };
  const request = {
    schema: localSchema,
    document,
    root: { row: {} },
    plainResolvers: {
      'Row.set': () => {
        calls.push('set');
        current = install ? batch : undefined;
        return 1;
      },
      'Row.last': () => {
        calls.push('last');
        return 3;
      },
    },
    batchResolvers: {
      get 'Row.value'() {
        calls.push('read batch');
        return current;
      },
    },
    resolvers: {
      get 'Row.value'() {
        calls.push('read rich');
        return () => {
          calls.push('call rich');
          return 2;
        };
      },
    },
  };
  for (let i = 0; i < 3; i++) {
    calls.length = 0;
    expect(await execute(request)).toEqual({ data: { row: { set: 1, value: 2, last: 3 } } });
    expect(calls).toEqual(['set', 'read batch', 'read rich', 'call rich', 'last']);
  }
  expect(findOperationRecipe(document, localSchema, null)?.cursorTarget?.name).toBe('Row');
  install = true;
  calls.length = 0;
  const result = execute(request);
  expect(calls).toEqual(['set', 'read batch', 'call batch', 'last']);
  const data = (await result).data!;
  expect(data).toEqual({ row: { set: 1, value: 5, last: 3 } });
  expect(Object.keys(data.row as object)).toEqual(['set', 'value', 'last']);
});

test('keeps singleton paths and loader order when a non-null field fails', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Branch }
    type Branch { child: Branch id: Int! leaf: Leaf! }
    type Leaf { id: Int! }
  `);
  const document = parse(
    '{ row { first: child { second: child { loaded: leaf { id } value: id } } } }',
  );
  const paths = [
    ['row', 'first'],
    ['row', 'first', 'second'],
    ['row', 'first', 'second', 'value'],
  ];

  async function run(mode: 'success' | 'throw' | 'reject') {
    const views: ResolverField[] = [];
    const calls: string[] = [];
    const objectLoaders: Record<string, ObjectLoader> = {};
    function load(keys: readonly string[]) {
      calls.push('load');
      expect(keys).toEqual(['key']);
      return [{ id: 7 }];
    }
    const result = await execute({
      schema: localSchema,
      document,
      root: { row: { child: { child: { leaf: 'key' } } } },
      objectLoaders,
      resolvers: {
        'Branch.child': (parent, _args, _context, field) => {
          calls.push(field.responseKey);
          views.push(field);
          if (field.responseKey === 'second') {
            objectLoaders.Leaf = { isKey: value => typeof value === 'string', loader: load };
          }
          return (parent as { child: unknown }).child;
        },
        'Branch.id': (_parent, _args, _context, field) => {
          calls.push('value');
          views.push(field);
          if (mode === 'throw') throw new Error('missing id');
          if (mode === 'reject') return Promise.reject(new Error('missing id'));
          return 9;
        },
      },
    });

    expect(views.map(field => field.path())).toEqual(paths);
    expect(calls).toEqual(
      mode === 'throw' ? ['first', 'second', 'value'] : ['first', 'second', 'value', 'load'],
    );
    if (mode === 'success') {
      expect(result).toEqual({
        data: { row: { first: { second: { loaded: { id: 7 }, value: 9 } } } },
      });
    } else {
      expect(result).toMatchObject({
        data: { row: { first: { second: null } } },
        errors: [{ message: 'missing id', path: paths[2] }],
      });
    }
  }

  for (let i = 0; i < 3; i++) await run('success');
  expect(findOperationRecipe(document, localSchema, null)?.cursorTarget?.name).toBe('Branch');
  await run('throw');
  await run('reject');
});

test('keeps response slots in selection order across synchronous and suspended completion', async () => {
  const localSchema = buildTestSchema(`
    type Query { row: Row }
    type Row { first: String pending: String queued: String member: Member last: String }
    interface Member { name: String }
    type Concrete implements Member { name: String }
  `);
  const document = parse('{ row { first pending queued member { name } last } }');
  const root = {
    row: {
      first: 'first',
      pending: () => Promise.resolve('pending'),
      queued: lazy(() => ['queued'], 0),
      member: { name: 'member' },
      last: 'last',
    },
  };
  const request = {
    schema: localSchema,
    document,
    root,
    abstractResolvers: { Member: () => Promise.resolve('Concrete') },
  };
  for (let i = 0; i < 4; i++) {
    const result = await execute(request);
    expect(result).toEqual({
      data: {
        row: {
          first: 'first',
          pending: 'pending',
          queued: 'queued',
          member: { name: 'member' },
          last: 'last',
        },
      },
    });
    const row = (result as { data: { row: object } }).data.row;
    expect(Object.getPrototypeOf(row)).toBeNull();
    expect(Object.keys(row)).toEqual(['first', 'pending', 'queued', 'member', 'last']);
  }
  expect(findOperationRecipe(document, localSchema, null)).toMatchObject({
    operation: document.definitions[0],
  });
});

test('preserves breadth wave and insertion order for competing groups and deeply nested fields', async () => {
  const fields = Array.from({ length: 10 }, (_, i) => `g${i}: Node`).join(' ');
  const localSchema = buildTestSchema(`
    type Query { ${fields} deep: Deep }
    type Node { id: Int! }
    type Deep { id: Int! next: Deep }
  `);
  const wideQuery = '{ ' + Array.from({ length: 10 }, (_, i) => `g${i} { id }`).join(' ') + ' }';
  const order: string[] = [];
  const rootWide = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`g${i}`, { id: i }]));
  const wideResult = await execute({
    schema: localSchema,
    document: parse(wideQuery),
    root: rootWide,
    plainResolvers: {
      'Node.id': parent => {
        const id = (parent as { id: number }).id;
        order.push(`n${id}`);
        return id;
      },
    },
  });
  expect(wideResult).toEqual({
    data: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`g${i}`, { id: i }])),
  });
  expect(order).toEqual(Array.from({ length: 10 }, (_, i) => `n${i}`));

  let selection = 'id';
  let deepRoot: Record<string, unknown> = { id: 36 };
  let expectedDeep: Record<string, unknown> = { id: 36 };
  for (let d = 35; d >= 0; d--) {
    selection = `id next { ${selection} }`;
    deepRoot = { id: d, next: deepRoot };
    expectedDeep = { id: d, next: expectedDeep };
  }
  const deepDoc = parse(`{ g0 { id } deep { ${selection} } }`);
  for (let i = 0; i < 4; i++) {
    const res = await execute({
      schema: localSchema,
      document: deepDoc,
      root: { g0: { id: 0 }, deep: deepRoot },
      plainResolvers: { 'Deep.id': p => (p as { id: number }).id },
    });
    expect(res).toEqual({ data: { g0: { id: 0 }, deep: expectedDeep } });
  }
});

test.each([1, 2, 8, 9])(
  'drains shallow work before already queued deeper groups at width %i',
  async width => {
    const names = Array.from({ length: width }, (_, i) => 'g' + i);
    const schema = buildTestSchema(
      'type Query { deep: [[Node]] ' +
        names.map(name => name + ': Node').join(' ') +
        ' } type Node { id: Int }',
    );
    const document = parse('{ deep { id } ' + names.map(name => name + ' { id }').join(' ') + ' }');
    const root = {
      deep: [[{ id: -1 }]],
      ...Object.fromEntries(names.map((name, id) => [name, { id }])),
    };
    for (let run = 0; run < 3; run++) {
      const order: number[] = [];
      const result = await execute({
        schema,
        document,
        root,
        plainResolvers: {
          'Node.id': parent => {
            const { id } = parent as { id: number };
            order.push(id);
            return id;
          },
        },
      });
      expect(result).toEqual({ data: root });
      expect(order).toEqual([...names.map((_, i) => i), -1]);
    }
  },
);

test('handles canonical scalars, null objects, failures, lazy, pending, and abort on prepared steps', async () => {
  const localSchema = buildTestSchema(`
    enum Tag { A B }
    type Query { node: Node }
    type Node {
      id: ID!
      name: String
      score: Int
      active: Boolean
      ratio: Float
      tag: Tag
      child: Node
      reqChild: Node!
    }
  `);
  const document = parse(
    '{ node { id name score active ratio tag child { id } reqChild { id } } }',
  );
  const resolvers = {
    'Node.id': (p: unknown) => (p as { id: unknown }).id,
    'Node.name': (p: unknown) => (p as { name: unknown }).name,
    'Node.score': (p: unknown) => (p as { score: unknown }).score,
    'Node.active': (p: unknown) => (p as { active: unknown }).active,
    'Node.ratio': (p: unknown) => (p as { ratio: unknown }).ratio,
    'Node.tag': (p: unknown) => (p as { tag: unknown }).tag,
    'Node.child': (p: unknown) => (p as { child: unknown }).child,
    'Node.reqChild': (p: unknown) => (p as { reqChild: unknown }).reqChild,
  };
  for (let i = 0; i < 3; i++) {
    const ok = await execute({
      schema: localSchema,
      document,
      resolvers,
      root: {
        node: {
          id: 1,
          name: 'ok',
          score: 7,
          active: true,
          ratio: 1.25,
          tag: 'A',
          child: { id: 2 },
          reqChild: { id: 9 },
        },
      },
    });
    expect(ok).toEqual({
      data: {
        node: {
          id: '1',
          name: 'ok',
          score: 7,
          active: true,
          ratio: 1.25,
          tag: 'A',
          child: { id: '2' },
          reqChild: { id: '9' },
        },
      },
    });
    expect(Object.getPrototypeOf(ok.data)).toBeNull();
  }
  const nullChild = await execute({
    schema: localSchema,
    document,
    resolvers,
    root: {
      node: {
        id: '1',
        name: null,
        score: 2,
        active: false,
        ratio: 0.5,
        tag: 'B',
        child: null,
        reqChild: { id: 9 },
      },
    },
  });
  expect(nullChild).toEqual({
    data: {
      node: {
        id: '1',
        name: null,
        score: 2,
        active: false,
        ratio: 0.5,
        tag: 'B',
        child: null,
        reqChild: { id: '9' },
      },
    },
  });
  const nullRequired = await execute({
    schema: localSchema,
    document,
    resolvers,
    root: {
      node: {
        id: '1',
        name: 'n',
        score: 2,
        active: false,
        ratio: 0.5,
        tag: 'B',
        child: null,
        reqChild: null,
      },
    },
  });
  expect(nullRequired).toEqual({
    data: { node: null },
    errors: [
      {
        message: 'Cannot return null for non-nullable field Node.reqChild.',
        path: ['node', 'reqChild'],
        extensions: { coordinate: 'Node.reqChild' },
      },
    ],
  });
  const pendingChild = await execute({
    schema: localSchema,
    document,
    resolvers,
    root: {
      node: {
        id: '1',
        name: 'p',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: Promise.resolve({ id: '3' }),
        reqChild: { id: 9 },
      },
    },
  });
  expect(pendingChild).toEqual({
    data: {
      node: {
        id: '1',
        name: 'p',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: { id: '3' },
        reqChild: { id: '9' },
      },
    },
  });
  const failedChild = await execute({
    schema: localSchema,
    document,
    resolvers,
    root: {
      node: {
        id: '1',
        name: 'f',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: fieldFailure('boom'),
        reqChild: { id: 9 },
      },
    },
  });
  expect(failedChild).toEqual({
    data: {
      node: {
        id: '1',
        name: 'f',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: null,
        reqChild: { id: '9' },
      },
    },
    errors: [
      { message: 'boom', path: ['node', 'child'], extensions: { coordinate: 'Node.child' } },
    ],
  });
  const lazyChild = await execute({
    schema: localSchema,
    document,
    resolvers,
    root: {
      node: {
        id: '1',
        name: 'l',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: lazy(() => [{ id: '4' }], 0),
        reqChild: { id: 9 },
      },
    },
  });
  expect(lazyChild).toEqual({
    data: {
      node: {
        id: '1',
        name: 'l',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: { id: '4' },
        reqChild: { id: '9' },
      },
    },
  });
  const controller = new AbortController();
  controller.abort('stopped');
  const aborted = await execute({
    schema: localSchema,
    document,
    resolvers,
    signal: controller.signal,
    root: {
      node: {
        id: '1',
        name: 'a',
        score: 2,
        active: true,
        ratio: 0.5,
        tag: 'A',
        child: { id: 2 },
        reqChild: { id: 9 },
      },
    },
  });
  expect(aborted).toEqual({
    data: null,
    errors: [{ message: 'Execution was aborted.' }],
  });
});

test('keeps concrete groups of a shared child scope together within a breadth wave', async () => {
  const localSchema = buildTestSchema(`
    type Query { left: Parent right: Parent }
    type Parent { child: Child extra: Extra }
    interface Child { id: Int }
    type First implements Child { id: Int }
    type Second implements Child { id: Int }
    type Extra { id: Int }
  `);
  const document = parse(
    '{ left { ...Fields extra { id } } right { ...Fields } } fragment Fields on Parent { child { id } }',
  );
  const root = {
    left: { child: { __typename: 'First', id: 1 }, extra: { id: 3 } },
    right: { child: { __typename: 'Second', id: 2 } },
  };
  for (let run = 0; run < 3; run++) {
    const order: number[] = [];
    const id = (parent: unknown) => {
      const value = (parent as { id: number }).id;
      order.push(value);
      return value;
    };
    const result = await execute({
      schema: localSchema,
      document,
      root,
      plainResolvers: { 'First.id': id, 'Second.id': id, 'Extra.id': id },
    });
    expect(result).toEqual({
      data: { left: { child: { id: 1 }, extra: { id: 3 } }, right: { child: { id: 2 } } },
    });
    expect(order).toEqual([1, 2, 3]);
  }
});

test('keeps cost admission live when a prepared root already supplies its fields', async () => {
  const schema = buildTestSchema('type Query { value: Int! }');
  const document = parse('{ a: value b: value }');
  const value = vi.fn(() => 1);
  const request = {
    schema,
    document,
    plainResolvers: { 'Query.value': value },
    [operationCost]: 2,
  };
  for (let i = 0; i < 3; i++) expect(await execute(request)).toEqual({ data: { a: 1, b: 1 } });
  const recipe = findOperationRecipe(document, schema, null);
  expect(recipe).toBeDefined();
  value.mockClear();
  const restricted = { ...request, [operationCost]: 1 };
  expect(await execute(restricted)).toMatchObject({
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(value).not.toHaveBeenCalled();
  expect(findOperationRecipe(document, schema, null)).toBe(recipe);
});

test('binds prepared object columns at their turn and skips invalidated children', async () => {
  const schema = buildTestSchema(
    'type Query { first: Row second: Row } type Row { child: Child gate: Int! } type Child { id: Int }',
  );
  const document = parse('{ first { child { id } gate } second { child { id } gate } }');
  for (let run = 0; run < 4; run++) {
    const calls: string[] = [];
    const read: FieldResolver<Record<string, unknown>> = (parent, _args, _context, field) => {
      calls.push(field.path().join('.'));
      return parent[field.name];
    };
    const result = await execute({
      schema,
      document,
      root: { first: { gate: null }, second: { gate: 2 } },
      plainResolvers: {
        get 'Row.child'() {
          calls.push('lookup');
          return () => ({ id: calls.length });
        },
        'Row.gate': parent => {
          calls.push('gate');
          return parent.gate;
        },
      },
      resolvers: { 'Query.first': read, 'Query.second': read, 'Child.id': read },
    });
    expect(result).toMatchObject({
      data: { first: null, second: { child: { id: 5 }, gate: 2 } },
      errors: [{ path: ['first', 'gate'] }],
    });
    expect(calls).toEqual([
      'first',
      'second',
      'lookup',
      'gate',
      'lookup',
      'gate',
      'second.child.id',
    ]);
  }
});

test('reads a parent method only after checking live registries following a pending root', async () => {
  const document = parse('{ row { first: one second: one } }');
  for (let run = 0; run < 4; run++) {
    const calls: string[] = [];
    const result = await execute({
      schema,
      document,
      batchResolvers: {
        get 'Row.one'() {
          calls.push('batch');
          return undefined;
        },
      },
      resolvers: {
        'Query.row': async () => ({
          two: 1,
          one(this: { two: number }) {
            calls.push('method');
            return this.two;
          },
        }),
        get 'Row.one'() {
          calls.push('rich');
          return undefined;
        },
      },
      plainResolvers: {
        get 'Row.one'() {
          calls.push('plain');
          return calls.length === 3 ? () => 42 : undefined;
        },
      },
    });
    expect(result).toEqual({ data: { row: { first: 42, second: 1 } } });
    expect(calls).toEqual(['batch', 'rich', 'plain', 'batch', 'rich', 'plain', 'method']);
  }
  expect(findOperationRecipe(document, schema, null)).toBeTruthy();
});

test('keeps resolver precedence local to each prepared column', async () => {
  const document = parse('{ row { one two } other: row { one two } }');
  const read = vi.fn(() => () => 3);
  const request = {
    schema,
    document,
    resolvers: {
      'Query.row': () => ({ one: 1, two: 2 }),
      get 'Row.two'() {
        return read();
      },
    },
    plainResolvers: { 'Row.two': () => 4 },
  };
  for (let i = 0; i < 4; i++) {
    read.mockClear();
    const row = { one: 1, two: 3 };
    expect(await execute(request)).toEqual({ data: { row, other: row } });
    expect(read).toHaveBeenCalledTimes(2);
  }
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ cursorTarget: undefined });
});

test('preserves canonical String and ID results in prepared list columns', async () => {
  const schema = buildTestSchema(
    'type Query { rows: [Row!]! other: Row } type Row { id: ID label: String }',
  );
  const document = parse('{ rows { id label } other { id } }');
  const valid = { id: 'one', label: '\u{1F680}' };
  const request = { schema, document, root: { rows: [valid], other: valid } };
  for (let i = 0; i < 3; i++) await execute(request);
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ cursorTarget: undefined });

  const reads = vi.fn(() => Promise.resolve('four'));
  const rows = [
    valid,
    { id: 42, label: '\uD800' },
    { id: '\uD800', label: 'three' },
    {
      get id() {
        return reads();
      },
      label: 'four',
    },
  ];
  const result = await execute({ ...request, root: { rows, other: valid } });
  expect(result.data).toEqual({
    rows: [
      valid,
      { id: '42', label: null },
      { id: null, label: 'three' },
      { id: 'four', label: 'four' },
    ],
    other: { id: 'one' },
  });
  expect(result.errors?.map(error => error.path)).toEqual([
    ['rows', 2, 'id'],
    ['rows', 1, 'label'],
  ]);
  expect(reads).toHaveBeenCalledTimes(1);
});

test.each([false, true])(
  'groups abstract rows without replay or reordered slots (resolver=%s)',
  async hooked => {
    const schema = buildTestSchema(`
    type Query { rows: [Row] }
    interface Row { id: Int }
    type A implements Row { id: Int }
    type B implements Row { id: Int }
  `);
    const document = parse('{ rows { id } }');
    const read = vi.fn(() => Promise.resolve('B'));
    const rows = [
      { __typename: 'A', id: 1 },
      { __typename: 'B', id: 2 },
      { __typename: 'A', id: 3 },
      {
        get __typename() {
          return read();
        },
        id: 4,
      },
      { __typename: 'Query' },
    ];
    const batch = vi.fn<BatchResolver>((_field, parents) =>
      parents.map(row => (row as { id: number }).id),
    );
    for (let i = 0; i < 3; i++) {
      batch.mockClear();
      read.mockClear();
      const result = await execute({
        schema,
        document,
        root: { rows },
        batchResolvers: { 'A.id': batch },
        abstractResolvers: hooked
          ? { Row: row => (row as { __typename: string }).__typename }
          : undefined,
      });
      expect(result.data).toEqual({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, null] });
      expect(result.errors?.map(error => error.path)).toEqual([['rows', 4]]);
      expect(batch.mock.calls.map(call => call[1])).toEqual([[rows[0], rows[2]]]);
      expect(read).toHaveBeenCalledTimes(1);
    }
  },
);

test.each(['null', 'throw'])(
  'keeps first-seen abstract groups when a sibling list fails (%s)',
  async failure => {
    const schema = buildTestSchema(`
    type Query { boxes: [Box] } type Box { rows: [Item!] }
    interface Item { n: Int } type A implements Item { n: Int } type B implements Item { n: Int }
  `);
    const a = {};
    const first = [a, null];
    if (failure === 'throw')
      first[Symbol.iterator] = function* (): Generator<typeof a, never> {
        yield a;
        throw new Error('iteration failed');
      };
    const seen: string[] = [];
    const fail = (name: string) => () => {
      seen.push(name);
      throw new Error(name);
    };
    const result = await execute({
      schema,
      document: parse('{ boxes { rows { n } } }'),
      root: { boxes: [{ rows: first }, { rows: [{}, a] }] },
      abstractResolvers: { Item: row => (row === a ? 'A' : 'B') },
      resolvers: { 'A.n': fail('A'), 'B.n': fail('B') },
    });
    expect(seen).toEqual(['A', 'B']);
    expect(result.errors?.map(error => error.path)).toEqual([
      failure === 'throw' ? ['boxes', 0, 'rows'] : ['boxes', 0, 'rows', 1],
      ['boxes', 1, 'rows', 1, 'n'],
      ['boxes', 1, 'rows', 0, 'n'],
    ]);
  },
);

test('binds list arguments before choosing each prepared root resolver', async () => {
  const schema = buildTestSchema('type Query { rows(n: Int! = 1): [Row] } type Row { id: Int }');
  const document = parse('query ($n: Int) { a: rows(n: $n) { id } b: rows { id } }');
  for (const n of [2, 3, 4, null]) {
    const calls: string[] = [];
    const result = await execute({
      schema,
      document,
      variables: { n },
      batchResolvers: {
        'Query.rows': field => {
          calls.push(field.responseKey);
          return [[{ id: field.args.n }]];
        },
      },
      resolvers: {
        get 'Query.rows'(): never {
          throw new Error('unexpected rich resolver lookup');
        },
      },
    });
    expect(result.data).toEqual({ a: n === null ? null : [{ id: n }], b: [{ id: 1 }] });
    expect(result.errors?.map(error => error.path)).toEqual(n === null ? [['a']] : undefined);
    expect(calls).toEqual(n === null ? ['b'] : ['a', 'b']);
  }
});

test('passes current and default arguments to individual prepared root list resolvers', async () => {
  const schema = buildTestSchema('type Query { rows(n: Int! = 1): [Row] } type Row { id: Int }');
  const document = parse('query ($n: Int) { a: rows(n: $n) { id } b: rows { id } }');
  const request = { schema, document };
  for (let i = 0; i < 3; i++) await execute(request);
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ cursorTarget: undefined });

  for (const n of [2, null, 3]) {
    const lookups = vi.fn(() => (_source: unknown, args: Record<string, unknown>) => [
      { id: args.n },
    ]);
    const result = await execute({
      ...request,
      variables: { n },
      resolvers: {
        get 'Query.rows'() {
          return lookups();
        },
      },
    });
    expect(result.data).toEqual({ a: n === null ? null : [{ id: n }], b: [{ id: 1 }] });
    expect(result.errors?.map(error => error.path)).toEqual(n === null ? [['a']] : undefined);
    expect(lookups).toHaveBeenCalledTimes(n === null ? 1 : 2);
  }
});

test('reports argument errors before inspecting prepared resolver registrations', async () => {
  const schema = buildTestSchema('type Query { row(n: Int! = 1): Row } type Row { id: Int }');
  const document = parse('query ($n: Int) { a: row(n: $n) { id } b: row(n: $n) { id } }');
  const registry = new Proxy(
    {},
    {
      getOwnPropertyDescriptor() {
        throw new Error('unexpected registration lookup');
      },
    },
  );
  const request = { schema, document };
  for (let i = 0; i < 3; i++) await execute(request);
  expect(findOperationRecipe(document, schema, null)).toMatchObject({ cursorTarget: undefined });
  const result = await execute({ ...request, resolvers: registry, variables: { n: null } });
  expect(result.errors?.map(error => error.path)).toEqual([['a'], ['b']]);
});

test.each(['query', 'mutation'])(
  'reports a timed %s after a leaf column completes and cuts off later mutation roots',
  operation => {
    const schema = buildTestSchema(`
    type Query { rows: [Row] other: Row }
    type Mutation { rows: [Row] other: Row }
    type Row { value: Int }
  `);
    const document = parse(operation + ' { rows { value } other { value } }');
    const root = { rows: [1, 2, 3], other: 4 };
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const request = { schema, document, root, [operationDeadline]: 10 };
      for (let i = 0; i < 2; i++) execute(request);
      if (operation === 'query')
        expect(findOperationRecipe(document, schema, null)).toMatchObject({
          cursorTarget: undefined,
        });
      const value = vi.fn((row: unknown) => {
        if (row === 2) clock.mockReturnValue(10);
        return row;
      });
      const result = execute({ ...request, plainResolvers: { 'Row.value': value } });
      const other = operation === 'query' ? { value: 4 } : null;
      expect(result).toEqual({
        data: { rows: [{ value: 1 }, { value: 2 }, { value: 3 }], other },
        errors: [
          {
            message: 'The GraphQL operation deadline was exceeded.',
            ...(other ? {} : { path: ['other'] }),
            extensions: { code: 'OPERATION_TIMEOUT' },
          },
        ],
      });
      expect(value.mock.calls.map(([row]) => row)).toEqual(other ? [4, 1, 2, 3] : [1, 2, 3]);
    } finally {
      clock.mockRestore();
    }
  },
);

test('reports the field error and publication timeout when reading an abstract type throws at the deadline', () => {
  const schema = buildTestSchema(
    'type Query { rows: [Node] } interface Node { id: Int } type Row implements Node { id: Int }',
  );
  const document = parse('{ rows { id } }');
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const rows = [
      {
        get __typename() {
          clock.mockReturnValue(10);
          throw new Error('late');
        },
      },
    ];
    expect(execute({ schema, document, root: { rows }, ...{ [operationDeadline]: 10 } })).toEqual({
      data: { rows: [null] },
      errors: [
        { message: 'late', path: ['rows', 0], extensions: { coordinate: 'Query.rows' } },
        {
          message: 'The GraphQL operation deadline was exceeded.',
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

test.each(['object', 'null', 'throw', 'coerce', 'coerceThrow'])(
  'reports deadline expiry on a warm prepared step during %s',
  phase => {
    const schema = buildTestSchema(
      'scalar Token type Query { row: Row } type Row { one: Int next: Row token: Token }',
    );
    const object = phase === 'object';
    const document = parse(object ? '{ row { one next { one } } }' : '{ row { one token } }');
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    let late = false;
    const expire = () => {
      if (late) clock.mockReturnValue(10);
    };
    const request = {
      schema,
      document,
      root: { row: { one: 1 } },
      [operationDeadline]: 10,
      resolvers: {
        'Row.next': () => {
          expire();
          return { one: 2 };
        },
        'Row.token': () => {
          if (phase === 'null' || phase === 'throw') expire();
          if (late && phase === 'throw') throw new Error('late');
          return phase === 'null' ? null : 'ok';
        },
      },
      scalars: new Map([
        [
          'Token',
          {
            coerceResult: () => {
              expire();
              if (late && phase === 'coerceThrow') throw new Error('late');
              return 'ok';
            },
          },
        ],
      ]),
    };
    try {
      for (let i = 0; i < 3; i++) expect(execute(request)).not.toHaveProperty('errors');
      expect(findOperationRecipe(document, schema, null)?.cursorTarget?.name).toBe('Row');
      late = true;
      const timeoutError = {
        message: 'The GraphQL operation deadline was exceeded.',
        extensions: { code: 'OPERATION_TIMEOUT' },
      };
      const expected =
        phase === 'object'
          ? {
              data: { row: { one: 1, next: { one: null } } },
              errors: [{ ...timeoutError, path: ['row', 'next', 'one'] }],
            }
          : phase === 'coerce'
            ? {
                data: { row: { one: 1, token: 'ok' } },
                errors: [timeoutError],
              }
            : phase === 'null'
              ? {
                  data: { row: { one: 1, token: null } },
                  errors: [timeoutError],
                }
              : {
                  data: { row: { one: 1, token: null } },
                  errors: [
                    {
                      message: phase === 'throw' ? 'late' : 'Scalar "Token" rejected the value.',
                      path: ['row', 'token'],
                      extensions: { coordinate: 'Row.token' },
                    },
                    timeoutError,
                  ],
                };
      expect(execute(request)).toEqual(expected);
    } finally {
      clock.mockRestore();
    }
  },
);

for (const cursor of [true, false]) {
  test.each(['return', 'throw'])(
    'preserves key order on a late scalar %s with cursor=' + cursor,
    async outcome => {
      const schema = buildTestSchema(
        'scalar Token type Query { row: Row spare: Row } type Row { token: Token one: Int }',
      );
      const document = parse(
        cursor ? '{ row { token one } }' : '{ row { token one } spare { one } }',
      );
      const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
      let late = false;
      const request = {
        schema,
        document,
        root: { row: { one: 1 } },
        [operationDeadline]: 10,
        resolvers: { 'Row.token': () => 'ok' },
        scalars: new Map([
          [
            'Token',
            {
              coerceResult: () => {
                if (late) {
                  clock.mockReturnValue(10);
                  if (outcome === 'throw') throw new Error('late');
                }
                return 'ok';
              },
            },
          ],
        ]),
      };
      try {
        for (let i = 0; i < 3; i++) expect(await execute(request)).not.toHaveProperty('errors');
        expect(findOperationRecipe(document, schema, null)?.cursorTarget?.name).toBe(
          cursor ? 'Row' : undefined,
        );
        late = true;
        const result = await execute(request);
        const timeoutError = {
          message: 'The GraphQL operation deadline was exceeded.',
          extensions: { code: 'OPERATION_TIMEOUT' },
        };
        expect(result).toMatchObject({
          data: { row: { token: outcome === 'return' ? 'ok' : null, one: 1 } },
          errors:
            outcome === 'return'
              ? [timeoutError]
              : [
                  {
                    message: 'Scalar "Token" rejected the value.',
                    path: ['row', 'token'],
                    extensions: { coordinate: 'Row.token' },
                  },
                  timeoutError,
                ],
        });
        expect(Object.keys(result.data!.row as object)).toEqual(['token', 'one']);
      } finally {
        clock.mockRestore();
      }
    },
  );
}

for (const scheduler of ['ordinary', 'cursor', 'column']) {
  const name = `matches ordinary dispatch on late %s completion (${scheduler})`;
  test.each(['plain', 'getter', 'null', 'object', 'coercion'])(name, async kind => {
    const column = scheduler === 'column';
    const schema = buildTestSchema(
      'scalar Token type Query { row: Row spare: Row } type Row { token: Token one: Int next: Row two: Int }',
    );
    const field = kind === 'object' ? 'next { one }' : kind === 'coercion' ? 'token' : 'two';
    const document = parse(`{ row { late: ${field} one } ${column ? 'spare { one }' : ''} }`);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    let late = false;
    const read = () => {
      if (late) clock.mockReturnValue(10);
      return kind === 'null' ? null : 2;
    };
    const request = {
      schema,
      document,
      [operationDeadline]: 10,
      root: {
        row: {
          one: 1,
          token: 'ok',
          get two() {
            return read();
          },
          get next() {
            return { one: read() };
          },
        },
      },
      resolvers: { 'Row.one': () => 1 },
      plainResolvers: kind === 'plain' ? { 'Row.two': read } : undefined,
      scalars: new Map([['Token', { coerceResult: read }]]),
    };
    try {
      if (scheduler !== 'ordinary')
        for (let i = 0; i < 3; i++) expect(execute(request)).not.toHaveProperty('errors');
      late = true;
      const result = await execute(request);
      const lateValue = kind === 'object' ? { one: null } : kind === 'null' ? null : 2;
      expect(result).toEqual({
        data: { row: { late: lateValue, one: 1 }, ...(column && { spare: null }) },
        errors: [
          {
            message: 'The GraphQL operation deadline was exceeded.',
            ...(kind === 'object' ? { path: ['row', 'late', 'one'] } : {}),
            extensions: { code: 'OPERATION_TIMEOUT' },
          },
        ],
      });
      expect(Object.keys(result.data!.row as object)).toEqual(['late', 'one']);
    } finally {
      clock.mockRestore();
    }
  });
}

test('reports the publication deadline at a trailing null leaf', () => {
  const schema = buildTestSchema('type Query { values: [Int] }');
  const document = parse('{ values }');
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const values = [1, null];
  Object.defineProperty(values, 1, {
    get() {
      clock.mockReturnValue(10);
      return null;
    },
  });
  try {
    const request = { schema, document, root: { values }, [operationDeadline]: 10 };
    expect(execute(request)).toEqual({
      data: { values: [1, null] },
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

test('times out each aliased __typename at its own list position on depth cutoff', async () => {
  const schema = buildTestSchema('type Query { rows: [Row] } type Row { id: Int }');
  const document = parse('{ rows { kind: __typename } }');
  const rows = [{}, {}, {}];
  let tick = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => ++tick);
  try {
    const request = { schema, document, root: { rows }, [operationDeadline]: Infinity };
    for (let i = 0; i < 3; i++) {
      tick = 0;
      expect(await execute(request)).not.toHaveProperty('errors');
    }
    tick = 0;
    request[operationDeadline] = 4;
    expect(await execute(request)).toEqual({
      data: { rows: [{ kind: 'Row' }, { kind: 'Row' }, { kind: 'Row' }] },
    });
    expect(tick).toBe(3);

    tick = 0;
    request[operationDeadline] = 1;
    expect(await execute(request)).toEqual({
      data: { rows: null },
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          path: ['rows'],
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });

    tick = 0;
    request[operationDeadline] = 2;
    expect(await execute(request)).toEqual({
      data: { rows: [null, null, null] },
      errors: rows.map((_, i) => ({
        message: 'The GraphQL operation deadline was exceeded.',
        path: ['rows', i, 'kind'],
        extensions: { code: 'OPERATION_TIMEOUT' },
      })),
    });

    tick = 0;
    request[operationDeadline] = 3;
    expect(await execute(request)).toEqual({
      data: { rows: [{ kind: 'Row' }, { kind: 'Row' }, { kind: 'Row' }] },
      errors: [
        {
          message: 'The GraphQL operation deadline was exceeded.',
          extensions: { code: 'OPERATION_TIMEOUT' },
        },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

test('a failed admission does not block an eligible sibling or retry on alternation', async () => {
  const document = parse('query A($show:Boolean!){row @include(if:$show){one}} query B{row{two}}');
  const request = {
    schema,
    document,
    variables: { show: true },
    root: { row: { one: 1, two: 2 } },
  };
  const validate = vi.spyOn(validation, 'validate');
  try {
    for (const operationName of ['A', 'A', 'B', 'A', 'B', 'B']) {
      expect(await execute({ ...request, operationName })).toEqual({
        data: { row: operationName === 'A' ? { one: 1 } : { two: 2 } },
      });
    }
    expect(validate).toHaveBeenCalledTimes(2);
    expect(findOperationRecipe(document, schema, 'A')).toBeUndefined();
    expect(findOperationRecipe(document, schema, 'B')).toBeTruthy();
  } finally {
    validate.mockRestore();
  }
});

test('bounds attempts across distinct operations and charges a shared document budget', async () => {
  const document = parse(
    Array.from({ length: 12 }, (_, i) => 'query A' + i + ' {row{one}}').join(' '),
  );
  const request = { schema, document, root: { row: { one: 1 } } };
  for (let i = 0; i < 24; i++)
    expect(await execute({ ...request, operationName: 'A' + (i % 12) })).toEqual({
      data: { row: { one: 1 } },
    });
  const programs = Array.from({ length: 12 }, (_, i) =>
    findOperationRecipe(document, schema, 'A' + i),
  ).filter(Boolean);
  expect(programs.length).toBe(8);
  expect(new Set(programs.map(p => p!.budget)).size).toBe(1);
  expect(programs[0]!.budget.remaining).toBeGreaterThanOrEqual(0);
});

test('only explicit standard passes admit caller documents and each call still validates', async () => {
  const document = structuredClone(parse('{row{one}}'));
  const request = { schema, document, root: { row: { one: 7 } } };
  const validate = vi.spyOn(validation, 'validate');
  try {
    for (const mode of [false, { maxErrors: 0 }, { rules: [] }] as const)
      await execute({ ...request, validate: mode });
    expect(findOperationRecipe(document, schema, null)).toBeNull();
    validate.mockClear();
    for (let i = 0; i < 4; i++)
      expect(await execute({ ...request, validate: true })).toEqual({ data: { row: { one: 7 } } });
    expect(validate).toHaveBeenCalledTimes(4);
    expect(findOperationRecipe(document, schema, null)).toBeTruthy();
    const reject: ValidationRule = ctx => {
      ctx.report('Rejected');
      return {};
    };
    expect(await execute({ ...request, validate: { additionalRules: [reject] } })).toHaveProperty(
      'errors',
    );
  } finally {
    validate.mockRestore();
  }
});

test('rechecks admission after nested validation fills the document slots', () => {
  const names = Array.from({ length: 12 }, (_, i) => 'Read' + i);
  const document = parse(names.map(name => 'query ' + name + ' { row { one } }').join(' '));
  const run = (i: number) =>
    execute({
      schema,
      document,
      operationName: names[i],
      validate: {
        additionalRules: [
          () => {
            if (i + 1 < names.length) expect(run(i + 1)).toEqual({ data: { row: null } });
            return {};
          },
        ],
      },
    });
  execute({ schema, document, operationName: names[0] });
  expect(run(0)).toEqual({ data: { row: null } });
  expect(names.filter(name => findOperationRecipe(document, schema, name))).toEqual(
    names.slice(-8),
  );
});

test('reuses distinct root fields while evaluating conditional siblings in order', async () => {
  const document = parse(
    'query($show: Boolean!) { first: row { one } mid: row @include(if:$show) { two } last: row { one } }',
  );
  const row = vi.fn(() => ({ one: 1, two: 2 }));
  for (const show of [true, false, true, false]) {
    row.mockClear();
    const result = await execute({
      schema,
      document,
      variables: { show },
      plainResolvers: { 'Query.row': row },
    });
    expect(Object.keys(result.data!)).toEqual(show ? ['first', 'mid', 'last'] : ['first', 'last']);
    expect(row).toHaveBeenCalledTimes(show ? 3 : 2);
  }
  expect(findOperationRecipe(document, schema, null)).toBeTruthy();
});

test('projects collected literal directives and merged fragment children', async () => {
  const document = parse(
    'query { ...Root } fragment Root on Query { row @include(if:true) { ...Columns } row { one } } fragment Columns on Row { one hidden: two @skip(if:true) }',
  );
  const request = {
    schema,
    document,
    root: {
      row: {
        one: 2,
        get two() {
          throw Error('excluded');
        },
      },
    },
  };
  for (let i = 0; i < 4; i++) expect(await execute(request)).toEqual({ data: { row: { one: 2 } } });
  expect(findOperationRecipe(document, schema, null)?.projection?.coordinates).toEqual(
    new Set(['Row.one']),
  );
  expect(
    await execute({
      ...request,
      resolvers: { 'Row.one': () => 42 },
    }),
  ).toEqual({ data: { row: { one: 42 } } });
});

test('uses prepared built-in slots beside nested live scalar inputs', async () => {
  const schema = buildTestSchema(
    'scalar Extra input Box {value:[Extra]} type Query {echo(n:[Int!]):Int custom(box:Box):Int}',
  );
  const document = parse(
    '{a:echo(n:[1]) b:echo(n:2) c:custom(box:{value:[3]}) d:custom(box:{value:4})}',
  );
  const request = {
    schema,
    document,
    plainResolvers: {
      'Query.echo': (_: unknown, args: any) => args.n[0],
      'Query.custom': (_: unknown, args: any) => args.box.value[0],
    },
  };
  for (let i = 0; i < 2; i++) await execute(request);
  const ordinary = vi.spyOn(InputPlan.prototype, 'arguments');
  try {
    for (const value of [17, 23]) {
      ordinary.mockClear();
      const coerceLiteral = vi.fn(() => value);
      expect(
        await execute({ ...request, scalars: new Map([['Extra', { coerceLiteral }]]) }),
      ).toEqual({ data: { a: 1, b: 2, c: value, d: value } });
      expect(coerceLiteral).toHaveBeenCalledTimes(2);
      expect(ordinary).toHaveBeenCalledTimes(2);
    }
  } finally {
    ordinary.mockRestore();
  }
});

test('keeps an index only for scopes that can be rediscovered during collection', () => {
  for (const [source, indexed] of [
    ['{ row { one two } }', false],
    ['{ row { one } row { two } }', false],
    ['query($show:Boolean!) { row { one two @include(if:$show) } }', true],
  ] as const) {
    const document = parse(source);
    for (const show of [false, true, false, true]) {
      const result = execute({
        schema,
        document,
        root: { row: { one: 1, two: 2 } },
        variables: { show },
      });
      expect(result).toEqual({
        data: { row: !show && source.includes('@include') ? { one: 1 } : { one: 1, two: 2 } },
      });
    }
    const recipe = findOperationRecipe(document, schema, null);
    expect(recipe).toBeTruthy();
    expect(!!recipe?.read).toBe(indexed);
  }
});

test('folds merged abstract costs once per inclusion branch and compares each ceiling', async () => {
  const schema = buildTestSchema(`
    interface Node { tags: [[Int]] }
    type A implements Node { tags: [[Int]] }
    type B implements Node { tags: [[Int]] }
    type Query { node: Node }
  `);
  const document = parse(`query($show:Boolean!, $hide:Boolean!) {
    node { tags ...More @include(if:$show) }
    node { tags }
  }
  fragment More on Node { ... on A { copy:tags @skip(if:$hide) } }`);
  const load = vi.fn(() => null);
  const run = (show: boolean, hide: boolean, ceiling: number) => {
    const request = {
      schema,
      document,
      variables: { show, hide },
      plainResolvers: { 'Query.node': load },
      [operationCost]: ceiling,
    };
    return execute(request);
  };
  for (let i = 0; i < 3; i++) expect(await run(false, false, 7)).toEqual({ data: { node: null } });
  const recipe = findOperationRecipe(document, schema, null)!;
  const remaining = recipe.budget.remaining;
  expect(recipe.cost).toMatchObject({ variable: 'show', no: { total: 7 } });
  const lookup = vi.spyOn(schema.possibleTypes.get('Node')![0].fieldMap, 'get');
  try {
    await run(false, true, 7);
    expect(lookup).not.toHaveBeenCalled();
    expect(await run(true, false, 9)).toMatchObject({
      errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
    });
    expect(recipe.budget.remaining).toBe(remaining);
    expect(await run(true, false, 10)).toEqual({ data: { node: null } });
    expect(await run(true, true, 7)).toEqual({ data: { node: null } });
    expect(recipe.budget.remaining).toBe(remaining - 3 * 64);
    lookup.mockClear();
    load.mockClear();
    for (const hide of [true, false, true]) await run(true, hide, hide ? 7 : 10);
    expect(lookup).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(3);
    expect(await run(true, false, 9)).toMatchObject({
      errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
    });
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    lookup.mockRestore();
  }
});

test('reuses a live page’s child cost and stops at the original deadline checkpoint on rejection', async () => {
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { rows(n: Int): [Row] } type Row { detail: Detail } type Detail { id: Int }',
    ),
    { fieldPolicies: { 'Query.rows': { pagination: { sizeArgument: 'n' } } } },
  );
  const row = schema.types.get('Row');
  if (row?.kind !== Kind.ObjectType) throw new Error('Expected Row');
  const document = parse('query($n: Int!) { rows(n: $n) { detail { id } } }');
  const load = vi.fn(() => []);
  const run = (n: number, ceiling: number) => {
    const request = {
      schema,
      document,
      variables: { n },
      plainResolvers: { 'Query.rows': load },
      [operationCost]: ceiling,
      [operationDeadline]: 10,
    };
    return execute(request);
  };
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const lookup = vi.spyOn(row.fieldMap, 'get');
  try {
    for (let i = 0; i < 3; i++) expect(await run(1, 3)).toEqual({ data: { rows: [] } });
    expect(findOperationRecipe(document, schema, null)?.cost).toEqual({ perItem: 2, scopes: 2 });
    lookup.mockClear();
    expect(await run(2, 6)).toEqual({ data: { rows: [] } });
    expect(lookup).not.toHaveBeenCalled();
    load.mockClear();

    // NOTE(@kitten): At three, the detail field exceeds the ceiling before the id scope opens.
    let tick = 0;
    now.mockImplementation(() => (++tick >= 5 ? 10 : 0));
    expect(await run(2, 3)).toMatchObject({
      errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
    });
    expect(tick).toBe(4);
    expect(lookup).toHaveBeenCalledWith('detail');
    tick = 0;
    expect(() => run(2, 5)).toThrow(inputDeadlineExceeded);
    expect(tick).toBe(5);
    expect(load).not.toHaveBeenCalled();
  } finally {
    lookup.mockRestore();
    now.mockRestore();
  }
});

test('limits cost branches by condition count and remaining document budget', async () => {
  const schema = buildTestSchema('type Query { value: Int }');
  for (const n of [4, 5]) {
    const vars = Array.from({ length: n }, (_, i) => 'v' + i);
    const document = parse(
      'query(' +
        vars.map(v => '$' + v + ':Boolean!').join(',') +
        '){value ' +
        vars.map(v => v + ':value @include(if:$' + v + ')').join(' ') +
        '}',
    );
    const run = (show: boolean) => {
      const request = {
        schema,
        document,
        variables: Object.fromEntries(vars.map(v => [v, show])),
        [operationCost]: n + 1,
      };
      return execute(request);
    };
    for (let i = 0; i < 3; i++) await run(false);
    const recipe = findOperationRecipe(document, schema, null)!;
    expect(Boolean(recipe.cost)).toBe(n === 4);
    const before = recipe.cost && structuredClone(recipe.cost);
    recipe.budget.remaining = 63;
    expect(await run(true)).toHaveProperty('data.v0');
    expect(recipe.budget.remaining).toBe(63);
    expect(recipe.cost).toEqual(before);
  }
});

test('replays recurring abstract peer and merged scope deadline checks on cost hits', async () => {
  const schema = buildTestSchema(`
    interface Node { id: Int }
    type A implements Node { id: Int }
    type B implements Node { id: Int }
    type Query { node: Node }
  `);
  const document = parse('{ node { id } node { id } }');
  const load = vi.fn(() => null);
  const request = {
    schema,
    document,
    plainResolvers: { 'Query.node': load },
    [operationCost]: 3,
    [operationDeadline]: 10,
  };
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    for (let i = 0; i < 4; i++) expect(await execute(request)).toEqual({ data: { node: null } });
    expect(findOperationRecipe(document, schema, null)?.cost).toEqual({ total: 3, scopes: 3 });
    for (let cutoff = 1; cutoff <= 4; cutoff++) {
      load.mockClear();
      let tick = 0;
      now.mockImplementation(() => (++tick >= cutoff ? 10 : 0));
      expect(() => execute(request)).toThrow(inputDeadlineExceeded);
      expect(tick).toBe(cutoff);
      expect(load).not.toHaveBeenCalled();
    }
  } finally {
    now.mockRestore();
  }
});

test('filters nested candidates per concrete type without losing static fragment children', async () => {
  const schema = buildTestSchema(`
    type Query { nodes: [Node!]! }
    interface Node { id: Int }
    type A implements Node { id: Int child: A }
    type B implements Node { id: Int other: Int }
  `);
  const document = parse(`
    query($on:Boolean!) { nodes {
      ... on A { ...Fixed mid:id @skip(if:$on) ...Fixed }
      ... on B { mid:other @include(if:$on) }
      last:id
    }}
    fragment Fixed on A { child { id id } }
  `);
  const root = {
    nodes: [
      { __typename: 'A', id: 1, child: { id: 2 } },
      { __typename: 'B', id: 3, other: 4 },
    ],
  };
  for (const on of [false, true, false, true]) {
    const result = await execute({ schema, document, variables: { on }, root });
    expect(JSON.stringify(result.data)).toBe(
      JSON.stringify({
        nodes: [
          { child: { id: 2 }, ...(!on && { mid: 1 }), last: 1 },
          { ...(on && { mid: 4 }), last: 3 },
        ],
      }),
    );
  }
  const scope = findOperationRecipe(document, schema, null)!.root.groups[0].fields[0].children;
  expect(scope).toMatchObject({
    conditional: expect.arrayContaining([
      expect.objectContaining({ type: expect.objectContaining({ name: 'A' }) }),
      expect.objectContaining({ type: expect.objectContaining({ name: 'B' }) }),
    ]),
  });
});

test('collects overlapping conditional nodes and variable spreads in encounter order', async () => {
  const document = parse(`query($on:Boolean!) {
    row { first:row @include(if:$on){ one } two ...Shared @skip(if:$on) first:row { two } ...Shared }
  } fragment Shared on Row { one }`);
  const root = { row: { one: 1, two: 2, row: { one: 3, two: 4 } } };
  for (const on of [false, true, false, true]) {
    const result = await execute({ schema, document, root, variables: { on } });
    expect(JSON.stringify(result.data)).toBe(
      JSON.stringify({
        row: on
          ? { first: { one: 3, two: 4 }, two: 2, one: 1 }
          : { two: 2, one: 1, first: { two: 4 } },
      }),
    );
  }
});

test('keeps the fixed parent when conditional descendants exceed the shared budget', async () => {
  const fields = Array.from({ length: 500 }, (_, i) => 'a' + i + ':one').join(' ');
  const document = parse(
    'query($on:Boolean!){ row { two row @include(if:$on) {' + fields + '} } }',
  );
  for (const on of [false, true, false]) {
    expect(
      await execute({ schema, document, variables: { on }, root: { row: { two: 2, row: null } } }),
    ).toEqual({ data: { row: on ? { two: 2, row: null } : { two: 2 } } });
  }
  const root = findOperationRecipe(document, schema, null)!.root;
  expect(root.groups[0].fields[0].children).not.toHaveProperty('conditional', expect.anything());
});

test('retains only bounded cost evidence for oversized plans and rechecks stricter ceilings', async () => {
  const aliases = Array.from({ length: 450 }, (_, i) => 'a' + i + ':one').join(' ');
  const document = parse(
    'query Wide($on:Boolean!) {row {' +
      aliases +
      ' row {two @include(if:$on)}}} query Small {row{two}}',
  );
  const load = vi.fn(() => null);
  const run = (on: boolean, ceiling: number, operationName = 'Wide') =>
    execute({
      schema,
      document,
      operationName,
      variables: { on },
      plainResolvers: { 'Query.row': load },
      ...{ [operationCost]: ceiling },
    });
  for (let i = 0; i < 5; i++) expect(await run(false, 452)).toEqual({ data: { row: null } });
  expect(findOperationRecipe(document, schema, 'Wide')).toBeUndefined();
  const row = schema.types.get('Row')!;
  if (row.kind !== Kind.ObjectType) throw Error('Expected object');
  const lookup = vi.spyOn(row.fieldMap, 'get');
  try {
    await run(false, 452);
    expect(lookup).not.toHaveBeenCalled();
    load.mockClear();
    for (const [on, limit] of [
      [true, 452],
      [false, 451],
    ] as const) {
      expect(await run(on, limit)).toMatchObject({
        errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
      });
    }
    expect(load).not.toHaveBeenCalled();
    expect(await run(true, 453)).toEqual({ data: { row: null } });
    expect(await run(false, 2, 'Small')).toEqual({ data: { row: null } });
  } finally {
    lookup.mockRestore();
  }
});

test('reuses timed selection eligibility while keeping sibling deadlines and reads live', () => {
  const document = parse('{ row { one kind:__typename two } }');
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const read = vi.fn(() => 1);
  try {
    const root = {
      row: {
        get one() {
          return read();
        },
        two: 2,
      },
    };
    const request = { schema, document, root, [operationDeadline]: 10 };
    for (let i = 0; i < 4; i++)
      expect(execute(request)).toEqual({ data: { row: { one: 1, kind: 'Row', two: 2 } } });
    expect(findOperationRecipe(document, schema, null)?.timedPositions).toBe(true);
    read.mockClear();
    expect(
      execute({
        ...request,
        root: {
          get row() {
            clock.mockReturnValue(10);
            return root.row;
          },
        },
      }),
    ).toMatchObject({
      errors: ['one', 'kind', 'two'].map(k => ({
        path: ['row', k],
        extensions: { code: 'OPERATION_TIMEOUT' },
      })),
    });
    expect(read).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

test('keeps timed integer array coercion, paths and accessor counts at the prefix boundary', () => {
  const schema = buildTestSchema('type Query { nums: [Int] }');
  const document = parse('{nums}');
  const read = vi.fn(() => 2147483648);
  const nums = [-0, -2147483648, 2147483647, 0, 1];
  Object.defineProperty(nums, 3, { get: read });
  const request = {
    schema,
    document,
    root: { nums },
    [operationDeadline]: performance.now() + 60000,
  };
  expect(execute(request)).toMatchObject({
    data: { nums: [-0, -2147483648, 2147483647, null, 1] },
    errors: [{ path: ['nums', 3] }],
  });
  expect(read).toHaveBeenCalledTimes(1);
});

test('resumes timed Int property columns on methods, invalid numbers and thrown getters', async () => {
  const schema = buildTestSchema('type Query { rows: [Row] } type Row { n: Int }');
  const document = parse('{rows{__typename n}}');
  for (const [bad, expected] of [
    [() => 2147483648, null],
    [
      () => {
        throw Error('read failed');
      },
      null,
    ],
    [() => () => 7, 7],
  ] as const) {
    const read = vi.fn(bad);
    const rows = [
      { n: -0 },
      {
        get n() {
          return read();
        },
      },
      { n: 2 },
    ];
    for (let i = 0; i < 4; i++) {
      const request = {
        schema,
        document,
        root: { rows },
        [operationDeadline]: performance.now() + 60000,
      };
      const result = await execute(request);
      expect(result.data).toEqual({ rows: [-0, expected, 2].map(n => ({ __typename: 'Row', n })) });
      expect(result.errors?.map(e => e.path)).toEqual(
        expected === null ? [['rows', 1, 'n']] : undefined,
      );
    }
    expect(read).toHaveBeenCalledTimes(4);
  }
});

test('isolates unlimited input proofs from cost and checks the other inclusion branch', async () => {
  const schema = schemaFromSDL(
    parseSchema('type Query { view: View } type View { n: Int page(first: Int): Int }'),
    {
      fieldPolicies: { 'View.page': { pagination: { sizeArgument: 'first', maxSize: 5 } } },
    },
  );
  const document = parse(
    'query($show:Boolean!,$n:Int!){view{n page(first:$n) @include(if:$show)}}',
  );
  const load = vi.fn(() => ({ n: 1 }));
  const run = (show: boolean, n: number, limit = Infinity) =>
    execute({
      schema,
      document,
      variables: { show, n },
      plainResolvers: { 'Query.view': load, 'View.page': (_p, args) => args.first },
      ...{ [operationCost]: limit },
    });
  for (let i = 0; i < 4; i++) expect(await run(false, -1)).toEqual({ data: { view: { n: 1 } } });
  const program = findOperationRecipe(document, schema, null)!;
  expect(program.inputs).toMatchObject({ variable: 'show', no: { total: 0, scopes: 2 } });
  expect(program.cost).toBeUndefined();
  load.mockClear();
  expect(await run(false, 0, 1)).toMatchObject({
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(await run(true, -1)).toMatchObject({
    errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }],
  });
  expect(load).not.toHaveBeenCalled();
  expect(await run(true, 20)).toEqual({ data: { view: { n: 1, page: 5 } } });
  expect(await run(false, -1, 2)).toEqual({ data: { view: { n: 1 } } });
  expect(program.cost).toMatchObject({ variable: 'show', no: { total: 2 } });
  expect(program.inputs).not.toHaveProperty('yes');
});

test.each([Infinity, 100])(
  'keeps the clamp and defaults live on fixed nested pages at ceiling %s',
  async ceiling => {
    const schema = schemaFromSDL(
      parseSchema('type Query { view: View } type View { page(n: Int): [Int] }'),
      {
        fieldPolicies: {
          'View.page': { pagination: { sizeArgument: 'n', maxSize: 5, defaultSize: 2 } },
        },
      },
    );
    const document = parse('{view{a:page(n:12) b:page c:page(n:null)}}');
    const run = (limit: number) =>
      execute({
        schema,
        document,
        root: { view: {} },
        plainResolvers: { 'View.page': (_p, args) => [args.n] },
        ...{ [operationCost]: limit },
      });
    for (let i = 0; i < 5; i++)
      expect(await run(ceiling)).toEqual({ data: { view: { a: [5], b: [2], c: [2] } } });
    const recipe = findOperationRecipe(document, schema, null)!;
    expect(ceiling === Infinity ? recipe.inputs : recipe.cost).toMatchObject({ pagination: true });
    expect(await run(9)).toMatchObject({
      errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
    });
    expect(await run(10)).toEqual({ data: { view: { a: [5], b: [2], c: [2] } } });
  },
);

test('never folds a variable nested page into the literal sibling proof before a mutation', async () => {
  const schema = schemaFromSDL(
    parseSchema(
      'type Query { ok:Int } type Mutation { write: View } type View { page(n: Int): [Int] }',
    ),
    {
      fieldPolicies: { 'View.page': { pagination: { sizeArgument: 'n' } } },
    },
  );
  const document = parse('mutation($n:Int!){write{a:page(n:2) b:page(n:$n)}}');
  const write = vi.fn(() => null);
  const run = (n: number) =>
    execute({
      schema,
      document,
      variables: { n },
      plainResolvers: { 'Mutation.write': write },
      ...{ [operationCost]: 6 },
    });
  for (let i = 0; i < 5; i++) expect(await run(3)).toEqual({ data: { write: null } });
  write.mockClear();
  expect(await run(4)).toMatchObject({
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(await run(-1)).toMatchObject({
    errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }],
  });
  expect(write).not.toHaveBeenCalled();
});

test('a timed Int coercion error does not reread the source array', async () => {
  const schema = buildTestSchema('type Query {rows:[Row]} type Row {n:Int}');
  const document = parse('{rows{__typename n}}');
  const read = vi.fn(() => ({ n: 2147483648 }));
  const rows = [{ n: 1 }, { n: 2 }];
  Object.defineProperty(rows, 0, { get: read });
  const request = {
    schema,
    document,
    root: { rows },
    [operationDeadline]: performance.now() + 60000,
  };
  for (let i = 0; i < 5; i++) {
    read.mockClear();
    const result = await execute(request);
    expect(result.errors?.map(e => e.path)).toEqual([['rows', 0, 'n']]);
    expect(read).toHaveBeenCalledTimes(2);
  }
});

test('folds literal pages separately for concrete implementations and dispatches each clamp', async () => {
  const schema = schemaFromSDL(
    parseSchema(`
    type Query { nodes: [Node] }
    interface Node { page(n:Int): [Int] }
    type A implements Node { page(n:Int): [Int] }
    type B implements Node { page(n:Int): [Int] }
  `),
    {
      fieldPolicies: {
        'Node.page': { pagination: { sizeArgument: 'n', maxSize: 2 } },
        'B.page': { pagination: { sizeArgument: 'n', maxSize: 3 } },
      },
    },
  );
  const document = parse('{ nodes { ... on Node { page(n:10) } } }');
  const nodes = vi.fn(() => [{ __typename: 'A' }, { __typename: 'B' }]);
  const run = (limit: number) =>
    execute({
      schema,
      document,
      plainResolvers: {
        'Query.nodes': nodes,
        'A.page': (_p, args) => [args.n],
        'B.page': (_p, args) => [args.n],
      },
      ...{ [operationCost]: limit },
    });
  for (let i = 0; i < 5; i++)
    expect(await run(7)).toEqual({ data: { nodes: [{ page: [2] }, { page: [3] }] } });
  expect(findOperationRecipe(document, schema, null)?.cost).toMatchObject({
    total: 7,
    pagination: true,
  });
  nodes.mockClear();
  expect(await run(6)).toMatchObject({
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(nodes).not.toHaveBeenCalled();
});

// @ref LLP 0009#executor
test('binds merged and argument-bearing fields at their turn after a pending root', async () => {
  const schema = buildTestSchema(`
    type Query { row: Row }
    type Row { first: Int value(n: Int = 5): Int last: Int }
  `);
  const document = parse(`query Read($n: Int!) {
    row { first a: value(n: $n) last }
    row { a: value(n: $n) b: value }
  }`);
  const events: string[] = [];
  let offset = 0;
  const request = {
    schema,
    document,
    plainResolvers: {
      'Query.row': async () => ({}),
      'Row.first': () => {
        events.push('first');
        return ++offset;
      },
      get 'Row.last'() {
        const current = offset;
        return () => {
          events.push('last');
          return current;
        };
      },
    },
  };
  for (const n of [1, 2, 3, 4]) {
    events.length = 0;
    const result = await execute({
      ...request,
      variables: { n },
      resolvers: {
        'Row.value': (_parent, args, _context, field) => {
          events.push('value:' + args.n + ':' + (field.mergedNodes?.length ?? 1));
          return args.n;
        },
      },
    });
    expect(result).toEqual({ data: { row: { first: n, a: n, last: n, b: 5 } } });
    expect(events).toEqual(['first', 'value:' + n + ':2', 'last', 'value:5:1']);
  }
  expect(findOperationRecipe(document, schema, 'Read')?.cursorTarget?.name).toBe('Row');
});

// @ref LLP 0009#result-representation
test.each([19, 20, 24])(
  'preserves response keys on prepared records with %i fields',
  async width => {
    const schema = buildTestSchema(
      'type Query { row: Row rows: [Row] } type Row { value: Int later: Int }',
    );
    const keys = ['__proto__', 'later', 'constructor', 'toString'];
    while (keys.length < width) keys.push('key' + keys.length);
    const fields = keys.map(key => (key === 'later' ? key : key + ': value')).join(' ');
    const document = parse('{ row { ' + fields + ' } rows { ' + fields + ' } }');
    for (const value of [1, 2, 3, 4]) {
      const row = { value, later: Promise.resolve(value + 1) };
      const root = { row: Promise.resolve(row), rows: [row, null, row] };
      const result = await execute({ schema, document, root });
      const expected = Object.fromEntries(
        keys.map(key => [key, key === 'later' ? value + 1 : value]),
      );
      expect(result).toEqual({ data: { row: expected, rows: [expected, null, expected] } });
      const rows = result.data!.rows as object[];
      for (const record of [result.data!.row as object, rows[0], rows[2]]) {
        expect(Object.getPrototypeOf(record)).toBeNull();
        expect(Object.keys(record)).toEqual(keys);
        expect(Object.getOwnPropertyDescriptor(record, '__proto__')).toEqual({
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
  },
);

// @ref LLP 0009#result-representation
test.each([19, 20, 24])(
  'keeps ordered keys on nested columns with %i child fields',
  async width => {
    const schema = buildTestSchema(
      'type Query { rows: [Row!]! } type Row { child: Child } type Child { value: Int! }',
    );
    const keys = [
      '__proto__',
      'constructor',
      ...Array.from({ length: width - 2 }, (_, i) => 'k' + i),
    ];
    const selection = keys.map(key => key + ': value').join(' ');
    const document = parse('{ rows { child { ' + selection + ' } } }');
    const rows = Array.from({ length: 20 }, (_, i) => ({ child: i === 3 ? null : { value: i } }));
    const plainResolvers = {
      'Query.rows': async () => rows,
      'Row.child': (row: (typeof rows)[number]) => row.child,
      'Child.value': (child: { value: number }) => child.value,
    };
    for (let repeat = 0; repeat < 4; repeat++) {
      const result = await execute({ schema, document, plainResolvers });
      expect(result.errors).toBeUndefined();
      const data = result.data!.rows as { child: Record<string, number> | null }[];
      expect(data).toHaveLength(rows.length);
      for (const [i, { child }] of data.entries()) {
        if (i === 3) {
          expect(child).toBeNull();
        } else {
          expect(Object.getPrototypeOf(child)).toBeNull();
          expect(Object.keys(child!)).toEqual(keys);
          expect(child!.__proto__).toBe(i);
        }
      }
    }
  },
);

// @ref LLP 0009#result-representation
test.each([19, 20, 32])(
  'projects %i ordered keys and falls back on a late promise',
  async width => {
    const schema = buildTestSchema(
      'type Query { rows: [Row!]! } type Row { value: Int! last: Int! }',
    );
    const keys = [
      '__proto__',
      'constructor',
      ...Array.from({ length: width - 3 }, (_, i) => 'k' + i),
    ];
    const selection = keys.map(key => key + ': value').join(' ');
    const document = parse('{ rows { ' + selection + ' last } }');
    for (const value of [1, 2, 3, 4, 5]) {
      const last = value === 4 ? Promise.resolve(value + 1) : value + 1;
      const root = { rows: [{ value, last }] };
      const result = await execute({ schema, document, root });
      const expected = Object.fromEntries([...keys.map(key => [key, value]), ['last', value + 1]]);
      expect(result).toEqual({ data: { rows: [expected] } });
      const [record] = result.data!.rows as object[];
      expect(Object.getPrototypeOf(record)).toBeNull();
      expect(Object.keys(record)).toEqual([...keys, 'last']);
    }
    expect(findOperationRecipe(document, schema, null)?.projection).toBeDefined();
  },
);

// @ref LLP 0009#executor
test('keeps sparse child paths when a sibling suspends a prepared column', async () => {
  const schema = buildTestSchema(`
    type Query { rows: [Row!]! }
    type Row { child: Item sibling: Int }
    type Item { value: Int }
  `);
  const document = parse(`query Read($include: Boolean!) {
    rows { child { value } sibling child { value @include(if: $include) } }
  }`);
  const rows = [{ child: 1 }, { child: null }, { child: 3 }];
  for (const suspend of [false, true, false, true, false]) {
    const calls: string[] = [];
    const result = await execute({
      schema,
      document,
      root: { rows },
      variables: { include: suspend },
      plainResolvers: {
        'Row.sibling': () => {
          calls.push('sibling');
          return suspend ? Promise.resolve(2) : 2;
        },
      },
      resolvers: {
        'Item.value': (parent, _args, _context, field) => {
          expect(field.signal.aborted).toBe(false);
          calls.push(field.path().join('.') + '/' + (field.mergedNodes?.length ?? 1));
          return parent;
        },
      },
    });
    expect(result).toEqual({
      data: {
        rows: [
          { child: { value: 1 }, sibling: 2 },
          { child: null, sibling: 2 },
          { child: { value: 3 }, sibling: 2 },
        ],
      },
    });
    const count = suspend ? 2 : 1;
    expect(calls).toEqual([
      'sibling',
      'sibling',
      'sibling',
      'rows.0.child.value/' + count,
      'rows.2.child.value/' + count,
    ]);
  }
  expect(findOperationRecipe(document, schema, 'Read')?.cursorTarget?.name).toBe('Row');
});
