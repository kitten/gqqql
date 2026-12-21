import { resolveFeatures } from '@gqqql/ast/internal';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { parse } from '@gqqql/query-parser';
import { profileSchemaFromSDL, rootType, schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test } from 'vitest';
import { policy } from './policy';
import { AdmissionPointer } from '../admission';
import { createContext } from '../context';
import { ruleCompletion } from '../integration';
import { validate } from '../internal';
import { specifiedRules, type ValidationRule } from '../index';

const schema = schemaFromSDL(parseSchema('type Query { value(n: Int): Int }'));

test('admission restores a definition’s own scope after unknown fields and conditions', () => {
  const root = rootType(schema, 'query')!;
  const options = policy();
  const value = {
    field: root.fieldMap.get('value')!,
    next: undefined,
    listDepth: 0,
    introspectionRoot: false,
    ordinary: options.proofDepth,
    introspection: options.proofDepth,
  };
  const scope = { type: root, fields: new Map([['value', value]]) };
  const admission = { ...options, scopes: new Map([[root, scope]]) };
  const operation = new AdmissionPointer(schema, admission, 'query');
  const fragment = new AdmissionPointer(schema, admission, { typeCondition: 'Query' });
  expect(operation.selectField('value')).toBe(value.field);
  expect(fragment.selectCondition('Missing')).toBeUndefined();
  expect(fragment.selectField('value')).toBeUndefined();
  expect(fragment.selected).toBeUndefined();
  expect(fragment.leave()).toBeUndefined();
  expect(fragment.leave()).toBe(root);
  expect(fragment.selectField('missing')).toBeUndefined();
  expect(fragment.leave()).toBe(root);
  expect(operation.selected).toBe(value);
  expect(operation.leave()).toBe(root);
  expect(fragment.selectField('value')).toBe(value.field);
});

test('admission shares ordered spread facts without changing bounded reference diagnostics', () => {
  for (const source of [
    'query Q { ...A ...A } fragment A on Query { value(n: $a) ...B ...Missing } fragment B on Query { other: value(n: $b) } fragment Unused on Query { value }',
    'query Q { ...A } fragment A on Query { ...B ...B } fragment B on Query { ...A value(n: $n) }',
    'query A { ...L } query B($a: Int) { ...R } query C { ...L } fragment L on Query { ...T } fragment R on Query { ...T } fragment T on Query { value(n: $a) }',
    'query Q($a: Int) { ...A ...A } query R { ...A } fragment A on Query { value(n: $a) }',
  ]) {
    const document = parse(source);
    for (const maxErrors of [1, 2, Infinity]) {
      expect(validate(schema, document, { maxErrors, admission: policy() })).toEqual(
        validate(schema, document, { maxErrors }),
      );
    }
  }
});

test('admission counts every repeated spread in the expanded selection budget', () => {
  const document = parse('{ ...A ...A } fragment A on Query { value }');
  expect(
    validate(schema, document, { rules: Object.values(specifiedRules), admission: policy(3) }),
  ).toEqual([]);
  expect(validate(schema, document, { admission: policy(4) })).toEqual([]);
  expect(validate(schema, document, { admission: policy(3) })).toEqual([
    {
      message: 'GraphQL document exceeds maxExpandedSelections.',
      extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
    },
  ]);
});

test('fragment-free admission does not allocate shared spread facts', () => {
  const { admission } = createContext(
    schema,
    parse('{ value }'),
    () => {},
    false,
    true,
    undefined,
    { admission: policy() },
  );
  expect(admission).toBeDefined();
  expect(admission?.summaries).toBeUndefined();
});

test('admission bounds list wrappers in variable definitions', () => {
  const lists = schemaFromSDL(
    parseSchema('scalar Any type Query { value(n: [[Int!]!]): Int any(input: Any): Int }'),
  );
  const rejected = [
    {
      message: 'GraphQL document exceeds maxVariableListDepth.',
      extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
    },
  ];
  const check = (source: string, maxVariableListDepth?: number) =>
    validate(lists, parse(source), { documentLimits: { maxVariableListDepth } });
  expect(check('query ($v: [[Int!]!]!) { value(n: $v) }', 2)).toEqual([]);
  expect(check('query ($v: [[Int!]!]!) { value(n: $v) }', 1)).toEqual(rejected);
  expect(check('query ($v: [[[Int]]]) { any(input: [$v]) }', 2)).toEqual(rejected);
  expect(check('query ($v: [[[Int]]]) { any(input: { key: $v }) }', 2)).toEqual(rejected);
  expect(check('query ($v: [[[Int]]]) { any(input: [$v]) }', 3)).toEqual([]);
  expect(check('query ($v: [[[Int]]]) { any(input: [$v]) }')).toEqual([]);
});

test('only reads the variable ceiling for outstanding standard validation', () => {
  const document = parse('query ($v: Int) { value(n: $v) }');
  const completion = { standard: false, rules: new WeakSet<ValidationRule>() };
  let reads = 0;
  const additionalRules: ValidationRule[] = [];
  const options = {
    [ruleCompletion]: completion,
    additionalRules,
    documentLimits: {
      get maxVariableListDepth() {
        reads++;
        return 1;
      },
    },
  };
  expect(validate(schema, document, options)).toEqual([]);
  expect(completion.standard).toBe(true);
  const rule = () => ({});
  additionalRules.push(rule);
  expect(validate(schema, document, options)).toEqual([]);
  expect(completion.rules.has(rule)).toBe(true);
  expect(reads).toBe(1);
});

test('groups a shared fragment once, independently of the comparison ceiling', () => {
  const operations = Array.from(
    { length: 512 },
    (_, i) => `query Q${i} { ...F${i} } fragment F${i} on Query { ...Tail }`,
  );
  const fields = Array.from({ length: 1024 }, (_, i) => `f${i}: value`);
  const document = parse(
    operations.join(' ') + ' fragment Tail on Query { ' + fields.join(' ') + ' }',
  );
  for (const admission of [undefined, policy(), policy(Infinity, 1)]) {
    expect(validate(schema, document, { admission })).toEqual([]);
  }
  expect(validate(schema, document, { rules: [specifiedRules.fieldSelectionMerging] })).toEqual([]);
});

test('an unrelated substitution does not recharge a fragment without variables', () => {
  const scoped = profileSchemaFromSDL(
    parseSchema('type Query { value(n: Int): Int }'),
    resolveFeatures({ fragmentArguments: true }),
  );
  const document = parseWithFragmentArguments(`
    { value ...F ...G(n: 1) }
    fragment F on Query { value value }
    fragment G($n: Int) on Query { other: value(n: $n) }
  `);
  expect(validate(scoped, document, { admission: policy(Infinity, 2) })).toMatchObject([
    { message: 'GraphQL document exceeds maxFieldMergeComparisons.' },
  ]);
  expect(validate(scoped, document, { admission: policy(Infinity, 3) })).toEqual([]);
});

test('does not re-charge one fragment for each distinct substitution', () => {
  const scoped = profileSchemaFromSDL(
    parseSchema('type Query { value(n: Int): Int }'),
    resolveFeatures({ fragmentArguments: true }),
  );
  const fields = Array.from({ length: 1024 }, (_, i) => `f${i}: value(n: $n)`);
  const tail = ' fragment Tail($n: Int) on Query { ' + fields.join(' ') + ' }';
  const operations = Array.from(
    { length: 512 },
    (_, i) => `query Q${i} { ...F${i} } fragment F${i} on Query { ...Tail(n: ${i}) }`,
  );
  const small = parseWithFragmentArguments(operations.slice(0, 2).join(' ') + tail);
  const large = parseWithFragmentArguments(operations.join(' ') + tail);
  for (const admission of [undefined, policy()]) {
    expect(validate(scoped, small, { admission })).toEqual([]);
    expect(validate(scoped, large, { admission })).toEqual([]);
  }
});

test('shares clean incremental mutation fragments across operations', () => {
  const scoped = profileSchemaFromSDL(
    parseSchema('type Query { value: Int } type Mutation { value: Int }'),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const mutations = Array.from({ length: 32 }, (_, i) => 'mutation M' + i + ' { ...F }');
  const document = parse(mutations.join('\n') + ' fragment F on Mutation { value }');
  const set = document.definitions.at(-1)!.selectionSet;
  const selections = set.selections;
  let reads = 0;
  Object.defineProperty(set, 'selections', { get: () => (reads++, selections) });
  expect(validate(scoped, document)).toEqual([]);
  expect(reads).toBeLessThan(mutations.length);
});

test('shares incremental fragment walks after operation and fragment errors', () => {
  const scoped = profileSchemaFromSDL(
    parseSchema('type Query { value: Int } type Subscription { t: Int }'),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const operations = Array.from(
    { length: 48 },
    (_, i) => 'subscription S' + i + ' { ...A @defer }',
  );
  const document = parse(operations.join(' ') + ' fragment A on Subscription { ... @defer { t } }');
  const set = document.definitions.at(-1)!.selectionSet;
  const selections = set.selections;
  let reads = 0;
  Object.defineProperty(set, 'selections', { get: () => (reads++, selections) });
  const error = {
    message: 'Directive @defer cannot be used on a mutation or subscription root selection.',
  };
  expect(validate(scoped, document)).toEqual(operations.flatMap(() => [error, error]));
  expect(reads).toBeLessThan(operations.length);
});

test('distinguishes guarded and unconditional visits to incremental fragment directives', () => {
  const scoped = profileSchemaFromSDL(
    parseSchema('type Query { value: Int } type Subscription { t: Query }'),
    resolveFeatures({ incrementalDelivery: true }),
  );
  const document = parse(`
    subscription Guarded { t { ...F @skip(if: true) } }
    subscription Both { t { ...F ...F @skip(if: true) } }
    subscription Plain { t { ...F } }
    fragment F on Query { ... @defer { value } }
  `);
  const error = { message: 'Directive @defer must be disabled in a subscription.' };
  expect(validate(scoped, document)).toEqual([error, error]);
  expect(validate(scoped, document, { maxErrors: 1 })).toEqual([error]);
});

test('refusing a recursive substitution publishes no rule completion', () => {
  const scoped = profileSchemaFromSDL(
    parseSchema('type Query { value(n: Int): Int }'),
    resolveFeatures({ fragmentArguments: true }),
  );
  const document = parseWithFragmentArguments(`
    fragment A($n: Int) on Query { value(n: $n) ...A(n: 2) }
    query { value }
  `);
  const completion = { standard: false, rules: new WeakSet<ValidationRule>() };
  const extra: ValidationRule = () => ({});
  expect(
    validate(scoped, document, { [ruleCompletion]: completion, additionalRules: [extra] }),
  ).toEqual([{ message: 'Validation aborted.' }]);
  expect(completion.standard).toBe(false);
  expect(completion.rules.has(extra)).toBe(false);
});
