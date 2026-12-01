// @ref LLP 0004#differential-mutation-coverage
import type { ExecutionRequest } from '@gqqql/execution';
import { fromNativeNode } from '@gqqql/graphql-js';

export const inputSDL = `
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

export const coerceInput = (value: unknown) => decode(value, 'variable');
export const coerceLiteral = (node: { kind: string; value?: unknown }) =>
  decode(node.kind === 'StringValue' ? node.value : undefined, 'literal');

export function coerceOutput(value: unknown) {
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

interface InputCase {
  name: string;
  source: string;
  variables?: Record<string, unknown>;
  expected?: Result;
  stockExpected?: Result;
  rejectsLiteralValidation?: boolean;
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
      name: 'custom scalar rejects a literal during validation and unvalidated execution',
      source: `{ rejected: echo(value: ${count}) marker }`,
      expected: { data: { rejected: null, marker: text }, errors: [{ path: ['rejected'] }] },
      rejectsLiteralValidation: true,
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

export const inputSeeds = [0x918a5c, 0x918a5d, 0x918a5e, 0x918a5f];

export function inputFixture(seed: number) {
  const scalars: ExecutionRequest['scalars'] = new Map([['Token', {
    coerceInput,
    coerceLiteral: node => coerceLiteral(fromNativeNode(node)),
    coerceResult: coerceOutput,
  }]]);
  const { text, cases } = makeInputCases(seed);
  const items = [{ from: 'resolver', text }, 'invalid'];
  const root = { items, requiredItems: items, marker: text };
  const echo = (_parent: unknown, args: Readonly<Record<string, unknown>>) =>
    Object.hasOwn(args, 'value') ? args.value : { from: 'omitted', text };
  const inspect = (_parent: unknown, args: Readonly<Record<string, unknown>>) => JSON.stringify(args.choice);
  return { cases, root, scalars, echo, inspect };
}
