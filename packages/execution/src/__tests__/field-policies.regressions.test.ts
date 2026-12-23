// @ref LLP 0018#before-execution
import { resolveFeatures } from '@gqqql/ast/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import { inputDeadlineExceeded, operationDeadline, type DeadlineOptions } from '../deadline';
import { execute } from '../execute';
import { operationCost, validatedDocument, type ExecutionIntegrationOptions } from '../integration';

type RequestWithPolicies = ExecutionIntegrationOptions & DeadlineOptions;

test('does not poison abstract group cost memo when an earlier visit has multiplier 0', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query {
        zero(n: Int): [Node]
        many(n: Int): [Node]
      }
      interface Node { id: ID! leaf: Int }
      type A implements Node { id: ID! leaf: Int }
      type B implements Node { id: ID! leaf: Int }
    `),
    resolveFeatures({}),
    {
      'Query.zero': { pagination: { sizeArgument: 'n', defaultSize: 1 } },
      'Query.many': { pagination: { sizeArgument: 'n', defaultSize: 10 } },
      'Node.leaf': { costWeight: 5 },
    },
  );
  const document = parse('{ zero(n: 0) { id leaf } many(n: 10) { id leaf } }');
  const result = await execute({
    schema,
    document,
    root: { zero: [], many: [] },
    [operationCost]: 20,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(result.errors).toMatchObject([{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }]);
});

test('does not cache fixed cost across variable pagination changes on non-root fields', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { child: Box }
      type Box { items(first: Int): [Item] }
      type Item { id: ID! }
    `),
    resolveFeatures({}),
    {
      'Box.items': { pagination: { sizeArgument: 'first' } },
      'Item.id': { costWeight: 5 },
    },
  );
  const document = parse('query($n: Int) { child { items(first: $n) { id } } }');
  const ok = await execute({
    schema,
    document,
    variables: { n: 1 },
    root: { child: { items: [{ id: '1' }] } },
    [operationCost]: 20,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(ok).toEqual({ data: { child: { items: [{ id: '1' }] } } });

  const rejected = await execute({
    schema,
    document,
    variables: { n: 20 },
    root: { child: { items: [] } },
    [operationCost]: 20,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(rejected.errors).toMatchObject([{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }]);
});

test('coerces fragment arguments used only in @skip and @include directives for field policies', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { expensive: Int cheap: Int }
    `),
    resolveFeatures({ fragmentArguments: true }),
    {
      'Query.expensive': { costWeight: 50 },
    },
  );
  const included = parseWithFragmentArguments(`
    query {
      ...F(inc: true)
    }
    fragment F($inc: Boolean!) on Query {
      cheap
      expensive @include(if: $inc)
    }
  `);
  const overCost = await execute({
    schema,
    document: included,
    root: { cheap: 1, expensive: 2 },
    [operationCost]: 10,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(overCost.errors).toMatchObject([{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }]);

  const excluded = parseWithFragmentArguments(`
    query {
      ...F(inc: false)
    }
    fragment F($inc: Boolean!) on Query {
      cheap
      expensive @include(if: $inc)
    }
  `);
  const underCost = await execute({
    schema,
    document: excluded,
    root: { cheap: 1, expensive: 2 },
    [operationCost]: 10,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(underCost).toEqual({ data: { cheap: 1 } });

  const invalid = parseWithFragmentArguments(`
    query {
      ...F(inc: "bad")
    }
    fragment F($inc: Boolean!) on Query {
      cheap
      expensive @include(if: $inc)
    }
  `);
  const badArg = await execute({
    schema,
    document: invalid,
    root: { cheap: 1, expensive: 2 },
    [operationCost]: 10,
  } as RequestWithPolicies);
  expect(badArg.errors?.length).toBeGreaterThan(0);
});

test('enforces operationDeadline on cached PreparedOperation cost replay', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { box: Box }
      type Box { a: Int b: Int }
    `),
    resolveFeatures({}),
    { 'Box.a': { costWeight: 2 } },
  );
  const document = parse('{ box { a b } }');
  const warm = await execute({
    schema,
    document,
    root: { box: { a: 1, b: 2 } },
    [operationCost]: 100,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(warm).toEqual({ data: { box: { a: 1, b: 2 } } });

  expect(() =>
    execute({
      schema,
      document,
      root: { box: { a: 1, b: 2 } },
      [operationCost]: 100,
      [validatedDocument]: true,
      [operationDeadline]: 0,
    } as RequestWithPolicies),
  ).toThrow(inputDeadlineExceeded);
});

test('does not alias partial abstract slice memo keys with an open outer full group', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { root: Base }
      interface Base { next: Sub leaf: Int }
      interface Sub implements Base { next: Sub leaf: Int }
      type A implements Base & Sub { next: Sub leaf: Int }
      type B implements Base & Sub { next: Sub leaf: Int }
      type C implements Base { next: Sub leaf: Int }
    `),
    resolveFeatures({}),
    { 'Base.leaf': { costWeight: 2 } },
  );
  const document = parse('{ root { leaf next { leaf } } }');
  const result = await execute({
    schema,
    document,
    root: { root: { __typename: 'A', leaf: 1, next: { __typename: 'B', leaf: 2 } } },
    [operationCost]: 100,
    [validatedDocument]: true,
  } as RequestWithPolicies);
  expect(result).toEqual({ data: { root: { leaf: 1, next: { leaf: 2 } } } });
});

test('ignores unknown inline fragment type conditions on unvalidated queries under field policies', async () => {
  const schema = profileSchemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      interface Node { id: ID! }
      type A implements Node { id: ID! }
      type B implements Node { id: ID! }
    `),
    resolveFeatures({}),
    { 'Node.id': { costWeight: 2 } },
  );
  const document = parse('{ node { id ... on UnknownType { id } } }');
  const result = await execute({
    schema,
    document,
    validate: false,
    root: { node: { __typename: 'A', id: '1' } },
    [operationCost]: 100,
  } as RequestWithPolicies);
  expect(result).toEqual({ data: { node: { id: '1' } } });
});
