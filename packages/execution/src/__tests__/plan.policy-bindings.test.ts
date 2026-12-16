import { resolveFeatures } from '@gqqql/ast/internal';
import { parseWithFragmentArguments as parse } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { InputPlan } from '@gqqql/values/internal';
import { expect, it, vi } from 'vitest';
import { inputDeadlineExceeded } from '../deadline';
import { createCoercion } from '../engine';
import { execute, subscribe } from '../execute';
import { prepareFieldPolicies } from '../field-policies';
import { operationCost, validatedDocument, type ExecutionIntegrationOptions } from '../integration';
import { bindFragmentArguments, collectFields, plan } from '../plan';
import type { Arguments } from '../resolvers';

const schema = profileSchemaFromSDL(
  parseSchema(`
    scalar Token
    input Box { n: Int }
    type Query { node: Node }
    type Mutation { node: Node }
    type Subscription { node: Node }
    type Node {
      a: Node
      b: Node
      echo(n: Int): Int
      pair(n: Int, m: Int): [Int]
      boxed(box: Box, xs: [Int]): String
      token(value: Token): String
      list(n: Int): [Node]
      bulk(ids: [ID]): Int
    }
  `),
  resolveFeatures({ fragmentArguments: true }),
  {
    'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 5, maxSize: 10 } },
    'Node.bulk': { bulkIds: { argument: 'ids', maxIds: 2 } },
  },
);

function prepare(
  source: string,
  {
    variables = {},
    inputs = new InputPlan(),
    ceiling = Infinity,
    deadline,
    validated = true,
  }: {
    variables?: Arguments;
    inputs?: InputPlan;
    ceiling?: number;
    deadline?: number;
    validated?: boolean;
  } = {},
) {
  const document = parse(source);
  const operation = bindFragmentArguments(plan(schema, document), variables, inputs);
  const initialScopes = operation.bindings!.scopes;
  const initialFields = operation.bindings!.fields;
  const scopes = vi.spyOn(inputs, 'fragmentScope');
  const coercion = createCoercion(inputs.scalars, field =>
    inputs
      .arguments(schema, field.node, field.definition.arguments)
      .coerce(operation.bindings!.fields.get(field) ?? variables),
  );
  const result = prepareFieldPolicies(operation, variables, coercion, ceiling, deadline, validated);
  return {
    document,
    variables,
    operation,
    coercion,
    result,
    scopes,
    initialScopes,
    initialFields,
  };
}

it.each(['query', 'mutation', 'subscription'] as const)(
  'shares equal bindings during %s preparation and releases preparation caches afterward',
  kind => {
    const { operation, coercion, result, scopes, initialScopes, initialFields } = prepare(`
      ${kind} { node { ...A(n: 1) } }
      fragment A($n: Int) on Node { a { ...B(n: $n) } b { ...B(n: $n) } }
      fragment B($n: Int) on Node { a { ...C(n: $n) } b { ...C(n: $n) } }
      fragment C($n: Int) on Node { echo(n: $n) }
    `);
    expect(result).toBe(coercion);
    expect(scopes).toHaveBeenCalledTimes(3);
    expect(operation.bindings!.prepared).toBeUndefined();
    expect(operation.bindings!.shared).toBeUndefined();
    expect(operation.bindings!.scopes).not.toBe(initialScopes);
    expect(operation.bindings!.fields).not.toBe(initialFields);
    if (kind === 'subscription') expect(coercion.rootFields).toBeUndefined();
    else {
      expect(coercion.rootFields).toHaveLength(1);
      expect(operation.bindings!.fields.has(coercion.rootFields![0])).toBe(true);
      expect(operation.bindings!.scopes.has(coercion.rootFields![0].children!)).toBe(true);
    }
  },
);

it('releases preparation caches for distinct tuples and re-binds lazily on later collection', async () => {
  const source = `
    { node { ...A(a: 0, b: 0) } }
    fragment A($a: Int, $b: Int) on Node {
      a { ...B(a: 1, b: $b) }
      b { ...B(a: 2, b: $b) }
    }
    fragment B($a: Int, $b: Int) on Node {
      a { ...C(a: $a, b: 10) }
      b { ...C(a: $a, b: 20) }
    }
    fragment C($a: Int, $b: Int) on Node {
      pair(n: $a, m: $b)
    }
  `;
  const { operation, variables, coercion, result, scopes } = prepare(source);
  expect(result).toBe(coercion);
  expect(scopes).toHaveBeenCalledTimes(7);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const rootFields = coercion.rootFields!;
  const childFields = collectFields(
    operation,
    rootFields[0].children!,
    rootFields[0].namedReturnType as typeof operation.rootType,
    variables,
  );
  expect(childFields.map(field => field.name)).toEqual(['a', 'b']);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const node: Record<string, unknown> = {
    pair: (args: { n: number; m: number }) => [args.n, args.m],
  };
  node.a = node;
  node.b = node;
  const response = await execute({
    schema,
    document: parse(source),
    root: { node },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(response).toEqual({
    data: {
      node: {
        a: { a: { pair: [1, 10] }, b: { pair: [1, 20] } },
        b: { a: { pair: [2, 10] }, b: { pair: [2, 20] } },
      },
    },
  });
});

it('shares repeated tuples across intervening values and distinguishes null from omission', () => {
  const { operation, coercion, result, scopes } = prepare(`
    {
      a: node { ...B(n: 1) }
      b: node { ...B(n: 2, m: null) }
      c: node { ...B(n: 2) }
      d: node { ...B(n: 1) }
      e: node { ...B(n: 2, m: null) }
    }
    fragment B($n: Int, $m: Int) on Node { echo(n: $n) other: echo(n: $m) }
  `);
  expect(result).toBe(coercion);
  expect(scopes).toHaveBeenCalledTimes(3);
  expect(scopes.mock.calls.map(([, , locals]) => [locals.n, locals.m])).toEqual([
    [2, null],
    [1, undefined],
    [2, undefined],
  ]);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();
});

it('distinguishes signed zero during preparation and execution', async () => {
  const source = `
    {
      a: node { ...B(n: -0) }
      b: node { ...B(n: 0) }
      c: node { ...B(n: 1) }
    }
    fragment B($n: Int) on Node { echo(n: $n) }
  `;
  const { operation, scopes } = prepare(source);
  expect(scopes).toHaveBeenCalledTimes(3);
  expect(scopes.mock.calls.map(([, , locals]) => locals.n)).toEqual([1, 0, -0]);
  expect(Object.is(scopes.mock.calls[1][2].n, 0)).toBe(true);
  expect(Object.is(scopes.mock.calls[2][2].n, -0)).toBe(true);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const seen: unknown[] = [];
  const response = await execute({
    schema,
    document: parse(source),
    root: { node: {} },
    resolvers: {
      'Node.echo': (_parent, args) => {
        seen.push(args.n);
        return args.n;
      },
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect('data' in response && !response.errors).toBe(true);
  expect(seen).toEqual([-0, 0, 1]);
  expect(Object.is(seen[0], -0)).toBe(true);
  expect(Object.is(seen[1], 0)).toBe(true);
});

it('releases caches for separately allocated objects and lists and executes them accurately', async () => {
  const source = `
    query($x: Int = 1) {
      a: node { ...B(box: { n: $x }, xs: [$x, 2]) }
      b: node { ...B(box: { n: $x }, xs: [$x, 2]) }
    }
    fragment B($box: Box, $xs: [Int]) on Node { boxed(box: $box, xs: $xs) }
  `;
  const { operation, scopes } = prepare(source, { variables: { x: 1 } });
  expect(scopes).toHaveBeenCalledTimes(2);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const response = await execute({
    schema,
    document: parse(source),
    variables: { x: 7 },
    root: { node: {} },
    resolvers: {
      'Node.boxed': (_parent, args) => JSON.stringify(args),
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(response).toEqual({
    data: {
      a: { boxed: JSON.stringify({ box: { n: 7 }, xs: [7, 2] }) },
      b: { boxed: JSON.stringify({ box: { n: 7 }, xs: [7, 2] }) },
    },
  });
});

it('shares equal scopes during preparation even with custom scalar hooks and releases them afterward', async () => {
  const source = `
    query($op: Int = 9) {
      node { ...A(n: 1) }
    }
    fragment A($n: Int) on Node { a { ...B(n: $n) } b { ...B(n: $n) } }
    fragment B($n: Int) on Node { a { ...C(n: $n) } b { ...C(n: $n) } }
    fragment C($n: Int) on Node { token(value: { n: $n, op: $op }) }
  `;
  const coerceLiteral = vi.fn((_literal: unknown, variables: Arguments) =>
    JSON.stringify(variables),
  );
  const scalars = new Map([['Token', { coerceLiteral }]]);
  const { operation, result, coercion, scopes } = prepare(source, {
    variables: { op: 9 },
    inputs: new InputPlan(scalars),
  });
  expect(result).toBe(coercion);
  expect(scopes).toHaveBeenCalledTimes(3);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const node: Record<string, unknown> = {
    token: (args: { value: string }) => args.value,
  };
  node.a = node;
  node.b = node;
  const response = await execute({
    schema,
    document: parse(source),
    root: { node },
    scalars,
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  const expected = JSON.stringify({ op: 9, n: 1 });
  expect(response).toEqual({
    data: {
      node: {
        a: { a: { token: expected }, b: { token: expected } },
        b: { a: { token: expected }, b: { token: expected } },
      },
    },
  });
});

it('enforces deep pagination and bulk policies after preparation caches are released', async () => {
  const source = `
    subscription {
      node { ...A(n: 25) }
    }
    fragment A($n: Int) on Node {
      a { ...B(n: $n) }
      b { ...B(n: 3) }
    }
    fragment B($n: Int) on Node {
      list(n: $n) { echo(n: $n) }
    }
  `;
  const seen: number[] = [];
  const sub = await subscribe({
    schema,
    document: parse(source),
    fallbackSubscribeResolver: async function* () {
      yield { node: { a: {}, b: {} } };
      yield { node: { a: {}, b: {} } };
    },
    resolvers: {
      'Node.list': (_parent, args) => {
        seen.push(args.n as number);
        return [{}];
      },
      'Node.echo': (_parent, args) => args.n,
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in sub)) throw new Error(JSON.stringify(sub));
  for (let i = 0; i < 2; i++) {
    expect(await sub.next()).toEqual({
      done: false,
      value: {
        data: {
          node: {
            a: { list: [{ echo: 25 }] },
            b: { list: [{ echo: 3 }] },
          },
        },
      },
    });
  }
  expect((await sub.next()).done).toBe(true);
  expect(seen).toEqual([10, 3, 10, 3]);
});

it('releases preparation caches on policy, cost, fragment argument, and deadline exits', () => {
  const invalidPage = prepare(`
    { node { ...F(n: -1) } }
    fragment F($n: Int) on Node { list(n: $n) { echo } }
  `);
  expect(invalidPage.result).toMatchObject({ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } });
  expect(invalidPage.operation.bindings!.prepared).toBeUndefined();
  expect(invalidPage.operation.bindings!.shared).toBeUndefined();

  const overCost = prepare(
    `
      { node { ...F(n: 5) } }
      fragment F($n: Int) on Node { list(n: $n) { echo } }
    `,
    { ceiling: 2 },
  );
  expect(overCost.result).toMatchObject({ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } });
  expect(overCost.operation.bindings!.prepared).toBeUndefined();
  expect(overCost.operation.bindings!.shared).toBeUndefined();

  const badArg = prepare(
    `
      query($n: Int) { node { ...F(n: $n) } }
      fragment F($n: Int!) on Node { echo(n: $n) }
    `,
    { variables: { n: null } },
  );
  expect(badArg.result).toMatchObject({ message: 'Expected a non-null input value.' });
  expect(badArg.operation.bindings!.prepared).toBeUndefined();
  expect(badArg.operation.bindings!.shared).toBeUndefined();

  const document = parse(`
    { node { ...F(n: 1) } }
    fragment F($n: Int) on Node { echo(n: $n) }
  `);
  const operation = bindFragmentArguments(plan(schema, document), {}, new InputPlan());
  const coercion = createCoercion(undefined, () => ({ ok: true, value: {} }));
  expect(() => prepareFieldPolicies(operation, {}, coercion, Infinity, -1, true)).toThrow(
    inputDeadlineExceeded,
  );
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();
});

it('preserves prepared root policy arguments while replacing grown WeakMaps', () => {
  const rootPolicySchema = profileSchemaFromSDL(
    parseSchema(`
      type Query { list(n: Int): [Node] }
      type Node { echo(n: Int): Int }
    `),
    resolveFeatures({ fragmentArguments: true }),
    { 'Query.list': { pagination: { sizeArgument: 'n', defaultSize: 5, maxSize: 10 } } },
  );
  const document = parse(`
    { ...Root(n: 25) }
    fragment Root($n: Int) on Query { list(n: $n) { echo(n: $n) } }
  `);
  const inputs = new InputPlan();
  const variables = {};
  const operation = bindFragmentArguments(plan(rootPolicySchema, document), variables, inputs);
  const argSpy = vi.fn(field =>
    inputs
      .arguments(rootPolicySchema, field.node, field.definition.arguments)
      .coerce(operation.bindings!.fields.get(field) ?? variables),
  );
  const coercion = createCoercion(undefined, argSpy);
  const wrapped = prepareFieldPolicies(operation, variables, coercion, Infinity, undefined, true);
  expect('arguments' in wrapped).toBe(true);
  if (!('arguments' in wrapped)) return;
  expect(argSpy).toHaveBeenCalledTimes(1);
  expect(wrapped.arguments(coercion.rootFields![0])).toEqual({ ok: true, value: { n: 10 } });
  expect(argSpy).toHaveBeenCalledTimes(1);
});
