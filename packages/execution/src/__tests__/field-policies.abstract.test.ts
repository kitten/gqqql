import type { Field } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { EMPTY_VALUES } from '@gqqql/values';
import { InputPlan } from '@gqqql/values/internal';
import { expect, test, vi } from 'vitest';
import { ExecutionDeadline, inputDeadlineExceeded } from '../deadline';
import { createCoercion } from '../engine';
import { execute, executeIncrementally, subscribe } from '../execute';
import { prepareFieldPolicies } from '../field-policies';
import { operationCost, validatedDocument, type ExecutionIntegrationOptions } from '../integration';
import { bindFragmentArguments, collectFields, plan } from '../plan';

// @ref LLP 0018#before-execution
function nodeSchema(count: number, fragmentArguments = false) {
  const fields = '{ child: Node leaf: Int list(n: Int): [Node] }';
  const objects = Array.from(
    { length: count },
    (_, i) => 'type T' + i + ' implements Node ' + fields,
  );
  return profileSchemaFromSDL(
    parseSchema(['type Query { node: Node }', 'interface Node ' + fields, ...objects].join('\n')),
    resolveFeatures({ fragmentArguments }),
    { 'Node.list': { pagination: { sizeArgument: 'n' } } },
  );
}

test.each([Infinity, 1000])(
  'shares field collection across equivalent objects at ceiling %s',
  ceiling => {
    function reads(count: number) {
      const document = parse('{ node { child { leaf } } }');
      const node = document.definitions[0].selectionSet.selections[0] as Field;
      const child = node.selectionSet!.selections[0] as Field;
      const leaf = child.selectionSet!.selections[0];
      let names = 0;
      Object.defineProperty(leaf, 'name', {
        get() {
          names++;
          return 'leaf';
        },
      });
      const operation = plan(nodeSchema(count), document);
      const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
      names = 0;
      for (let request = 0; request < 2; request++) {
        expect(
          prepareFieldPolicies(operation, EMPTY_VALUES, coercion, ceiling, undefined, true),
        ).toBe(coercion);
      }
      return names;
    }
    expect(reads(24)).toBe(reads(4));
  },
);

test.each([
  ['plain', '{ node { child { child { child { child { leaf } } } } } }', Infinity, false],
  ['zero page', '{ node { list(n: 0) { leaf } } }', 1000, false],
  [
    'bound',
    '{ ...F(show: true) } fragment F($show: Boolean!) on Query { node { child @include(if: $show) { child { child { child { leaf } } } } } }',
    Infinity,
    true,
  ],
] as const)(
  'walks each abstract selection once across parent types (%s)',
  (_, source, ceiling, bound) => {
    const count = 8;
    const schema = nodeSchema(count, bound);
    const operation = bound
      ? bindFragmentArguments(
          plan(schema, parseWithFragmentArguments(source)),
          EMPTY_VALUES,
          new InputPlan(),
        )
      : plan(schema, parse(source));
    const possibleTypes = new Map(operation.schema.possibleTypes);
    let reads = 0;
    possibleTypes.set(
      'Node',
      new Proxy(possibleTypes.get('Node')!, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key, receiver);
        },
      }),
    );
    const coercion = createCoercion(undefined, () => ({ ok: true, value: { n: 0 } }));
    const indexed = { ...operation.schema, possibleTypes };
    const walk = () =>
      prepareFieldPolicies(
        { ...operation, schema: indexed },
        EMPTY_VALUES,
        coercion,
        ceiling,
        undefined,
        true,
      );
    expect(walk()).toHaveProperty('arguments');
    // NOTE(@kitten): Each distinct field inspects the objects once, then each group reads its representative.
    expect(reads).toBeLessThanOrEqual(4 * count);
    reads = 0;
    expect(walk()).toHaveProperty('arguments');
    expect(reads).toBeLessThanOrEqual(count + 1);
  },
);

test.each([false, true])(
  'ignores cost differences during input-only walks on a shared schema (finite first %s)',
  finiteFirst => {
    const schema = profileSchemaFromSDL(
      parseSchema(`
        type Query { node: Node }
        type Row { id: ID }
        interface Node { rows(n: Int): [Row] }
        type A implements Node { rows(n: Int = 1): [Row] }
        type B implements Node { rows(n: Int = 2): [Row] }
        type C implements Node { rows(n: Int = 3): [Row] }
        type D implements Node { rows(n: Int = 4): [Row] }
      `),
      resolveFeatures({}),
      {
        'Node.rows': { costMultiplier: ['n'] },
        'C.rows': { costMultiplier: ['n'], costWeight: 2 },
        'D.rows': { costMultiplier: 3 },
      },
    );
    const operation = plan(schema, parse('{ node { rows { id } } }'));
    const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
    const deadline = new ExecutionDeadline(undefined, Infinity);
    const lookups = operation.schema.possibleTypes
      .get('Node')!
      .map(type => vi.spyOn(type.fieldMap, 'get'));
    const walk = (limit: number) =>
      prepareFieldPolicies(operation, EMPTY_VALUES, coercion, limit, deadline, true);
    const total = 1 + 2 + 4 + 9 + 6;
    if (finiteFirst) expect(walk(total)).toBe(coercion);
    expect(walk(Infinity)).toBe(coercion);
    expect(walk(total)).toBe(coercion);
    expect(walk(total - 1)).toMatchObject({ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } });
    for (const lookup of lookups) lookup.mockClear();
    expect(walk(Infinity)).toBe(coercion);
    expect(lookups.flatMap(lookup => lookup.mock.calls)).toEqual([['rows']]);
  },
);

test('shares schema boundaries across documents but checks each request’s arguments', () => {
  const schema = nodeSchema(3);
  function walk(n: number) {
    const operation = plan(schema, parse('query($n: Int) { node { list(n: $n) { leaf } } }'));
    const coercion = createCoercion(undefined, () => ({ ok: true, value: { n } }));
    return prepareFieldPolicies(operation, { n }, coercion, Infinity, undefined, true);
  }
  expect(walk(1)).toHaveProperty('arguments');
  expect(walk(-1)).toMatchObject({ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } });
  expect(walk(2)).toHaveProperty('arguments');
});

test('checks the deadline before indexing a new field and before charging each peer', async () => {
  const operation = plan(nodeSchema(3), parse('{ node { leaf } }'));
  const lookup = vi.spyOn(operation.schema.possibleTypes.get('Node')![0].fieldMap, 'get');
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  const deadline = new ExecutionDeadline(undefined, Infinity);
  const expired = vi.spyOn(deadline, 'expired');
  const walk = async (ceiling: number) =>
    prepareFieldPolicies(operation, EMPTY_VALUES, coercion, ceiling, deadline, true);

  expired.mockReturnValueOnce(false).mockReturnValue(true);
  await expect(walk(4)).rejects.toBe(inputDeadlineExceeded);
  expect(lookup).not.toHaveBeenCalled();

  expired.mockReturnValue(false);
  await expect(walk(4)).resolves.toBe(coercion);
  // NOTE(@kitten): With the field indexed, the root and representative precede both peers.
  let checks = 0;
  expired.mockImplementation(() => ++checks === 4);
  await expect(walk(2)).rejects.toBe(inputDeadlineExceeded);
});

test('checks differing concrete policy defaults in order before charging equivalent siblings', () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      interface Node { child: Node leaf: Int list(n: Int): [Node] }
      type T0 implements Node { child: Node leaf: Int list(n: Int = 0): [Node] }
      type T1 implements Node { child: Node leaf: Int list(n: Int = 0): [Node] }
      type T2 implements Node { child: Node leaf: Int list(n: Int = -1): [Node] }
      type T3 implements Node { child: Node leaf: Int list(n: Int = 0): [Node] }
    `),
    resolveFeatures({}),
    { 'Node.list': { pagination: { sizeArgument: 'n' } } },
  );
  const calls: string[] = [];
  const coercion = createCoercion(undefined, field => {
    calls.push(field.parentType.name);
    return { ok: true, value: { n: field.parentType.name === 'T2' ? -1 : 0 } };
  });
  const operation = plan(schema, parse('{ node { child { list { leaf } } } }'));
  expect(prepareFieldPolicies(operation, EMPTY_VALUES, coercion, 3, undefined, true)).toMatchObject(
    {
      extensions: { code: 'INPUT_LIMIT_EXCEEDED' },
    },
  );
  expect(calls).toEqual(['T3', 'T2']);
});

test('groups equivalent pagination and bulkIds implementers and deduplicates argument checks across separated groups', () => {
  const schema = profileSchemaFromSDL(
    parseSchema(
      [
        'type Query { node: Node }',
        'interface Node { leaf: Int list(n: Int): [Int] bulk(ids: [ID]): Int }',
        ...Array.from(
          { length: 16 },
          (_, i) =>
            `type T${i} implements Node { leaf: Int list(n: Int): [Int] bulk(ids: [ID]): Int }`,
        ),
      ].join('\n'),
    ),
    resolveFeatures({}),
    {
      'Node.list': { pagination: { sizeArgument: 'n', maxSize: 10 } },
      'Node.bulk': { bulkIds: { argument: 'ids', maxIds: 3 } },
    },
  );
  let calls = 0;
  const coercion = createCoercion(undefined, () => {
    calls++;
    return { ok: true, value: { n: 5, ids: ['1', '2'] } };
  });
  const operation = plan(
    schema,
    parse('{ node { ... on T5 { extra: leaf } list(n: 5) bulk(ids: ["1", "2"]) } }'),
  );
  expect(
    prepareFieldPolicies(operation, EMPTY_VALUES, coercion, Infinity, undefined, true),
  ).toHaveProperty('arguments');
  expect(calls).toBe(2);
});

test('separates distinct per-type policy overrides and argument signatures even with separate policy objects', async () => {
  const policies: Record<string, NonNullable<typeof schema.fieldPolicies>[string]> = {};
  const impls: string[] = [];
  for (let i = 0; i < 8; i++) {
    const arg = i === 4 ? 'first: Int = 50' : 'first: Int = 5';
    impls.push(`type T${i} implements Node { items(${arg}): [Int] }`);
    policies[`T${i}.items`] =
      i === 2
        ? { pagination: { sizeArgument: 'first', maxSize: 3 } }
        : { pagination: { sizeArgument: 'first', maxSize: 10 } };
  }
  const schema = profileSchemaFromSDL(
    parseSchema(
      [
        'type Query { nodes: [Node] }',
        'interface Node { items(first: Int): [Int] }',
        ...impls,
      ].join('\n'),
    ),
    resolveFeatures({}),
    policies,
  );
  const seen: Record<string, number> = {};
  const result = await execute({
    schema,
    document: parse('{ nodes { __typename items } }'),
    root: {
      nodes: [
        { __typename: 'T0' },
        { __typename: 'T2' },
        { __typename: 'T4' },
        { __typename: 'T7' },
      ],
    },
    resolvers: Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [
        `T${i}.items`,
        (_parent: unknown, args: Record<string, unknown>) => {
          seen[`T${i}`] = args.first as number;
          return [args.first];
        },
      ]),
    ),
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(result).toEqual({
    data: {
      nodes: [
        { __typename: 'T0', items: [5] },
        { __typename: 'T2', items: [3] },
        { __typename: 'T4', items: [10] },
        { __typename: 'T7', items: [5] },
      ],
    },
  });
  expect(seen).toEqual({ T0: 5, T2: 3, T4: 10, T7: 5 });
});

test('groups narrowed concrete return types while preserving exact costs, child overrides, partial slices, zero multiplicity and cycle bounds', async () => {
  const impls = Array.from(
    { length: 6 },
    (_, i) =>
      `type T${i} implements Node { self: T${i} edge: E${i} list(n: Int): [T${i}] leaf: Int }
       type E${i} implements Edge { target: T${i} leaf: Int }`,
  );
  const schema = profileSchemaFromSDL(
    parseSchema(
      [
        'type Query { node: Node }',
        'interface Node { self: Node edge: Edge list(n: Int): [Node] leaf: Int }',
        'interface Edge { target: Node leaf: Int }',
        ...impls,
      ].join('\n'),
    ),
    resolveFeatures({}),
    {
      'Node.list': { pagination: { sizeArgument: 'n' } },
      'T2.leaf': { costWeight: 10 },
      'E4.leaf': { costWeight: 7 },
    },
  );

  const selfQuery = '{ node { self { leaf } } }';
  expect(
    await execute({
      schema,
      document: parse(selfQuery),
      root: { node: null },
      [operationCost]: 22,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toEqual({ data: { node: null } });
  expect(
    await execute({
      schema,
      document: parse(selfQuery),
      root: { node: null },
      [operationCost]: 21,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toMatchObject({ errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] });

  const edgeQuery = '{ node { edge { leaf target { leaf } } } }';
  expect(
    await execute({
      schema,
      document: parse(edgeQuery),
      root: { node: null },
      [operationCost]: 40,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toEqual({ data: { node: null } });
  expect(
    await execute({
      schema,
      document: parse(edgeQuery),
      root: { node: null },
      [operationCost]: 39,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toMatchObject({ errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] });

  const listQuery = '{ node { z: list(n: 0) { leaf } p: list(n: 2) { leaf } } }';
  expect(
    await execute({
      schema,
      document: parse(listQuery),
      root: { node: null },
      [operationCost]: 49,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toEqual({ data: { node: null } });
  expect(
    await execute({
      schema,
      document: parse(listQuery),
      root: { node: null },
      [operationCost]: 48,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toMatchObject({ errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] });

  const partialQuery = '{ node { ... on T1 { extra: leaf } self { leaf } } }';
  expect(
    await execute({
      schema,
      document: parse(partialQuery),
      root: { node: null },
      [operationCost]: 23,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toEqual({ data: { node: null } });
  expect(
    await execute({
      schema,
      document: parse(partialQuery),
      root: { node: null },
      [operationCost]: 22,
      [validatedDocument]: true,
    } as ExecutionIntegrationOptions),
  ).toMatchObject({ errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] });

  const cyclic = parse('{ node { ...F } } fragment F on Node { self { ...F } }');
  expect(
    await execute({
      schema,
      document: cyclic,
      root: { node: null },
      validate: false,
      [operationCost]: Infinity,
    } as ExecutionIntegrationOptions),
  ).toEqual({ data: { node: null } });
  expect(
    await execute({
      schema,
      document: cyclic,
      root: { node: null },
      validate: false,
      [operationCost]: 1000,
    } as ExecutionIntegrationOptions),
  ).toMatchObject({ errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] });
});

test('drops walk-only applied state and does not populate operation.scopes on subscriptions or bulkIds-only policies', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      type Mutation { save(first: Int): Node }
      type Subscription { node: Node }
      interface Node { items(first: Int): [Int] bulk(ids: [ID]): Int }
      type T0 implements Node { items(first: Int): [Int] bulk(ids: [ID]): Int }
      type T1 implements Node { items(first: Int): [Int] bulk(ids: [ID]): Int }
    `),
    resolveFeatures({ incrementalDelivery: true }),
    {
      'Mutation.save': { pagination: { sizeArgument: 'first', maxSize: 4 } },
      'Node.items': { pagination: { sizeArgument: 'first', maxSize: 5 } },
      'Node.bulk': { bulkIds: { argument: 'ids', maxIds: 2 } },
    },
  );

  const subDoc = parse('subscription { node { items(first: 20) bulk(ids: ["a", "b"]) } }');
  const operation = plan(schema, subDoc);
  const origSet = WeakMap.prototype.set;
  let scopeWrites = 0;
  const spy = vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (
    this: WeakMap<WeakKey, unknown>,
    key,
    value,
  ) {
    if (this === operation.scopes.rest) scopeWrites++;
    return origSet.call(this, key, value);
  });
  const coercion = createCoercion(undefined, field => ({
    ok: true,
    value: field.name === 'items' ? { first: 20 } : { ids: ['a', 'b'] },
  }));
  let wrapped: ReturnType<typeof prepareFieldPolicies>;
  try {
    wrapped = prepareFieldPolicies(operation, EMPTY_VALUES, coercion, Infinity, undefined, true);
  } finally {
    spy.mockRestore();
  }
  expect(scopeWrites).toBe(0);
  expect('arguments' in wrapped).toBe(true);
  if (!('arguments' in wrapped)) return;

  const rootFields = collectFields(
    operation,
    operation.root,
    operation.rootType,
    EMPTY_VALUES,
    true,
  );
  const nodeFields = collectFields(
    operation,
    rootFields[0].children!,
    schema.possibleTypes.get('Node')![0],
    EMPTY_VALUES,
  );
  const itemsField = nodeFields.find(field => field.name === 'items')!;
  let execWeakMapWrites = 0;
  const execSpy = vi.spyOn(WeakMap.prototype, 'set').mockImplementation(function (
    this: WeakMap<WeakKey, unknown>,
    key,
    value,
  ) {
    execWeakMapWrites++;
    return origSet.call(this, key, value);
  });
  let itemsApplied: ReturnType<typeof wrapped.arguments>;
  try {
    itemsApplied = wrapped.arguments(itemsField);
  } finally {
    execSpy.mockRestore();
  }
  expect(itemsApplied).toEqual({ ok: true, value: { first: 5 } });
  expect(execWeakMapWrites).toBe(0);

  const seen: unknown[] = [];
  const sub = await subscribe({
    schema,
    document: subDoc,
    fallbackSubscribeResolver: async function* () {
      yield { node: { __typename: 'T0' } };
      yield { node: { __typename: 'T1' } };
    },
    resolvers: {
      'T0.items': (_p, args) => {
        seen.push(['T0', args.first]);
        return [args.first];
      },
      'T1.items': (_p, args) => {
        seen.push(['T1', args.first]);
        return [args.first];
      },
      'T0.bulk': (_p, args) => (args.ids as string[]).length,
      'T1.bulk': (_p, args) => (args.ids as string[]).length,
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in sub)) throw new Error(JSON.stringify(sub));
  expect((await sub.next()).value).toEqual({ data: { node: { items: [5], bulk: 2 } } });
  expect((await sub.next()).value).toEqual({ data: { node: { items: [5], bulk: 2 } } });
  expect((await sub.next()).done).toBe(true);
  expect(seen).toEqual([
    ['T0', 5],
    ['T1', 5],
  ]);

  const mutationResult = await execute({
    schema,
    document: parse('mutation { save(first: 99) { items(first: 99) } }'),
    resolvers: {
      'Mutation.save': (_p, args) => ({ __typename: 'T0', saved: args.first }),
      'T0.items': (p, args) => [(p as { saved: number }).saved, args.first],
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(mutationResult).toEqual({ data: { save: { items: [4, 5] } } });

  const deferStream = await executeIncrementally({
    schema,
    document: parse('{ node { ... @defer(label: "d") { items(first: 99) } } }'),
    root: { node: { __typename: 'T1' } },
    resolvers: { 'T1.items': (_p, args) => [args.first] },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  if (!('next' in deferStream)) throw new Error(JSON.stringify(deferStream));
  const payloads: unknown[] = [];
  for await (const payload of deferStream) payloads.push(payload);
  expect(payloads[1]).toMatchObject({ incremental: [{ data: { items: [5] } }] });
});

test('enforces narrowed child input-policy overrides and isolates requests with varying variables', async () => {
  const impls = Array.from(
    { length: 6 },
    (_, i) =>
      `type T${i} implements Node { self: T${i} items(first: Int): [Int] bulk(ids: [ID]): Int }`,
  );
  const schema = profileSchemaFromSDL(
    parseSchema(
      [
        'type Query { node: Node }',
        'interface Node { self: Node items(first: Int): [Int] bulk(ids: [ID]): Int }',
        ...impls,
      ].join('\n'),
    ),
    resolveFeatures({}),
    {
      'Node.items': { pagination: { sizeArgument: 'first', maxSize: 10 } },
      'T3.items': { pagination: { sizeArgument: 'first', maxSize: 4 } },
      'T4.bulk': { bulkIds: { argument: 'ids', maxIds: 1 } },
    },
  );
  const doc = parse(
    'query($n: Int, $ids: [ID]) { node { self { items(first: $n) bulk(ids: $ids) } } }',
  );

  const first = await execute({
    schema,
    document: doc,
    variables: { n: 8, ids: ['a'] },
    root: { node: { __typename: 'T3', self: { __typename: 'T3' } } },
    resolvers: {
      'T3.items': (_p, args) => [args.first],
      'T3.bulk': (_p, args) => (args.ids as string[]).length,
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(first).toEqual({ data: { node: { self: { items: [4], bulk: 1 } } } });

  const rejected = await execute({
    schema,
    document: doc,
    variables: { n: 8, ids: ['a', 'b'] },
    root: { node: { __typename: 'T0', self: { __typename: 'T0' } } },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(rejected).toMatchObject({ errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }] });

  const neg = await execute({
    schema,
    document: doc,
    variables: { n: -1, ids: ['a'] },
    root: { node: { __typename: 'T0', self: { __typename: 'T0' } } },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(neg).toMatchObject({ errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }] });

  const ok = await execute({
    schema,
    document: doc,
    variables: { n: 8, ids: ['a'] },
    root: { node: { __typename: 'T0', self: { __typename: 'T0' } } },
    resolvers: {
      'T0.items': (_p, args) => [args.first],
      'T0.bulk': (_p, args) => (args.ids as string[]).length,
    },
    [operationCost]: Infinity,
    [validatedDocument]: true,
  } as ExecutionIntegrationOptions);
  expect(ok).toEqual({ data: { node: { self: { items: [8], bulk: 1 } } } });
});

test('stops indexing once combined conditions separate all objects', () => {
  const operation = plan(
    nodeSchema(3),
    parse('{ node { ... on T0 { a: leaf } ... on T2 { b: leaf } leaf } }'),
  );
  const middle = operation.schema.possibleTypes.get('Node')![1];
  const lookup = vi.spyOn(middle.fieldMap, 'get');
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  expect(prepareFieldPolicies(operation, EMPTY_VALUES, coercion, 6, undefined, true)).toBe(
    coercion,
  );
  expect(lookup.mock.calls).toEqual([['leaf']]);
});

test('separates fragment conditions and concrete cost overrides', () => {
  const schema = profileSchemaFromSDL(nodeSchema(5).document, resolveFeatures({}), {
    'T2.leaf': { costWeight: 4 },
  });
  const operation = plan(schema, parse('{ node { leaf ...F } } fragment F on T1 { extra: leaf }'));
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  const walk = (ceiling: number) =>
    prepareFieldPolicies(operation, EMPTY_VALUES, coercion, ceiling, undefined, true);
  expect(walk(10)).toBe(coercion);
  expect(walk(9)).toMatchObject({ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } });
});

test('charges the abstract subtree at every parent and bounds unvalidated cycles', () => {
  const schema = nodeSchema(4);
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  const walk = (source: string, ceiling: number) =>
    prepareFieldPolicies(
      plan(schema, parse(source)),
      EMPTY_VALUES,
      coercion,
      ceiling,
      undefined,
      false,
    );
  const source = '{ node { child { leaf } } }';
  const cyclic = '{ node { ...F } } fragment F on Node { child { ...F } }';
  const limit = { extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } };
  expect(walk(source, 1 + 4 + 4 * 4)).toBe(coercion);
  expect(walk(source, 20)).toMatchObject(limit);
  expect(walk(cyclic, Infinity)).toBe(coercion);
  expect(walk(cyclic, 1000)).toMatchObject(limit);
});

test('keeps fragment-argument scope binding and policy coercion work invariant with abstract implementer count', () => {
  function measure(count: number, ceiling: number) {
    const schema = profileSchemaFromSDL(
      parseSchema(
        [
          'type Query { node: Node }',
          'interface Node { a: Node b: Node list(n: Int): [Node] echo(tag: Int): Int leaf: Int }',
          ...Array.from(
            { length: count },
            (_, i) =>
              `type T${i} implements Node { a: Node b: Node list(n: Int): [Node] echo(tag: Int): Int leaf: Int }`,
          ),
        ].join('\n'),
      ),
      resolveFeatures({ fragmentArguments: true }),
      { 'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 10 } } },
    );
    const document = parseWithFragmentArguments(`
      { node { ... on T2 { extra: leaf } ...A(n: 3, tag: 0) } }
      fragment A($n: Int, $tag: Int) on Node {
        a { ...B(n: $n, tag: 1) }
        b { ...B(n: $n, tag: 2) }
      }
      fragment B($n: Int, $tag: Int) on Node {
        list(n: $n) { echo(tag: $tag) }
      }
    `);
    const inputs = new InputPlan();
    const scopeSpy = vi.spyOn(inputs, 'fragmentScope');
    const operation = bindFragmentArguments(plan(schema, document), EMPTY_VALUES, inputs);
    let coercions = 0;
    const coercion = createCoercion(undefined, field => {
      coercions++;
      return inputs
        .arguments(schema, field.node, field.definition.arguments)
        .coerce(operation.bindings!.fields.get(field) ?? EMPTY_VALUES);
    });
    const result = prepareFieldPolicies(
      operation,
      EMPTY_VALUES,
      coercion,
      ceiling,
      undefined,
      true,
    );
    expect(result).toHaveProperty('arguments');
    return { scopes: scopeSpy.mock.calls.length, coercions };
  }

  const smallUnbounded = measure(4, Infinity);
  const largeUnbounded = measure(32, Infinity);
  expect(smallUnbounded).toEqual({ scopes: 2, coercions: 1 });
  expect(largeUnbounded).toEqual(smallUnbounded);

  const smallCosted = measure(4, 1_000_000);
  const largeCosted = measure(32, 1_000_000);
  expect(smallCosted).toEqual({ scopes: 2, coercions: 1 });
  expect(largeCosted).toEqual(smallCosted);
});
