import { resolveFeatures } from '@gqqql/ast/internal';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import { specifiedRules, validate } from '../index';

const schema = profileSchemaFromSDL(
  parseSchema(`
  input Payload { numbers: [Int!] marker: Int }
  type Query { child: Query value(n: Int): Int data(input: Payload): Int }
`),
  resolveFeatures({ fragmentArguments: true }),
);
const mergeOnly = { rules: [specifiedRules.fieldSelectionMerging] };

interface InputCase {
  readonly name: string;
  readonly type: string;
  readonly field: string;
  readonly input: string;
  readonly equal: string;
  readonly different: string;
  readonly matchingVariables?: string;
  readonly conflictingVariables?: string;
}

const inputs: readonly InputCase[] = [
  {
    name: 'literal',
    type: 'Int',
    field: 'value(n: $input)',
    input: '11',
    equal: '11',
    different: '12',
  },
  {
    name: 'operation variable',
    type: 'Int',
    field: 'value(n: $input)',
    input: '$a',
    equal: '$a',
    different: '$b',
    matchingVariables: '($a: Int)',
    conflictingVariables: '($a: Int, $b: Int)',
  },
  {
    name: 'ordered list inside an unordered object',
    type: 'Payload',
    field: 'data(input: $input)',
    input: '{ numbers: [1, 2], marker: 3 }',
    equal: '{ marker: 3, numbers: [1, 2] }',
    different: '{ marker: 3, numbers: [2, 1] }',
  },
  {
    name: 'omitted default',
    type: 'Int = 11',
    field: 'value(n: $input)',
    input: '',
    equal: '',
    different: '11',
  },
];

function selection(depth: number, inner: string): string {
  for (let index = depth - 1; index >= 0; index--) inner = `key${index}: child { ${inner} }`;
  return inner;
}

function documentFor(
  input: InputCase,
  depth: number,
  forwardCount: number,
  reversed: boolean,
  matches: readonly boolean[],
): string {
  const entry = forwardCount ? 'Forward0' : 'Target';
  const spread = (value: string) => (value ? `...${entry}(input: ${value})` : `...${entry}`);
  const operations = matches.map((match, index) => {
    const variables = (match ? input.matchingVariables : input.conflictingVariables) ?? '';
    const branches = [`...Home(own: ${index})`, spread(match ? input.equal : input.different)];
    return `query Read${index}${variables} { ${(reversed ? branches.reverse() : branches).join(' ')} }`;
  });
  const forwards = Array.from({ length: forwardCount }, (_, index) => {
    const next = index + 1 === forwardCount ? 'Target' : `Forward${index + 1}`;
    return `fragment Forward${index}($input: ${input.type}) on Query { ...${next}(input: $input) }`;
  });
  return [
    ...operations,
    `fragment Home($own: Int) on Query { fromHome: value(n: $own) ${selection(depth, spread(input.input))} }`,
    `fragment Target($input: ${input.type}) on Query { ${input.field} ${selection(depth, input.field)} }`,
    ...forwards,
  ].join('\n');
}

const conflict = 'conflict because they have different arguments.';

test('a matching operation cannot hide a later conflict at the same two fragment sites', () => {
  const input = inputs[0];
  expect(
    validate(schema, parseWithFragmentArguments(documentFor(input, 1, 0, false, [true, true]))),
  ).toEqual([]);
  const source = documentFor(input, 1, 0, false, [true, false]);
  expect(validate(schema, parseWithFragmentArguments(source))).toEqual([
    {
      message: `Fields with response name "value" ${conflict}`,
      coordinate: 'Query.value',
    },
  ]);
});

test('merged fragment homes preserve a reconstructed binding through forwarding callers', () => {
  const input = inputs[2];
  expect(
    validate(schema, parseWithFragmentArguments(documentFor(input, 3, 2, true, [true]))),
  ).toEqual([]);
  const source = documentFor(input, 3, 2, true, [true, false]);
  expect(validate(schema, parseWithFragmentArguments(source))).toEqual([
    {
      message: `Fields with response name "data" ${conflict}`,
      coordinate: 'Query.data',
    },
  ]);
});

test('generated cross-home bindings agree with lexical invocation equality', () => {
  const orders = [[true], [false], [true, true], [true, false], [false, true]];
  for (const input of inputs)
    for (const depth of [1, 2, 4])
      for (const forwards of [0, 1, 3]) {
        for (const reversed of [false, true])
          for (const order of orders) {
            const source = documentFor(input, depth, forwards, reversed, order);
            const document = parseWithFragmentArguments(source);
            const valid = order.every(Boolean);
            expect(validate(schema, document, mergeOnly).length === 0, source).toBe(valid);
            const errors = validate(schema, document);
            if (valid) expect(errors, source).toEqual([]);
            else
              expect(errors, source).toEqual([
                {
                  message: expect.stringContaining(conflict),
                  coordinate: input.field.startsWith('data(') ? 'Query.data' : 'Query.value',
                },
              ]);
          }
      }
});
