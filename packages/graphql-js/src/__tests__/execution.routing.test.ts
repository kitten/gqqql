import * as validation from '@gqqql/validation/internal';
import { expect, test, vi } from 'vitest';
import {
  buildSchema,
  defaultFieldResolver,
  execute,
  executeSync,
  parse,
  type GraphQLEnumType,
  type GraphQLObjectType,
} from '../index';

test('keeps predicate order and later failures after a synchronous match', async () => {
  const schema = buildSchema(
    'union Item = A | B type A { a: Int } type B { b: Int } type Query { item: Item }',
  );
  const request = { schema, document: parse('{ item { __typename } }'), rootValue: { item: {} } };
  const a = schema.getType('A') as GraphQLObjectType;
  const b = schema.getType('B') as GraphQLObjectType;
  a.isTypeOf = b.isTypeOf = () => true;
  expect(executeSync(request)).toEqual({ data: { item: { __typename: 'A' } } });
  a.isTypeOf = async () => true;
  expect(await execute(request)).toEqual({ data: { item: { __typename: 'A' } } });
  a.isTypeOf = () => true;
  b.isTypeOf = async () => {
    throw new Error('later predicate');
  };
  expect((await execute(request)).errors?.[0]).toMatchObject({
    message: 'later predicate',
    path: ['item'],
  });
});

test('keeps composite callback arguments fresh across alternating fields and aliases', () => {
  const schema = buildSchema(`
    type Query { rows: [Row] }
    type Row { a(x: Int): Item b(y: Int): Item }
    type Item { value: Int }
  `);
  const document = parse('{ rows { a { value } b(y: 2) { value } again: a(x: 3) { value } } }');
  const fields = (schema.getType('Row') as GraphQLObjectType).getFields();
  const calls = new Set();
  fields.a.resolve = fields.b.resolve = (_, args, __, info) => {
    expect(Object.getPrototypeOf(args)).toBeNull();
    expect(info.path.typename).toBe('Row');
    calls.add(args);
    const value = args.x ?? args.y ?? 1;
    Object.assign(args, { x: 99 });
    return { value };
  };
  const row = { a: { value: 1 }, b: { value: 2 }, again: { value: 3 } };
  expect(executeSync({ schema, document, rootValue: { rows: [{}, {}] } })).toEqual({
    data: { rows: [row, row] },
  });
  expect(calls.size).toBe(6);
});

test('serializes live enum values and preserves failures on individual list items', async () => {
  const schema = buildSchema('enum State { A B } type Query { states: [State] }');
  const state = schema.getType('State') as GraphQLEnumType;
  const document = parse('{ states }');
  const result = executeSync({ schema, document, rootValue: { states: ['A', 'bad'] } });
  expect(result.data).toEqual({ states: ['A', null] });
  expect(result.errors?.[0]).toMatchObject({
    message: 'Invalid output value for enum State.',
    path: ['states', 1],
    originalError: expect.any(TypeError),
  });
  state.getValue('A')!.value = NaN;
  state.getValue('B')!.value = -0;
  const states = [NaN, Promise.resolve(0), null];
  expect(await execute({ schema, document, rootValue: { states } })).toEqual({
    data: { states: ['A', 'B', null] },
  });
});

test('preserves property order and method receivers with the explicit default resolver', () => {
  const schema = buildSchema('type Query { rows: [Row] } type Row { a: Int b: Int }');
  const document = parse('{ rows { a b } }');
  const calls: string[] = [];
  const rows = [1, 2].map(id => ({
    id,
    get a() {
      calls.push('a' + id);
      return id;
    },
    b() {
      calls.push('b' + this.id);
      return this.id;
    },
  }));
  const request = { schema, document, rootValue: { rows } };
  for (const fieldResolver of [defaultFieldResolver, undefined, defaultFieldResolver]) {
    calls.length = 0;
    expect(executeSync({ ...request, fieldResolver })).toEqual({
      data: {
        rows: [
          { a: 1, b: 1 },
          { a: 2, b: 2 },
        ],
      },
    });
    if (fieldResolver) expect(calls).toEqual(['a1', 'a2', 'b1', 'b2']);
  }
});

test('expands concrete abstract-type routing lazily per concrete type hit', () => {
  const typeCount = 200;
  const types = Array.from(
    { length: typeCount },
    (_, i) => `type T${i} implements Node { id: Int }`,
  );
  const schema = buildSchema(`
    type Query { node: Node }
    interface Node { id: Int }
    ${types.join('\n')}
  `);
  const aliases = Array.from({ length: 32 }, (_, i) => `a${i}: id`).join(' ');
  const document = parse(`{ node { ${aliases} } }`);

  let unreachedReads = 0;
  const probe = {
    get() {
      unreachedReads++;
      return undefined;
    },
  };
  for (let i = 2; i < typeCount; i++) {
    const type = schema.getType(`T${i}`) as GraphQLObjectType;
    Object.defineProperty(type, 'getFields', probe);
  }
  const t0 = schema.getType('T0') as GraphQLObjectType;
  const t1 = schema.getType('T1') as GraphQLObjectType;
  t0.getFields().id.resolve = () => 10;
  t1.getFields().id.resolve = () => 20;

  for (let run = 0; run < 2; run++) {
    const result = executeSync({ schema, document, rootValue: { node: { __typename: 'T0' } } });
    expect(result.errors).toBeUndefined();
    expect((result.data as { node: Record<string, number> }).node.a0).toBe(10);
    expect((result.data as { node: Record<string, number> }).node.a31).toBe(10);
    expect(unreachedReads).toBe(0);
  }

  const secondType = executeSync({ schema, document, rootValue: { node: { __typename: 'T1' } } });
  expect(secondType.errors).toBeUndefined();
  expect((secondType.data as { node: Record<string, number> }).node.a0).toBe(20);
  expect(unreachedReads).toBe(0);
});

test('lazily routes nested abstract types, merged selections, dynamic paths and overlapping executions', async () => {
  const schema = buildSchema(`
    type Query { direct: Shared node: Outer }
    interface Outer { shared: Shared inner: Inner }
    interface Inner { label: String }
    type T0 implements Outer { shared: Shared inner: Inner }
    type T1 implements Outer { shared: Shared inner: Inner }
    type I0 implements Inner { label: String }
    type Shared { child: Leaf }
    type Leaf { id: Int }
  `);
  const document = parse(`{
    direct { child { id } }
    node {
      shared { child { id } }
      ... on T0 { inner { label } }
      ... on T1 { inner { label } }
    }
    node {
      ... on T0 { extra: inner { label } }
    }
  }`);
  const leafPaths: Array<string | undefined> = [];
  (schema.getType('Leaf') as GraphQLObjectType).getFields().id.resolve = (
    source: { id: number },
    _args,
    _ctx,
    info,
  ) => {
    leafPaths.push(info.path.prev?.typename);
    return source.id;
  };
  (schema.getType('I0') as GraphQLObjectType).getFields().label.resolve = async (
    source: { label: string },
    _args,
    _ctx,
    info,
  ) => `${info.parentType.name}:${source.label}`;

  const rootValue = {
    direct: { child: { id: 1 } },
    node: Promise.resolve({
      __typename: 'T0',
      shared: { child: { id: 2 } },
      inner: { __typename: 'I0', label: 'ok' },
    }),
  };

  const [first, second] = await Promise.all([
    execute({ schema, document, rootValue }),
    execute({
      schema,
      document,
      rootValue: {
        direct: { child: { id: 3 } },
        node: Promise.resolve({
          __typename: 'T1',
          shared: { child: { id: 4 } },
          inner: { __typename: 'I0', label: 'custom' },
        }),
      },
      fieldResolver(source, _args, _ctx, info) {
        if (info.fieldName === 'label') return `fallback:${source.label}`;
        return defaultFieldResolver(source, _args, _ctx, info);
      },
    }),
  ]);

  expect(first).toEqual({
    data: {
      direct: { child: { id: 1 } },
      node: { shared: { child: { id: 2 } }, inner: { label: 'I0:ok' }, extra: { label: 'I0:ok' } },
    },
  });
  expect(second).toEqual({
    data: {
      direct: { child: { id: 3 } },
      node: { shared: { child: { id: 4 } }, inner: { label: 'I0:custom' } },
    },
  });
  expect(leafPaths).toEqual(['Shared', 'Shared', 'Shared', 'Shared']);
});

test('rolls back lazy concrete routing after a transient getFields or hook-read throw', () => {
  const schema = buildSchema(`
    type Query { nodes: [Node] }
    interface Node { secret: String }
    type T0 implements Node { secret: String }
    type T1 implements Node { secret: String }
  `);
  const document = parse('{ nodes { secret } }');

  const t0 = schema.getType('T0') as GraphQLObjectType;
  const originalGetFields = t0.getFields.bind(t0);
  let fieldAttempts = 0;
  t0.getFields = () => {
    if (fieldAttempts++ === 0) throw new Error('transient getFields failure');
    const fields = originalGetFields();
    fields.secret.resolve = () => 'resolved-by-T0';
    return fields;
  };

  const t1 = schema.getType('T1') as GraphQLObjectType;
  let resolveReads = 0;
  Object.defineProperty(t1.getFields().secret, 'resolve', {
    configurable: true,
    get() {
      if (resolveReads++ === 0) throw new Error('transient resolve getter failure');
      return () => 'resolved-by-T1';
    },
  });

  const first = executeSync({
    schema,
    document,
    rootValue: {
      nodes: [
        { __typename: 'T0', secret: 'leaked-0' },
        { __typename: 'T0', secret: 'leaked-1' },
        { __typename: 'T1', secret: 'leaked-2' },
        { __typename: 'T1', secret: 'leaked-3' },
      ],
    },
  });
  expect(first.data).toEqual({
    nodes: [null, { secret: 'resolved-by-T0' }, null, { secret: 'resolved-by-T1' }],
  });
  expect(first.errors?.map(error => [error.message, error.path])).toEqual([
    ['transient getFields failure', ['nodes', 0]],
    ['transient resolve getter failure', ['nodes', 2]],
  ]);

  const second = executeSync({
    schema,
    document,
    rootValue: {
      nodes: [
        { __typename: 'T0', secret: 'leaked-0' },
        { __typename: 'T1', secret: 'leaked-1' },
      ],
    },
  });
  expect(second).toEqual({
    data: {
      nodes: [{ secret: 'resolved-by-T0' }, { secret: 'resolved-by-T1' }],
    },
  });
});

test.each([undefined, 100])('admits standalone fragment grammar with token limit %s', maxTokens => {
  const schema = buildSchema('type Query {value:Int}');
  const document = parse('query A {value}', { fragmentArguments: true, maxTokens });
  const validate = vi.spyOn(validation, 'validate');
  try {
    for (const operationName of ['A', undefined, 'A', undefined]) {
      expect(executeSync({ schema, document, operationName, rootValue: { value: 3 } })).toEqual({
        data: { value: 3 },
      });
    }
    expect(validate).toHaveBeenCalledOnce();
  } finally {
    validate.mockRestore();
  }
});

test('rechecks installed resolvers before reusing bindings with a fallback', () => {
  const schema = buildSchema('type Query { value:Int }');
  const definition = schema.getQueryType()!.getFields().value;
  const request = { schema, document: parse('{value}'), rootValue: { value: 1 } };
  for (const n of [42, 43]) {
    const fieldResolver = vi.fn(() => n);
    definition.resolve = () => 7;
    for (let i = 0; i < 3; i++)
      expect(executeSync({ ...request, fieldResolver })).toEqual({ data: { value: 7 } });
    expect(fieldResolver).not.toHaveBeenCalled();
    definition.resolve = undefined;
    expect(executeSync({ ...request, fieldResolver })).toEqual({ data: { value: n } });
    expect(fieldResolver).toHaveBeenCalledOnce();
    expect(executeSync(request)).toEqual({ data: { value: 1 } });
  }
});

test('keeps fallback snapshots local across overlapping concrete routes', async () => {
  const schema = buildSchema('type Query { row:Row } type Row { n:Int }');
  const request = { schema, document: parse('{row{n}}') };
  const field = (schema.getType('Row') as GraphQLObjectType).getFields().n;
  schema.getQueryType()!.getFields().row.resolve = async () => ({});
  field.resolve = () => 7;
  const first = execute({ ...request, fieldResolver: () => 4 });
  field.resolve = undefined;
  const second = execute({ ...request, fieldResolver: () => 42 });
  expect(await first).toEqual({ data: { row: { n: 7 } } });
  expect(await second).toEqual({ data: { row: { n: 42 } } });
});

test('quiets pending predicate rejections when a later isTypeOf throws synchronously', async () => {
  const schema = buildSchema(
    'union Item = A | B type A { a: Int } type B { b: Int } type Query { item: Item }',
  );
  const a = schema.getType('A') as GraphQLObjectType;
  const b = schema.getType('B') as GraphQLObjectType;
  a.isTypeOf = () => Promise.reject(new Error('errA'));
  b.isTypeOf = () => {
    throw new Error('errB');
  };

  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const result = await execute({
      schema,
      document: parse('{ item { __typename } }'),
      rootValue: { item: {} },
    });
    expect(result.data).toEqual({ item: null });
    expect(result.errors?.[0]).toMatchObject({
      message: 'errB',
      path: ['item'],
    });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('preserves original isTypeOf throw and quiets rejections even if an earlier check throws on then lookup', async () => {
  const schema = buildSchema(
    'union Item = A | B | C type A { a: Int } type B { b: Int } type C { c: Int } type Query { item: Item }',
  );
  const a = schema.getType('A') as GraphQLObjectType;
  const b = schema.getType('B') as GraphQLObjectType;
  const c = schema.getType('C') as GraphQLObjectType;
  a.isTypeOf = () =>
    ({
      get then() {
        throw new Error('then-getter-boom');
      },
    }) as unknown as boolean;
  b.isTypeOf = () => Promise.reject(new Error('errB'));
  c.isTypeOf = () => {
    throw new Error('errC');
  };

  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const result = await execute({
      schema,
      document: parse('{ item { __typename } }'),
      rootValue: { item: {} },
    });
    expect(result.data).toEqual({ item: null });
    expect(result.errors?.[0]).toMatchObject({
      message: 'errC',
      path: ['item'],
    });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }

  const schema2 = buildSchema(
    'union Item = A | B type A { a: Int } type B { b: Int } type Query { item: Item }',
  );
  const a2 = schema2.getType('A') as GraphQLObjectType;
  const b2 = schema2.getType('B') as GraphQLObjectType;
  a2.isTypeOf = () =>
    ({
      get then() {
        throw new Error('post-loop-then-boom');
      },
    }) as unknown as boolean;
  b2.isTypeOf = () => Promise.reject(new Error('post-loop-errB'));

  const unhandled2: unknown[] = [];
  const onUnhandled2 = (reason: unknown) => {
    unhandled2.push(reason);
  };
  process.on('unhandledRejection', onUnhandled2);
  try {
    const result = await execute({
      schema: schema2,
      document: parse('{ item { __typename } }'),
      rootValue: { item: {} },
    });
    expect(result.data).toEqual({ item: null });
    expect(result.errors?.[0]).toMatchObject({
      message: 'post-loop-then-boom',
      path: ['item'],
    });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(unhandled2).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled2);
  }
});
