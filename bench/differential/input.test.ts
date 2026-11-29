// @ref LLP 0004#tests-that-are-not-model-checking
import assert from 'node:assert/strict';
import { execute, type ExecutionRequest } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import * as stock from 'graphql';
import { test } from 'vitest';

const sdl = `
  scalar Token
  input Choice @oneOf { token: Token count: Int }
  type Query {
    inspect(choice: Choice): String
    echo(value: Token): Token
    items: [Token]
    requiredItems: [Token!]
    marker: String!
  }
`;

function decode(value: unknown, from: string) {
  if (typeof value !== 'string' || !value.startsWith('raw:')) throw new Error('Invalid token input');
  return value === 'raw:' ? null : { from, text: value.slice(4) };
}

const coerceInput = (value: unknown) => decode(value, 'variable');
const coerceLiteral = (node: { kind: string; value?: unknown }) =>
  decode(node.kind === 'StringValue' ? node.value : undefined, 'literal');

function coerceOutput(value: unknown) {
  if (!value || typeof value !== 'object' || !('text' in value) ||
      typeof value.text !== 'string' || !('from' in value)) {
    throw new Error('Invalid token output');
  }
  return `out:${value.from}:${value.text}`;
}

interface Result {
  readonly data?: unknown;
  readonly errors?: readonly { readonly path?: readonly (string | number)[] }[];
}

function shape(result: Result) {
  return {
    hasData: Object.hasOwn(result, 'data'),
    data: JSON.stringify(result.data),
    requestError: result.errors?.some(error => error.path === undefined) ?? false,
    paths: result.errors?.flatMap(error => error.path ? [error.path] : []) ?? [],
  };
}

interface InputCase {
  name: string;
  source: string;
  variables?: Record<string, unknown>;
  expected?: Result;
  stockExpected?: Result;
  stockRejectsLiteral?: boolean;
}

function makeInputCases(seed: number) {
  const text = 't' + seed.toString(16);
  const raw = 'raw:' + text;
  const literal = JSON.stringify(raw);
  const count = (seed + 1) % 4;
  const token = (seed & 1) === 0;
  const selected = token ? { token: raw } : { count };
  const expectedChoice = JSON.stringify(token ? { token: { from: 'variable', text } } : { count });
  const itemField = seed & 2 ? 'requiredItems' : 'items';
  const variableChoice = 'query ($choice: Choice) { inspect(choice: $choice) marker }';
  const cases: InputCase[] = [
    {
      name: 'variable and literal reach the resolver and serialize distinctly',
      source: `query ($value: Token) {
        variable: echo(value: $value)
        literal: echo(value: ${literal})
        absent: echo
        nullValue: echo(value: null)
        choice: inspect(choice: {token: ${literal}})
      }`,
      variables: { value: raw },
      expected: { data: {
        variable: `out:variable:${text}`,
        literal: `out:literal:${text}`,
        absent: `out:omitted:${text}`,
        nullValue: null,
        choice: JSON.stringify({ token: { from: 'literal', text } }),
      } },
    },
    {
      name: 'variable OneOf choice',
      source: variableChoice,
      variables: { choice: selected },
      expected: { data: { inspect: expectedChoice, marker: text } },
    },
    {
      name: 'variable inside a OneOf literal',
      source: 'query ($count: Int!) { inspect(choice: {count: $count}) }',
      variables: { count },
      expected: { data: { inspect: JSON.stringify({ count }) } },
    },
    {
      name: 'nullable OneOf object',
      source: variableChoice,
      variables: { choice: null },
      expected: { data: { inspect: 'null', marker: text } },
    },
    ...[
      ['empty', {}],
      ['multiple', { token: raw, count }],
      ['null member', { count: null }],
      ['unknown member', { other: count }],
      ['invalid scalar member', { token: count }],
    ].map(([label, choice]) => ({
      name: `OneOf variable with ${label}`,
      source: variableChoice,
      variables: { choice },
      expected: { errors: [{}] },
    })),
    {
      name: 'OneOf variable with a scalar coerced to null',
      source: variableChoice,
      variables: { choice: { token: 'raw:' } },
      expected: { errors: [{}] },
      stockExpected: { data: { inspect: null, marker: text } },
    },
    ...[
      ['empty', '{}'],
      ['multiple', `{token: ${literal}, count: ${count}}`],
      ['null member', '{count: null}'],
    ].map(([label, value]) => ({
      name: `OneOf literal with ${label}`,
      source: `{ inspect(choice: ${value}) }`,
    })),
    {
      name: 'nullable variable in a OneOf member position',
      source: 'query ($count: Int) { inspect(choice: {count: $count}) }',
    },
    {
      name: 'custom scalar variable rejects the request',
      source: 'query ($value: Token) { echo(value: $value) marker }',
      variables: { value: count },
      expected: { errors: [{}] },
    },
    {
      name: 'custom scalar rejects a literal during argument coercion',
      source: `{ rejected: echo(value: ${count}) marker }`,
      expected: { data: { rejected: null, marker: text }, errors: [{ path: ['rejected'] }] },
      stockRejectsLiteral: true,
    },
    {
      name: 'OneOf literal rejects a scalar coerced to null',
      source: '{ rejected: inspect(choice: {token: "raw:"}) marker }',
      expected: { data: { rejected: null, marker: text }, errors: [{ path: ['rejected'] }] },
    },
    {
      name: 'custom scalar rejects a list item during output coercion',
      source: `{ tokens: ${itemField} marker }`,
      expected: {
        data: { tokens: seed & 2 ? null : [`out:resolver:${text}`, null], marker: text },
        errors: [{ path: ['tokens', 1] }],
      },
    },
  ];
  return { text, cases };
}

test.each([0x918a5c, 0x918a5d, 0x918a5e, 0x918a5f])('seed %i covers OneOf and custom scalar coercion', async seed => {
  const native = schemaFromSDL(parseSchemaExtension(sdl));
  const compat = shim.buildSchema(sdl);
  const reference = stock.buildSchema(sdl);
  const compatToken = compat.getType('Token');
  const stockToken = reference.getType('Token');
  assert.ok(shim.isScalarType(compatToken) && stock.isScalarType(stockToken));

  for (const scalar of [compatToken, stockToken]) {
    scalar.coerceInputValue = coerceInput;
    scalar.coerceInputLiteral = coerceLiteral;
    scalar.coerceOutputValue = coerceOutput;
  }
  const scalars: ExecutionRequest['scalars'] = new Map([['Token', {
    coerceInput,
    coerceLiteral: node => coerceLiteral(shim.fromNativeNode(node)),
    coerceResult: coerceOutput,
  }]]);
  const { text, cases } = makeInputCases(seed);
  const items = [{ from: 'resolver', text }, 'invalid'];
  const root = { items, requiredItems: items, marker: text };
  const echo = (_parent: unknown, args: Readonly<Record<string, unknown>>) =>
    Object.hasOwn(args, 'value') ? args.value : { from: 'omitted', text };
  const inspect = (_parent: unknown, args: Readonly<Record<string, unknown>>) => JSON.stringify(args.choice);
  compat.getQueryType()!.getFields().echo.resolve = echo;
  compat.getQueryType()!.getFields().inspect.resolve = inspect;
  reference.getQueryType()!.getFields().echo.resolve = echo;
  reference.getQueryType()!.getFields().inspect.resolve = inspect;

  for (const { name, source, variables, expected, stockExpected, stockRejectsLiteral } of cases) {
    try {
      const document = parse(source);
      const compatDocument = shim.parse(source);
      const stockDocument = stock.parse(source);
      assert.deepEqual(
        [validate(native, document).length === 0, shim.validate(compat, compatDocument).length === 0,
          stock.validate(reference, stockDocument).length === 0],
        // @ref LLP 0008#validation-api
        stockRejectsLiteral ? [true, true, false] : [!!expected, !!expected, !!expected],
        'Validation verdict',
      );
      if (!expected) continue;

      const [nativeResult, compatResult, stockResult]: [Result, Result, Result] = await Promise.all([
        execute({
          schema: native, document, variables, root, scalars,
          resolvers: { 'Query.echo': echo, 'Query.inspect': inspect },
        }),
        shim.execute({ schema: compat, document: compatDocument, variableValues: variables, rootValue: root }),
        stock.execute({ schema: reference, document: stockDocument, variableValues: variables, rootValue: root }),
      ]);
      assert.deepEqual(shape(nativeResult), shape(expected), 'Native execution result');
      assert.deepEqual(shape(compatResult), shape(expected), 'Shim execution result');
      assert.deepEqual(shape(stockResult), shape(stockExpected ?? expected), 'Stock execution result');
    } catch (cause) {
      throw new Error(`Input differential seed ${seed}: ${name}\n${source}\nVariables: ${JSON.stringify(variables)}`, { cause });
    }
  }
});
