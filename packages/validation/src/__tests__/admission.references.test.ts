import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import type { AdmissionPolicy } from '../admission';
import { createContext } from '../context';
import { specifiedRules, validate } from '../index';

const schema = schemaFromSDL(parseSchema('type Query { value(n: Int): Int }'));
function policy(maxExpandedSelections = Infinity, maxVariableListDepth = Infinity): AdmissionPolicy {
  const depth = { maxDepth: Infinity, maxListDepth: Infinity, maxSelfReferences: Infinity };
  return {
    limits: { maxAliasesPerOperation: Infinity, maxDirectivesPerDocument: Infinity,
      maxDirectivesPerLocation: Infinity, maxQueryRootKeys: Infinity, maxMutationRootKeys: Infinity,
      maxExpandedSelections, maxFieldMergeComparisons: Infinity, maxVariableListDepth },
    denyIntrospection: false, proofDepth: depth, maxListWidth: 0,
    safeTokens: 0, safeNesting: 0, safeRootTokens: 0, scopes: new Map(),
  };
}

test('admission shares ordered spread facts without changing bounded reference diagnostics', () => {
  for (const source of [
    'query Q { ...A ...A } fragment A on Query { value(n: $a) ...B ...Missing } fragment B on Query { other: value(n: $b) } fragment Unused on Query { value }',
    'query Q { ...A } fragment A on Query { ...B ...B } fragment B on Query { ...A value(n: $n) }',
    'query Q($a: Int) { ...A ...A } query R { ...A } fragment A on Query { value(n: $a) }',
  ]) {
    const document = parse(source);
    for (const maxErrors of [1, 2, Infinity]) {
      expect(validate(schema, document, { maxErrors, admission: policy() }))
        .toEqual(validate(schema, document, { maxErrors }));
    }
  }
});

test('admission counts every repeated spread in the expanded selection budget', () => {
  const document = parse('{ ...A ...A } fragment A on Query { value }');
  expect(validate(schema, document, { rules: Object.values(specifiedRules), admission: policy(3) })).toEqual([]);
  expect(validate(schema, document, { admission: policy(4) })).toEqual([]);
  expect(validate(schema, document, { admission: policy(3) })).toEqual([{
    message: 'GraphQL document exceeds maxExpandedSelections.', extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
  }]);
});

test('fragment-free admission does not allocate shared spread facts', () => {
  const { admission } = createContext(schema, parse('{ value }'), () => {}, false, true,
    undefined, undefined, policy());
  expect(admission).toBeDefined();
  expect(admission?.summaries).toBeUndefined();
});

test('admission bounds list wrappers in variable definitions', () => {
  const lists = schemaFromSDL(parseSchema('scalar Any type Query { value(n: [[Int!]!]): Int any(input: Any): Int }'));
  const rejected = [{
    message: 'GraphQL document exceeds maxVariableListDepth.', extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
  }];
  for (const rules of [undefined, Object.values(specifiedRules)]) {
    const check = (source: string, limit?: number) =>
      validate(lists, parse(source), { rules, admission: limit === undefined ? undefined : policy(Infinity, limit) });
    expect(check('query ($v: [[Int!]!]!) { value(n: $v) }', 2)).toEqual([]);
    expect(check('query ($v: [[Int!]!]!) { value(n: $v) }', 1)).toEqual(rejected);
    expect(check('query ($v: [[[Int]]]) { any(input: [$v]) }', 2)).toEqual(rejected);
    expect(check('query ($v: [[[Int]]]) { any(input: { key: $v }) }', 2)).toEqual(rejected);
    expect(check('query ($v: [[[Int]]]) { any(input: [$v]) }', 3)).toEqual([]);
    expect(check('query ($v: [[[Int]]]) { any(input: [$v]) }')).toEqual([]);
  }
});
