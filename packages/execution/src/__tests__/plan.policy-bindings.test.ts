import { resolveFeatures } from '@gqqql/ast/internal';
import { parseWithFragmentArguments as parse } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { InputPlan } from '@gqqql/values/internal';
import { expect, it, vi } from 'vitest';
import { inputDeadlineExceeded } from '../deadline';
import { createCoercion } from '../engine';
import { execute, executeIncrementally, subscribe } from '../execute';
import { prepareFieldPolicies } from '../field-policies';
import { IncrementalDelivery } from '../incremental';
import { operationCost, validatedDocument, type ExecutionIntegrationOptions } from '../integration';
import { bindFragmentArguments, collectFields, plan, type FieldPlan } from '../plan';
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
  const seenFields: FieldPlan[] = [];
  const coercion = createCoercion(inputs.scalars, field => {
    seenFields.push(field);
    return inputs
      .arguments(schema, field.node, field.definition.arguments)
      .coerce(operation.bindings!.fields.get(field) ?? variables);
  });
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
    seenFields,
  };
}

it.each(['query', 'mutation', 'subscription'] as const)(
  'shares equal policy-relevant bindings during %s preparation and releases preparation caches afterward',
  kind => {
    const { operation, coercion, result, scopes, initialScopes, initialFields } = prepare(`
      ${kind} { node { ...A(n: 1) } }
      fragment A($n: Int) on Node { a { ...B(n: $n) } b { ...B(n: $n) } }
      fragment B($n: Int) on Node { a { ...C(n: $n) } b { ...C(n: $n) } }
      fragment C($n: Int) on Node { list(n: $n) { echo(n: $n) } }
    `);
    expect(result).toHaveProperty('arguments');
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

it('skips binding policy-irrelevant fragment variables during validated preparation while preserving execution', async () => {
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
  expect(scopes).toHaveBeenCalledTimes(0);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const unvalidated = prepare(source, { validated: false });
  expect(unvalidated.result).toBe(unvalidated.coercion);
  expect(unvalidated.scopes).toHaveBeenCalledTimes(7);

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

it('projects policy-walk bindings to only policy-relevant variables in mixed fragments', () => {
  const { operation, result, scopes } = prepare(`
    { node { ...A(n: 1, extra: 0) } }
    fragment A($n: Int, $extra: Int) on Node {
      a { ...B(n: $n, extra: 1) }
      b { ...B(n: $n, extra: 2) }
    }
    fragment B($n: Int, $extra: Int) on Node {
      a { ...C(n: $n, extra: 10) }
      b { ...C(n: $n, extra: 20) }
    }
    fragment C($n: Int, $extra: Int) on Node {
      list(n: $n) { echo(n: $extra) }
    }
  `);
  expect(result).toHaveProperty('arguments');
  expect(scopes).toHaveBeenCalledTimes(3);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();
});

it('shares repeated policy-relevant tuples across intervening values and distinguishes null from omission', () => {
  const { operation, result, scopes } = prepare(`
    {
      a: node { ...B(n: 1) }
      b: node { ...B(n: 2, m: null) }
      c: node { ...B(n: 2) }
      d: node { ...B(n: 1) }
      e: node { ...B(n: 2, m: null) }
    }
    fragment B($n: Int, $m: Int) on Node { list(n: $n) { echo } other: list(n: $m) { echo } }
  `);
  expect(result).toHaveProperty('arguments');
  expect(scopes).toHaveBeenCalledTimes(3);
  expect(scopes.mock.calls.map(([, , locals]) => [locals.n, locals.m])).toEqual([
    [2, null],
    [1, undefined],
    [2, undefined],
  ]);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();
});

it('distinguishes signed zero during policy preparation and execution', async () => {
  const source = `
    {
      a: node { ...B(n: -0) }
      b: node { ...B(n: 0) }
      c: node { ...B(n: 1) }
    }
    fragment B($n: Int) on Node { list(n: $n) { echo(n: $n) } echo(n: $n) }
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
      'Node.list': () => [],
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
  const { operation, scopes } = prepare(source, { variables: { x: 1 }, validated: false });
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
    fragment C($n: Int) on Node { list(n: $n) { token(value: { n: $n, op: $op }) } token(value: { n: $n, op: $op }) }
  `;
  const coerceLiteral = vi.fn((_literal: unknown, variables: Arguments) =>
    JSON.stringify(variables),
  );
  const scalars = new Map([['Token', { coerceLiteral }]]);
  const { operation, result, scopes } = prepare(source, {
    variables: { op: 9 },
    inputs: new InputPlan(scalars),
  });
  expect(result).toHaveProperty('arguments');
  expect(scopes).toHaveBeenCalledTimes(3);
  expect(operation.bindings!.prepared).toBeUndefined();
  expect(operation.bindings!.shared).toBeUndefined();

  const node: Record<string, unknown> = {
    list: () => [],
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
        a: { a: { list: [], token: expected }, b: { list: [], token: expected } },
        b: { a: { list: [], token: expected }, b: { list: [], token: expected } },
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

it('excludes nested scopes and fields from replacement WeakMaps while preserving merged root bindings', async () => {
  const source = `
    { ...Left(n: 1) ...Right(n: 2) }
    fragment Left($n: Int) on Query {
      node { a { list(n: $n) { echo(n: $n) } } }
    }
    fragment Right($n: Int) on Query {
      node { b { list(n: $n) { echo(n: $n) } } }
    }
  `;
  const { operation, coercion, initialFields, seenFields } = prepare(source);
  expect(seenFields).toHaveLength(2);
  for (const nested of seenFields) {
    expect(initialFields.has(nested)).toBe(true);
    expect(nested.children).toBeUndefined();
    expect(operation.bindings!.fields.has(nested)).toBe(false);
  }
  expect(coercion.rootFields).toHaveLength(1);
  expect(operation.bindings!.scopes.has(coercion.rootFields![0].children!)).toBe(true);

  const node = {
    a: { list: (args: { n: number }) => [{ echo: () => args.n }] },
    b: { list: (args: { n: number }) => [{ echo: () => args.n }] },
  };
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
        a: { list: [{ echo: 1 }] },
        b: { list: [{ echo: 2 }] },
      },
    },
  });
});

it('preserves fragment bindings and field policies across @defer and @stream after preparation caches are released', async () => {
  const incrementalSchema = profileSchemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      type Node {
        echo(n: Int): Int
        list(n: Int): [Node]
      }
    `),
    resolveFeatures({ fragmentArguments: true, incrementalDelivery: true }),
    { 'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 4 } } },
  );
  const document = parse(`
    { node { ...Outer(n: 9) } }
    fragment Outer($n: Int) on Node {
      ... @defer(label: "d") {
        list(n: $n) @stream(initialCount: 1, label: "s") {
          ...Inner(n: $n)
        }
      }
    }
    fragment Inner($n: Int) on Node { echo(n: $n) }
  `);
  const seenSizes: number[] = [];
  const stream = await executeIncrementally({
    schema: incrementalSchema,
    document,
    root: {
      node: {
        list: (args: { n: number }) => {
          seenSizes.push(args.n);
          return [
            { echo: (inner: { n: number }) => inner.n },
            { echo: (inner: { n: number }) => inner.n + 1 },
          ];
        },
      },
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in stream)) throw new Error(JSON.stringify(stream));
  const payloads: unknown[] = [];
  for await (const payload of stream) payloads.push(payload);
  expect(seenSizes).toEqual([4]);
  expect(payloads[0]).toMatchObject({
    data: { node: {} },
    pending: [{ label: 'd', path: ['node'] }],
    hasNext: true,
  });
  expect(payloads[1]).toMatchObject({
    incremental: [{ data: { list: [{ echo: 9 }] } }],
    pending: [{ label: 's', path: ['node', 'list'] }],
    hasNext: true,
  });
  expect(payloads[2]).toMatchObject({
    incremental: [{ items: [{ echo: 10 }] }],
    completed: [{ id: '1' }],
    hasNext: false,
  });
  expect(payloads).toHaveLength(3);
});

it('reuses only the subscription root across events and keeps deeper bound collections event-local', async () => {
  const document = parse(`
    subscription($x: Int = 1) { ...Root(r: { x: $x }) }
    fragment Root($r: Token) on Subscription {
      node {
        ...Child(c: { x: $x })
        token(value: $r)
      }
    }
    fragment Child($c: Token) on Node {
      a { token(value: $c) }
    }
  `);
  let rootCalls = 0;
  let childCalls = 0;
  const coerceLiteral = vi.fn((_node: unknown, variables: Arguments) =>
    Object.hasOwn(variables, 'r') ? `child:${++childCalls}` : `root:${++rootCalls}`,
  );
  const sub = await subscribe({
    schema,
    document,
    scalars: new Map([['Token', { coerceLiteral }]]),
    fallbackSubscribeResolver: async function* () {
      yield { node: { a: {} } };
      yield { node: { a: {} } };
    },
    resolvers: { 'Node.token': (_parent, args) => args.value },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in sub)) throw new Error(JSON.stringify(sub));
  const first = await sub.next();
  const second = await sub.next();
  expect((await sub.next()).done).toBe(true);
  expect(first.value).toEqual({
    data: { node: { a: { token: 'child:2' }, token: 'root:2' } },
  });
  expect(second.value).toEqual({
    data: { node: { a: { token: 'child:3' }, token: 'root:2' } },
  });
  expect(rootCalls).toBe(2);
  expect(childCalls).toBe(3);
});

it.each(['first-settles-first', 'second-settles-first'] as const)(
  'keeps bindings live across overlapping subscription events (%s) and resets only when idle',
  async order => {
    const document = parse(`
      subscription($x: Int = 1) { ...Root(r: { x: $x }) }
      fragment Root($r: Token) on Subscription {
        node { ...Mid(m: 42) token(value: $r) }
      }
      fragment Mid($m: Int!) on Node {
        a { echo(n: $m) b { ...Leaf(l: $m) } }
      }
      fragment Leaf($l: Int!) on Node { echo(n: $l) }
    `);
    let rootCalls = 0;
    const coerceLiteral = vi.fn(() => `root:${++rootCalls}`);
    const gates = new Map<number, (value: unknown) => void>();
    let started = 0;
    let notifyBothStarted!: () => void;
    const bothStarted = new Promise<void>(resolve => {
      notifyBothStarted = resolve;
    });
    let notifyEvent2Leaf!: () => void;
    const event2LeafDone = new Promise<void>(resolve => {
      notifyEvent2Leaf = resolve;
    });
    const sub = await subscribe({
      schema,
      document,
      scalars: new Map([['Token', { coerceLiteral }]]),
      fallbackSubscribeResolver: async function* () {
        yield { node: { id: 1 } };
        yield { node: { id: 2 } };
        yield { node: { id: 3 } };
      },
      resolvers: {
        'Node.token': (_parent, args) => args.value,
        'Node.a': parent => {
          const id = (parent as { id: number }).id;
          if (id <= 2 && ++started === 2) notifyBothStarted();
          return new Promise(resolve => {
            gates.set(id, resolve);
          });
        },
        'Node.echo': (parent, args) => {
          if ((parent as { tag?: string }).tag === 'e2-leaf') notifyEvent2Leaf();
          return args.n;
        },
      },
      [operationCost]: Infinity,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions);
    if (!('next' in sub)) throw new Error(JSON.stringify(sub));

    const resetScopes: WeakMap<WeakKey, unknown>[] = [];
    const resetFields: WeakMap<WeakKey, unknown>[] = [];
    const eventFieldMaps = new Set<WeakMap<WeakKey, unknown>>();
    let captureThird = false;
    const thirdFieldMaps = new Set<WeakMap<WeakKey, unknown>>();
    const origSet = WeakMap.prototype.set;
    const setSpy = vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (
      this: WeakMap<WeakKey, unknown>,
      key,
      value,
    ) {
      if (typeof key === 'object' && key !== null && 'coordinate' in key) {
        const coord = (key as { coordinate?: string }).coordinate;
        if (coord === 'Subscription.node') {
          if ('sets' in key) resetScopes.push(this);
          else resetFields.push(this);
        } else if (coord === 'Node.a') {
          if (captureThird) thirdFieldMaps.add(this);
          else eventFieldMaps.add(this);
        }
      }
      return origSet.call(this, key, value);
    });

    try {
      const p1 = sub.next();
      const p2 = sub.next();
      await bothStarted;

      const expected = {
        done: false,
        value: { data: { node: { a: { echo: 42, b: { echo: 42 } }, token: 'root:2' } } },
      };
      if (order === 'first-settles-first') {
        gates.get(1)!({ b: {} });
        expect(await p1).toEqual(expected);
        expect(resetScopes).toHaveLength(0);
        expect(resetFields).toHaveLength(0);
        gates.get(2)!({ b: {} });
        expect(await p2).toEqual(expected);
      } else {
        gates.get(2)!({ b: { tag: 'e2-leaf' } });
        await event2LeafDone;
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(resetScopes).toHaveLength(0);
        expect(resetFields).toHaveLength(0);
        gates.get(1)!({ b: {} });
        const [r1, r2] = await Promise.all([p1, p2]);
        expect(r1).toEqual(expected);
        expect(r2).toEqual(expected);
      }
      expect(resetScopes).toHaveLength(1);
      expect(resetFields).toHaveLength(1);

      captureThird = true;
      const p3 = sub.next();
      await new Promise<void>(resolve => {
        const poll = () => (gates.has(3) ? resolve() : queueMicrotask(poll));
        poll();
      });
      gates.get(3)!({ b: {} });
      expect(await p3).toEqual(expected);
      expect((await sub.next()).done).toBe(true);
      expect(resetScopes).toHaveLength(2);
      expect(resetFields).toHaveLength(2);
      for (const map of thirdFieldMaps) expect(eventFieldMaps.has(map)).toBe(false);
      expect(thirdFieldMaps.has(resetFields[0])).toBe(true);
      expect(rootCalls).toBe(2);
    } finally {
      setSpy.mockRestore();
    }
  },
);

it('does not write deep FragmentScopes into applied during execution or subscription events', async () => {
  const source = `
    subscription {
      node { ...Outer(n: 25, ids: ["a", "b"]) }
    }
    fragment Outer($n: Int, $ids: [ID]) on Node {
      a { list(n: $n) { echo(n: $n) } bulk(ids: $ids) }
    }
  `;
  const document = parse(source);
  const inputs = new InputPlan();
  const variables = {};
  const operation = bindFragmentArguments(plan(schema, document), variables, inputs);
  const argSpy = vi.fn(field =>
    inputs
      .arguments(schema, field.node, field.definition.arguments)
      .coerce(operation.bindings!.fields.get(field) ?? variables),
  );
  const coercion = createCoercion(undefined, argSpy);
  const wrapped = prepareFieldPolicies(operation, variables, coercion, Infinity, undefined, true);
  expect('arguments' in wrapped).toBe(true);
  if (!('arguments' in wrapped)) return;

  const rootFields = collectFields(operation, operation.root, operation.rootType, variables, true);
  const nodeFields = collectFields(
    operation,
    rootFields[0].children!,
    rootFields[0].namedReturnType as typeof operation.rootType,
    variables,
  );
  const aFields = collectFields(
    operation,
    nodeFields[0].children!,
    nodeFields[0].namedReturnType as typeof operation.rootType,
    variables,
  );
  const listField = aFields.find(field => field.name === 'list')!;
  argSpy.mockClear();

  const origSet = WeakMap.prototype.set;
  let directWrites = 0;
  const directSpy = vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (
    this: WeakMap<WeakKey, unknown>,
    key,
    value,
  ) {
    directWrites++;
    return origSet.call(this, key, value);
  });
  let firstApplied: ReturnType<typeof wrapped.arguments>;
  let secondApplied: ReturnType<typeof wrapped.arguments>;
  try {
    firstApplied = wrapped.arguments(listField);
    secondApplied = wrapped.arguments(listField);
  } finally {
    directSpy.mockRestore();
  }
  expect(firstApplied).toEqual({ ok: true, value: { n: 10 } });
  expect(secondApplied).toEqual({ ok: true, value: { n: 10 } });
  expect(directWrites).toBe(0);
  expect(argSpy).toHaveBeenCalledTimes(2);

  const seenSizes: number[] = [];
  const sub = await subscribe({
    schema,
    document: parse(source),
    fallbackSubscribeResolver: async function* () {
      yield { node: { a: {} } };
      yield { node: { a: {} } };
    },
    resolvers: {
      'Node.list': (_parent, args) => {
        seenSizes.push(args.n as number);
        return [{}];
      },
      'Node.bulk': (_parent, args) => (args.ids as string[]).length,
      'Node.echo': (_parent, args) => args.n,
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in sub)) throw new Error(JSON.stringify(sub));

  const scopeKeys: unknown[] = [];
  const appliedWrites: unknown[] = [];
  const eventSpy = vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (
    this: WeakMap<WeakKey, unknown>,
    key,
    value,
  ) {
    if (typeof key === 'object' && key !== null && 'declared' in key && 'locals' in key) {
      scopeKeys.push(key);
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'result' in value &&
      typeof (value as { result: unknown }).result === 'object' &&
      (value as { result: unknown }).result !== null &&
      'ok' in (value as { result: object }).result
    ) {
      appliedWrites.push(value);
    }
    return origSet.call(this, key, value);
  });
  try {
    for (let i = 0; i < 2; i++) {
      expect(await sub.next()).toEqual({
        done: false,
        value: { data: { node: { a: { list: [{ echo: 25 }], bulk: 2 } } } },
      });
    }
    expect((await sub.next()).done).toBe(true);
  } finally {
    eventSpy.mockRestore();
  }
  expect(seenSizes).toEqual([10, 10]);
  expect(scopeKeys).toEqual([]);
  expect(appliedWrites).toEqual([]);
});

it('handles incrementalDelivery subscriptions with @defer, @stream and deep fieldPolicies without applied writes', async () => {
  const incrementalSubSchema = profileSchemaFromSDL(
    parseSchema(`
      type Subscription { node: Node }
      type Node {
        echo(n: Int): Int
        list(n: Int): [Node]
        bulk(ids: [ID]): Int
      }
    `),
    resolveFeatures({ fragmentArguments: true, incrementalDelivery: true }),
    {
      'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 4 } },
      'Node.bulk': { bulkIds: { argument: 'ids', maxIds: 2 } },
    },
  );
  const document = parse(`
    subscription { node { ...Outer(n: 9, count: 1, ids: ["a", "b"]) } }
    fragment Outer($n: Int, $count: Int, $ids: [ID]) on Node {
      ... @defer(label: "d") {
        list(n: $n) @stream(initialCount: $count, label: "s") {
          ...Inner(n: $n)
        }
        bulk(ids: $ids)
      }
    }
    fragment Inner($n: Int) on Node { echo(n: $n) }
  `);
  const runEventSpy = vi.spyOn(IncrementalDelivery.prototype, 'runSubscriptionEvent');
  const seenSizes: number[] = [];
  const sub = await subscribe({
    schema: incrementalSubSchema,
    document,
    fallbackSubscribeResolver: async function* () {
      yield { node: {} };
      yield { node: {} };
    },
    resolvers: {
      'Node.list': async function* (_parent, args) {
        seenSizes.push(args.n as number);
        yield {};
        yield {};
      },
      'Node.bulk': (_parent, args) => (args.ids as string[]).length,
      'Node.echo': (_parent, args) => args.n,
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in sub)) throw new Error(JSON.stringify(sub));

  const scopeKeys: unknown[] = [];
  const appliedWrites: unknown[] = [];
  const origSet = WeakMap.prototype.set;
  const setSpy = vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (
    this: WeakMap<WeakKey, unknown>,
    key,
    value,
  ) {
    if (typeof key === 'object' && key !== null && 'declared' in key && 'locals' in key) {
      scopeKeys.push(key);
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'result' in value &&
      typeof (value as { result: unknown }).result === 'object' &&
      (value as { result: unknown }).result !== null &&
      'ok' in (value as { result: object }).result
    ) {
      appliedWrites.push(value);
    }
    return origSet.call(this, key, value);
  });
  let runEventCalls = 0;
  try {
    for (let i = 0; i < 2; i++) {
      expect(await sub.next()).toEqual({
        done: false,
        value: { data: { node: { list: [{ echo: 9 }, { echo: 9 }], bulk: 2 } } },
      });
    }
    expect((await sub.next()).done).toBe(true);
    runEventCalls = runEventSpy.mock.calls.length;
  } finally {
    setSpy.mockRestore();
    runEventSpy.mockRestore();
  }
  expect(runEventCalls).toBe(2);
  expect(seenSizes).toEqual([4, 4]);
  expect(scopeKeys).toEqual([]);
  expect(appliedWrites).toEqual([]);
});
