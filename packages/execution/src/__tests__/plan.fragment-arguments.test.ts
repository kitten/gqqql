import { fragmentArgumentsOption, resolveFeatures } from '@gqqql/ast/internal';
import { Kind, type Value } from '@gqqql/ast';
import { parseWithFragmentArguments as parse } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { InputPlan } from '@gqqql/values/internal';
import { expect, it, vi } from 'vitest';
import { execute, executeIncrementally, subscribe } from '../index';
import { bindFragmentArguments, collectFields, plan, scopedVariables } from '../plan';
import type { Arguments } from '../resolvers';

const schema = profileSchemaFromSDL(
  parseSchema(`
  scalar Token
  type Query { item(n: Int): Item, items: [Item], required: [Item!], other: String }
  type Mutation { item: Item, other: String }
  type Subscription { item(n: Int): Item }
  type Item { echo(n: Int = 9): Int, token(value: Token): String }
`),
  resolveFeatures({ [fragmentArgumentsOption]: true, incrementalDelivery: true }),
);

it('binds nested spreads without enumerating operation variables', () => {
  const document = parse(`
    query($show: Boolean!) { ...Left(n: 1) ...Right(yes: $show) }
    fragment Left($n: Int!) on Query { ...Shared(n: $n) }
    fragment Right($yes: Boolean!) on Query { other @include(if: $yes) }
    fragment Shared($n: Int!) on Query { item(n: $n) @include(if: $show) { echo } }
  `);
  const ownKeys = vi.fn(Reflect.ownKeys);
  const variables = new Proxy<Arguments>({ show: true }, { ownKeys });
  const operation = bindFragmentArguments(plan(schema, document), variables, new InputPlan(), true);
  const fields = collectFields(operation, operation.root, operation.rootType, variables);
  expect(fields.map(field => field.name)).toEqual(['item', 'other']);
  expect(ownKeys).not.toHaveBeenCalled();
  expect(InputPlan.variable(scopedVariables(operation, fields[0], variables), 'n')).toBe(1);
});

it('collects each merged field detail with its own variables and spread visits', async () => {
  const item = vi.fn((_source: unknown, _args: Arguments) => ({}));
  const echo = vi.fn((_source: unknown, args: Arguments) => args.n);
  const document = parse(`
    { ...Left(n: 1) ...Right(n: 2) }
    fragment Left($n: Int!) on Query {
      item(n: $n) { ...Shared(n: $n, yes: true) }
    }
    fragment Right($n: Int!) on Query {
      item(n: $n) { ...Shared(n: $n, yes: false) }
    }
    fragment Shared($n: Int!, $yes: Boolean!) on Item {
      first: echo(n: $n) @include(if: $yes)
      second: echo(n: $n) @skip(if: $yes)
    }
  `);
  expect(
    await execute({ schema, document, resolvers: { 'Query.item': item, 'Item.echo': echo } }),
  ).toEqual({ data: { item: { first: 1, second: 2 } } });
  expect(item).toHaveBeenCalledTimes(1);
  expect(item.mock.calls[0][1]).toEqual({ n: 1 });
});

it('forwards omitted and null values through nested inputs in the callee scope', async () => {
  const document = parse(`
    query($x: Int = 7, $y: Int = 8) {
      item { ...Outer ...Explicit(x: null) }
    }
    fragment Outer($x: Int, $y: Int = 2) on Item {
      absent: echo(n: $x)
      local: echo(n: $y)
      shadowed: token(value: { x: $x })
      ...Inner(n: $x)
    }
    fragment Inner($n: Int! = 3) on Item {
      fallback: echo(n: $n)
      operation: echo(n: $y)
      token(value: { x: $x, y: $y, n: $n })
    }
    fragment Explicit($x: Int) on Item { explicit: echo(n: $x) }
  `);
  const scalar = vi.fn((_literal: unknown, variables: Arguments) => JSON.stringify(variables));
  const root = {
    item: { echo: (args: { n: number }) => args.n, token: (args: { value: string }) => args.value },
  };
  expect(
    await execute({
      schema,
      document,
      root,
      validate: true,
      scalars: new Map([['Token', { coerceLiteral: scalar }]]),
    }),
  ).toEqual({
    data: {
      item: {
        absent: 9,
        local: 2,
        shadowed: JSON.stringify({ y: 2 }),
        fallback: 3,
        operation: 8,
        explicit: null,
        token: JSON.stringify({ x: 7, y: 8, n: 3 }),
      },
    },
  });
});

it('coerces a spread only after inclusion, visit and type checks', async () => {
  const document = parse(`
    query($v: Int = 1) {
      item {
        ...F(n: $v) @skip(if: true)
        ...F(n: 2)
        ...F(n: $v)
        ...Never(n: $v)
      }
    }
    fragment F($n: Int!) on Item { echo(n: $n) }
    fragment Never($n: Int!) on Query { item(n: $n) { echo } }
  `);
  expect(
    await execute({
      schema,
      document,
      variables: { v: null },
      root: { item: { echo: (args: { n: number }) => args.n } },
    }),
  ).toEqual({ data: { item: { echo: 2 } } });
});

const failure = { message: 'Expected a non-null input value.', extensions: { inputPath: ['n'] } };

it.each(['query', 'mutation'] as const)(
  'fails %s root collection before resolving any root fields',
  async kind => {
    const document = parse(`
    ${kind}($n: Int = 1) { other ...Root(n: $n) }
    fragment Root($n: Int!) on ${kind === 'query' ? 'Query' : 'Mutation'} { item { echo(n: $n) } }
  `);
    const resolve = vi.fn();
    expect(
      await execute({
        schema,
        document,
        variables: { n: null },
        fallbackResolver: resolve,
        validate: true,
      }),
    ).toEqual({ data: null, errors: [failure] });
    expect(resolve).not.toHaveBeenCalled();
  },
);

it('fails subscription root collection as a request error before opening the source', async () => {
  const document = parse(`
    subscription($n: Int = 1) { ...Root(n: $n) }
    fragment Root($n: Int!) on Subscription { item(n: $n) { echo } }
  `);
  const source = vi.fn();
  expect(
    await subscribe({
      schema,
      document,
      variables: { n: null },
      fallbackSubscribeResolver: source,
      validate: true,
    }),
  ).toEqual({ errors: [failure] });
  expect(source).not.toHaveBeenCalled();
});

it('reuses the collected subscription root to execute its events', async () => {
  const document = parse(`
    subscription($x: Int = 1) { ...Root(v: { x: $x }) }
    fragment Root($v: Token) on Subscription { item { token(value: $v) } }
  `);
  const coerceLiteral = vi.fn(() => 'bound');
  const result = await subscribe({
    schema,
    document,
    scalars: new Map([['Token', { coerceLiteral }]]),
    async *fallbackSubscribeResolver() {
      yield { item: {} };
      yield { item: {} };
    },
    resolvers: { 'Item.token': (_parent, args) => args.value },
  });
  if (!('next' in result)) throw Error(JSON.stringify(result));
  for (let i = 0; i < 2; i++) {
    expect(await result.next()).toEqual({
      done: false,
      value: { data: { item: { token: 'bound' } } },
    });
  }
  expect((await result.next()).done).toBe(true);
  expect(coerceLiteral).toHaveBeenCalledTimes(1);
});

it('reports nested collection failures at parent paths and propagates through non-null list items', async () => {
  const document = parse(`
    query($n: Int = 1) { a: item { echo ...F(n: $n) } b: items { ...F(n: $n) } c: required { ...F(n: $n) } other }
    fragment F($n: Int!) on Item { inside: echo(n: $n) }
  `);
  const echo = vi.fn();
  const result = await execute({
    schema,
    document,
    variables: { n: null },
    validate: true,
    root: { item: {}, items: [{}, {}], required: [{}, {}], other: 'ok' },
    resolvers: { 'Item.echo': echo },
  });
  expect(result).toEqual({
    data: { a: null, b: [null, null], c: null, other: 'ok' },
    errors: [
      { ...failure, path: ['a'], extensions: { ...failure.extensions, coordinate: 'Query.item' } },
      {
        ...failure,
        path: ['b', 0],
        extensions: { ...failure.extensions, coordinate: 'Query.items' },
      },
      {
        ...failure,
        path: ['b', 1],
        extensions: { ...failure.extensions, coordinate: 'Query.items' },
      },
      {
        ...failure,
        path: ['c', 0],
        extensions: { ...failure.extensions, coordinate: 'Query.required' },
      },
    ],
  });
  expect(echo).not.toHaveBeenCalled();
});

it('preserves fragment bindings in deferred selections', async () => {
  const document = parse(`
    { item { ...Outer(n: 4) } }
    fragment Outer($n: Int) on Item { ... @defer { ...Inner(n: $n) } }
    fragment Inner($n: Int! = 1) on Item { echo(n: $n) }
  `);
  const result = await executeIncrementally({
    schema,
    document,
    root: { item: { echo: (args: Arguments) => args.n } },
  });
  if (!('next' in result)) throw Error(JSON.stringify(result));
  expect((await result.next()).value).toMatchObject({
    data: { item: {} },
    pending: [{ path: ['item'] }],
    hasNext: true,
  });
  expect((await result.next()).value).toEqual({
    incremental: [{ id: '0', data: { echo: 4 } }],
    completed: [{ id: '0' }],
    hasNext: false,
  });
});

it('binds a spread argument and a fragment default to their own validated scalar slots', async () => {
  const document = parse(`
    { item { ...Left(t: "a") ...Right } }
    fragment Left($t: Token) on Item { a: token(value: $t) }
    fragment Right($t: Token = "b") on Item { b: token(value: $t) }
  `);
  const coerceLiteral = vi.fn((node: Value) =>
    node.kind === Kind.String ? node.value : undefined,
  );
  const scalars = new Map([['Token', { coerceLiteral }]]);
  const root = { item: { token: (args: Arguments) => args.value } };
  expect(await execute({ schema, document, validate: true, root, scalars })).toEqual({
    data: { item: { a: 'a', b: 'b' } },
  });
  expect(coerceLiteral).toHaveBeenCalledTimes(2);
});
