// @ref LLP 0018#static-limit-checks
import { Kind } from '@gqqql/ast';
import { expect, test, vi } from 'vitest';
import { createGraphQL } from '../index';
import { createRunner, type RunnerOptions } from '../runner';
import { createLimitChecker } from './limit-checker';

const graphql = createGraphQL();
const sdl = `
  directive @tag repeatable on QUERY | VARIABLE_DEFINITION | FRAGMENT_DEFINITION | FIELD
  scalar Token
  enum State { READY WAITING }
  type Query { value(token: Token, state: State): Int child: Query list: [Query] }
  type Subscription { tick: Int }
`;
const schema = graphql.schemaFromSDL(sdl);
const spread = `query Sample { ...F ...F @skip(if: true) }
  fragment F on Query { left: value @tag }`;

test('counts authored directives once and propagates shared selections at each spread depth', () => {
  const resolve = vi.fn();
  const context = vi.fn(() => ({ id: 1 }));
  const options: RunnerOptions<{ id: number }> = {
    schema,
    context,
    resolvers: { 'Query.value': resolve },
    security: { limits: { maxAliasesPerOperation: 2 } },
  };
  const check = createLimitChecker(options);
  const report = check(
    graphql.parse(`
    query A($skip: Boolean! @tag) @tag { ...Shared ...Shared @skip(if: $skip) }
    query B { child { ... on Query { ...Nested } } }
    fragment Nested on Query { list { ...Shared } }
    fragment Shared on Query @tag { a: value @tag }
  `),
  );
  expect(report.complete).toBe(true);
  expect(report.errors).toEqual([]);
  expect(report.directives).toBe(5);
  expect(report.operations).toEqual(
    new Map([
      ['A', { aliases: 2, depth: 1, expandedSelections: 4 }],
      ['B', { aliases: 1, depth: 3, expandedSelections: 6 }],
    ]),
  );
  const next = check(graphql.parse('{ value }'));
  expect(next.directives).toBe(0);
  expect(next.operations).toEqual(
    new Map([[null, { aliases: 0, depth: 1, expandedSelections: 1 }]]),
  );
  expect(report.operations.size).toBe(2);
  expect(check(graphql.parse(spread)).operations.get('Sample')?.aliases).toBe(2);
  expect(resolve).not.toHaveBeenCalled();
  expect(context).not.toHaveBeenCalled();
});

test.each([
  ['maxAliasesPerOperation', 1, spread],
  ['maxDepth', 1, '{ child { ...F } } fragment F on Query { value }'],
  ['maxListDepth', 1, '{ list { ...F } } fragment F on Query { list { value } }'],
  ['maxDirectivesPerDocument', 1, spread],
  ['maxDirectivesPerLocation', 1, '{ value @tag @tag }'],
  ['maxExpandedSelections', 3, spread],
  ['maxFieldMergeComparisons', 1, '{ value value value }'],
  ['maxQueryRootKeys', 1, '{ value ... on Query { other: value } }'],
  ['maxVariableListDepth', 1, 'query($t: [[Token]]) { value(token: $t) }'],
] as const)(
  'matches runner rejection for %s and recovers on the next document',
  async (name, limit, query) => {
    const options = { schema, security: { limits: { [name]: limit } } };
    const check = createLimitChecker(options);
    const document = graphql.parse(query);
    const report = check(document);
    const outcome = await createRunner(options).runOperation({ query }, {});
    expect(outcome.phase).toBe('validation');
    expect(report.errors).toEqual(outcome.result.errors);
    expect(report.errors[0].message).toContain(name);
    expect(report.complete).toBe(false);
    expect(report.directives).toBeUndefined();
    expect(report.operations.size).toBe(0);
    expect(check(graphql.parse('{ value }')).operations.get(null)?.aliases).toBe(0);
    expect(check(document)).toEqual(report);
  },
);

test('uses document-wide limits and stops on capped errors or an invalid fragment graph', async () => {
  const options = {
    schema,
    security: { limits: { maxAliasesPerOperation: 1, maxValidationErrors: 1 } },
  };
  const check = createLimitChecker(options);
  const runner = createRunner(options);
  for (const query of [
    'query A { value } query B { a: value b: value }',
    'query A { missing alsoMissing }',
    'query A { ...Unknown }',
    'query A { ...F } fragment F on Query { ...F }',
  ]) {
    const report = check(graphql.parse(query));
    expect(report.complete).toBe(false);
    expect(report.errors).toHaveLength(1);
    const actual = await runner.runOperation({ query, operationName: 'A' }, {});
    expect(report.errors).toEqual(actual.result.errors);
  }
  expect(check(graphql.parse('query A { value } query A { value }')).complete).toBe(false);
});

test('binds scalar, enum and rule options while leaving variable and source checks to runners', () => {
  const coerceLiteral = vi.fn(() => {
    throw new Error('private');
  });
  const coerceInput = vi.fn();
  const options: RunnerOptions = {
    schema,
    security: { limits: { maxSourceCodeUnits: 1 } },
    enumValues: new Map([['State', new Map([['READY', 'ready']])]]),
    scalars: new Map([['Token', { coerceLiteral, coerceInput }]]),
    additionalRules: [
      context => ({
        enter(node) {
          if (node.kind === Kind.Operation && node.name === 'Denied') context.report('Denied');
          return 0;
        },
      }),
    ],
  };
  const check = createLimitChecker(options);
  expect(check(graphql.parse('query Denied { value }')).errors).toEqual([{ message: 'Denied' }]);
  expect(check(graphql.parse('{ value(token: "bad") }')).errors[0].message).toBe(
    'Invalid GraphQL input.',
  );
  expect(
    check(graphql.parse('query($t: Token!) { value(token: $t, state: READY) }')).errors,
  ).toEqual([]);
  expect(coerceLiteral).toHaveBeenCalledOnce();
  expect(coerceInput).not.toHaveBeenCalled();
  expect(() =>
    createLimitChecker({ ...options, enumValues: new Map([['Missing', new Map()]]) }),
  ).toThrow();
});

test('uses bound fragment arguments and the subscription schema view', () => {
  const api = createGraphQL({ features: { fragmentArguments: true, incrementalDelivery: true } });
  const bound = api.schemaFromSDL(sdl);
  const check = createLimitChecker({ schema: bound });
  const document = api.parse(
    'query A { ...F(s: READY) } fragment F($s: State!) on Query { value(state: $s) }',
  );
  expect(check(document).complete).toBe(true);
  expect(createLimitChecker({ schema })(document).errors[0].message).toContain(
    'Fragment arguments',
  );
  const query = 'query A { ... @defer { value } }';
  expect(check(api.parse(query)).complete).toBe(true);
  expect(check(api.parse(query + ' subscription Watch { tick }')).errors[0].message).toContain(
    'defer',
  );
  expect(check(api.parse('subscription Watch { tick }')).operations.get('Watch')?.depth).toBe(1);
});
