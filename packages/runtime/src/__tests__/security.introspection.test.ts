import { parseSchema } from '@gqqql/schema-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { expect, test } from 'vitest';
import { createRunner } from '../runner';

const host = { context: undefined };
const limitCode = 'OPERATION_LIMIT_EXCEEDED';

function buildWideInterfaceSchema(implementerCount: number) {
  const implementers = Array.from(
    { length: implementerCount },
    (_, i) => `type Item${i} implements Node & Tagged { id: ID! tag: String! next: Node }`,
  );
  return schemaFromSDL(
    parseSchema(
      [
        'interface Node { id: ID! next: Node }',
        'interface Tagged { tag: String! }',
        'type Query { node: Node items: [Node!]! }',
        ...implementers,
      ].join('\n'),
    ),
  );
}

const wideSchema = buildWideInterfaceSchema(16);

test('enforces introspection mode rules across open and trusted runners', async () => {
  expect(() =>
    createRunner({ schema: wideSchema, security: { introspection: { mode: 'manifest' } } }),
  ).toThrow(new TypeError('Open queries require introspection mode bounded or deny.'));

  const trustedDocuments = new Map([
    [
      'deep',
      '{ __type(name: "Node") { possibleTypes { interfaces { possibleTypes { interfaces { name } } } } } }',
    ],
    [
      'fragmentIntrospection',
      '{ ...Probe } fragment Probe on Query { a: __schema { types { name } } }',
    ],
    ['typename', '{ __typename }'],
  ]);
  expect(() =>
    createRunner({
      schema: wideSchema,
      trustedDocuments,
      security: { introspection: { mode: 'bounded' } },
    }),
  ).toThrow(new TypeError('Trusted documents require introspection mode manifest or deny.'));

  const manifestRunner = createRunner({ schema: wideSchema, trustedDocuments });
  expect((await manifestRunner.runOperation({ documentId: 'deep' }, host)).phase).toBe('execution');
  expect(
    (await manifestRunner.runOperation({ documentId: 'fragmentIntrospection' }, host)).phase,
  ).toBe('execution');

  expect(() =>
    createRunner({
      schema: wideSchema,
      trustedDocuments: new Map([
        [
          'hidden',
          '{ ...Probe } fragment Probe on Query { ... on Query { x: __type(name: "Node") { name } } }',
        ],
      ]),
      security: { introspection: { mode: 'deny' } },
    }),
  ).toThrow(/introspection/i);

  const deniedOpen = createRunner({
    schema: wideSchema,
    security: { introspection: { mode: 'deny' } },
  });
  for (const query of [
    '{ __schema { types { name } } }',
    '{ a: __type(name: "Node") { name } }',
    '{ ... on Query { __schema { queryType { name } } } }',
    '{ ...F } fragment F on Query { __type(name: "Node") { possibleTypes { name } } }',
  ]) {
    expect(await deniedOpen.runOperation({ query }, host)).toMatchObject({
      phase: 'validation',
      result: {
        errors: [
          {
            message: 'GraphQL introspection is disabled.',
            extensions: { code: 'INTROSPECTION_DISABLED' },
          },
        ],
      },
    });
  }
  expect(
    await deniedOpen.runOperation({ query: '{ ...F } fragment F on Query { __typename }' }, host),
  ).toMatchObject({ phase: 'execution', result: { data: { __typename: 'Query' } } });
});

test('enforces default bounded introspection depth, list depth and self-reference ceilings', async () => {
  const runner = createRunner({ schema: wideSchema });

  const toolingQuery =
    '{ __schema { types { kind name fields { name args { name type { kind name ofType { kind name ofType { name } } } } } } } }';
  expect((await runner.runOperation({ query: toolingQuery }, host)).phase).toBe('execution');

  const depthQuery = (depth: number) => {
    const chain = 'ofType { '.repeat(depth - 2) + 'name' + ' }'.repeat(depth - 2);
    return `{ __type(name: "Node") { ${chain} } }`;
  };
  const deepRunner = createRunner({
    schema: wideSchema,
    security: {
      introspection: {
        coordinateOverrides: { '__Type.ofType': { maxSelfReferences: 20 } },
      },
    },
  });
  expect((await deepRunner.runOperation({ query: depthQuery(15) }, host)).phase).toBe('execution');
  expect(await deepRunner.runOperation({ query: depthQuery(16) }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [{ message: 'GraphQL document exceeds maxDepth.', extensions: { code: limitCode } }],
    },
  });

  const schemaList3 = '{ __schema { types { possibleTypes { interfaces { name } } } } }';
  const schemaList4 =
    '{ __schema { types { possibleTypes { interfaces { possibleTypes { name } } } } } }';
  const typeList3 =
    '{ __type(name: "Node") { possibleTypes { interfaces { possibleTypes { name } } } } }';
  const typeList4 =
    '{ __type(name: "Node") { possibleTypes { interfaces { possibleTypes { interfaces { name } } } } } }';
  const fragList4 =
    '{ __type(name: "Node") { ...P } } fragment P on __Type { possibleTypes { interfaces { possibleTypes { interfaces { name } } } } }';

  expect((await runner.runOperation({ query: schemaList3 }, host)).phase).toBe('execution');
  expect((await runner.runOperation({ query: typeList3 }, host)).phase).toBe('execution');
  for (const query of [schemaList4, typeList4, fragList4]) {
    expect(await runner.runOperation({ query }, host)).toMatchObject({
      phase: 'validation',
      result: {
        errors: [
          { message: 'GraphQL document exceeds maxListDepth.', extensions: { code: limitCode } },
        ],
      },
    });
  }

  const unlimitedLists = createRunner({
    schema: wideSchema,
    security: { introspection: { maxListDepth: Infinity } },
  });
  const selfRef = (repeats: number) =>
    '{ __type(name: "Node") { ' +
    'possibleTypes { '.repeat(repeats + 1) +
    'name' +
    ' }'.repeat(repeats + 1) +
    ' } }';
  expect((await unlimitedLists.runOperation({ query: selfRef(2) }, host)).phase).toBe('execution');
  expect(await unlimitedLists.runOperation({ query: selfRef(3) }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        {
          message: 'GraphQL document exceeds maxSelfReferences.',
          extensions: { code: limitCode },
        },
      ],
    },
  });
});

test('keeps ordinary depth limits separate from bounded introspection budgets', async () => {
  const runner = createRunner({
    schema: wideSchema,
    security: {
      limits: { maxDepth: 2, maxListDepth: 1, maxSelfReferences: 0 },
    },
  });
  expect(
    (
      await runner.runOperation(
        {
          query: '{ __schema { types { possibleTypes { interfaces { name } } } } }',
        },
        host,
      )
    ).phase,
  ).toBe('execution');
  expect(await runner.runOperation({ query: '{ node { next { id } } }' }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [{ message: 'GraphQL document exceeds maxDepth.', extensions: { code: limitCode } }],
    },
  });
});

test('applies alias, root-key and expanded-selection limits to introspection amplification', async () => {
  const runner = createRunner({ schema: wideSchema });

  const makeAliasedIntrospection = (count: number) =>
    `{ __type(name: "Node") { ${Array.from({ length: count }, (_, i) => `p${i}: possibleTypes { name }`).join(' ')} } }`;
  expect((await runner.runOperation({ query: makeAliasedIntrospection(30) }, host)).phase).toBe(
    'execution',
  );
  expect(await runner.runOperation({ query: makeAliasedIntrospection(31) }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        {
          message: 'GraphQL document exceeds maxAliasesPerOperation.',
          extensions: { code: limitCode },
        },
      ],
    },
  });

  const fragAliased = `
    { __type(name: "Node") { ...A ...A ...A ...A } }
    fragment A on __Type { ${Array.from({ length: 8 }, (_, i) => `p${i}: possibleTypes { name }`).join(' ')} }
  `;
  expect(await runner.runOperation({ query: fragAliased }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        {
          message: 'GraphQL document exceeds maxAliasesPerOperation.',
          extensions: { code: limitCode },
        },
      ],
    },
  });

  const manyAliasesRunner = createRunner({
    schema: wideSchema,
    security: { limits: { maxAliasesPerOperation: Infinity } },
  });
  const rootTypes = (count: number) =>
    `{ ${Array.from({ length: count }, (_, i) => `t${i}: __type(name: "Node") { name }`).join(' ')} }`;
  expect((await manyAliasesRunner.runOperation({ query: rootTypes(50) }, host)).phase).toBe(
    'execution',
  );
  expect(await manyAliasesRunner.runOperation({ query: rootTypes(51) }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        {
          message: 'GraphQL document exceeds maxQueryRootKeys.',
          extensions: { code: limitCode },
        },
      ],
    },
  });

  const narrowExpansion = createRunner({
    schema: wideSchema,
    security: { limits: { maxExpandedSelections: 64 } },
  });
  const dagQuery = `
    { __type(name: "Node") { ...L0 } }
    fragment L0 on __Type { ...L1 ...L1 ...L1 ...L1 }
    fragment L1 on __Type { ...L2 ...L2 ...L2 ...L2 }
    fragment L2 on __Type { possibleTypes { name } interfaces { name } fields { name } }
  `;
  expect(await narrowExpansion.runOperation({ query: dagQuery }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        {
          message: 'GraphQL document exceeds maxExpandedSelections.',
          extensions: { code: limitCode },
        },
      ],
    },
  });
});

test('supports tightening high-fanout introspection fields via coordinate overrides', async () => {
  const highFanoutQuery = `
    {
      ${Array.from(
        { length: 4 },
        (_, i) =>
          `a${i}: __type(name: "Node") { possibleTypes { interfaces { possibleTypes { name } } } }`,
      ).join('\n')}
    }
  `;

  const defaultRunner = createRunner({ schema: wideSchema });
  const admitted = await defaultRunner.runOperation({ query: highFanoutQuery }, host);
  expect(admitted.phase).toBe('execution');
  const firstBranch = (
    admitted.result.data as Record<
      string,
      { possibleTypes: { interfaces: { possibleTypes: { name: string }[] }[] }[] }
    >
  ).a0;
  expect(firstBranch.possibleTypes).toHaveLength(16);
  expect(firstBranch.possibleTypes[0].interfaces).toHaveLength(2);
  expect(firstBranch.possibleTypes[0].interfaces[0].possibleTypes).toHaveLength(16);

  const tightenedListDepth = createRunner({
    schema: wideSchema,
    security: {
      introspection: {
        coordinateOverrides: { '__Type.possibleTypes': { maxListDepth: 2 } },
      },
    },
  });
  expect(await tightenedListDepth.runOperation({ query: highFanoutQuery }, host)).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        { message: 'GraphQL document exceeds maxListDepth.', extensions: { code: limitCode } },
      ],
    },
  });
  expect(
    (
      await tightenedListDepth.runOperation(
        { query: '{ __schema { types { fields { args { name } } } } }' },
        host,
      )
    ).phase,
  ).toBe('execution');

  const tightenedInterfaceDepth = createRunner({
    schema: wideSchema,
    security: {
      introspection: {
        coordinateOverrides: { '__Type.interfaces': { maxDepth: 2 } },
      },
    },
  });
  expect(
    await tightenedInterfaceDepth.runOperation({ query: highFanoutQuery }, host),
  ).toMatchObject({
    phase: 'validation',
    result: {
      errors: [{ message: 'GraphQL document exceeds maxDepth.', extensions: { code: limitCode } }],
    },
  });
});

test('accepts maxSelfReferences: 0 in introspection policy and coordinate overrides while rejecting other zero or negative settings', async () => {
  const noSelfRef = createRunner({
    schema: wideSchema,
    security: { introspection: { maxSelfReferences: 0 } },
  });
  expect(
    (
      await noSelfRef.runOperation(
        { query: '{ __type(name: "Node") { possibleTypes { interfaces { name } } } }' },
        host,
      )
    ).phase,
  ).toBe('execution');
  expect(
    await noSelfRef.runOperation(
      {
        query:
          '{ __type(name: "Node") { possibleTypes { interfaces { possibleTypes { name } } } } }',
      },
      host,
    ),
  ).toMatchObject({
    phase: 'validation',
    result: {
      errors: [
        {
          message: 'GraphQL document exceeds maxSelfReferences.',
          extensions: { code: limitCode },
        },
      ],
    },
  });

  const noReentryOverrides = createRunner({
    schema: wideSchema,
    security: {
      introspection: {
        coordinateOverrides: {
          '__Type.possibleTypes': { maxSelfReferences: 0 },
          '__Type.interfaces': { maxSelfReferences: 0 },
        },
      },
    },
  });
  expect(
    (
      await noReentryOverrides.runOperation(
        { query: '{ __type(name: "Node") { possibleTypes { interfaces { name } } } }' },
        host,
      )
    ).phase,
  ).toBe('execution');
  for (const query of [
    '{ __type(name: "Node") { possibleTypes { interfaces { possibleTypes { name } } } } }',
    '{ __type(name: "Item0") { interfaces { possibleTypes { interfaces { name } } } } }',
  ]) {
    expect(await noReentryOverrides.runOperation({ query }, host)).toMatchObject({
      phase: 'validation',
      result: {
        errors: [
          {
            message: 'GraphQL document exceeds maxSelfReferences.',
            extensions: { code: limitCode },
          },
        ],
      },
    });
  }

  for (const introspection of [
    { maxDepth: 0 },
    { maxListDepth: 0 },
    { maxSelfReferences: -1 },
    { coordinateOverrides: { '__Type.possibleTypes': { maxDepth: 0 } } },
    { coordinateOverrides: { '__Type.possibleTypes': { maxListDepth: 0 } } },
    { coordinateOverrides: { '__Type.possibleTypes': { maxSelfReferences: -1 } } },
  ]) {
    expect(() => createRunner({ schema: wideSchema, security: { introspection } })).toThrow(
      RangeError,
    );
  }
});
