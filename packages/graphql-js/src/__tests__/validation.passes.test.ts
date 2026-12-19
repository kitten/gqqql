import { expect, test } from 'vitest';
import { buildSchema, FieldsOnCorrectTypeRule, parse, validate } from '../index';
import { validationPasses } from '../language/conversion';

test('leaves fresh documents uncached under a zero limit', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = parse('{ value }');
  const passes = () => validationPasses(document, schema, false);
  expect(validate(schema, document, undefined, { maxErrors: 0 })).toEqual([]);
  expect(passes()).toBeUndefined();
  expect(validate(schema, document)).toEqual([]);
  expect(passes()?.has(FieldsOnCorrectTypeRule)).toBe(true);
});

test('rechecks failed native rules after a fresh specified pass', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = parse('{ missing }');
  expect(validate(schema, document, [FieldsOnCorrectTypeRule])).toHaveLength(1);
  expect(validationPasses(document, schema, false)).toBeUndefined();
  for (let run = 0; run < 2; run++) {
    expect(validate(schema, document).map(error => error.message)).toEqual([
      'Field missing is not defined on Query.',
    ]);
  }
});

test('partitions successful native checks by effective mode without caching nondefault custom visitors', () => {
  const schema = buildSchema('type Query { value:Int }');
  const document = parse('{ value }');
  for (const mode of [1, 2, 3, 0]) {
    const options = { hideSuggestions: !(mode & 1), allowEmptySelectionSets: !!(mode & 2) };
    const calls: boolean[][] = [];
    const rule: typeof FieldsOnCorrectTypeRule = context => {
      calls.push([context.hideSuggestions, context.allowEmptySelectionSets]);
      return {};
    };
    expect(
      validationPasses(document, schema, false, mode)?.has(FieldsOnCorrectTypeRule),
    ).toBeFalsy();
    expect(validate(schema, document, undefined, { ...options, maxErrors: 0 })).toEqual([]);
    expect(
      validationPasses(document, schema, false, mode)?.has(FieldsOnCorrectTypeRule),
    ).toBeFalsy();
    for (let i = 0; i < 2; i++) {
      expect(validate(schema, document, undefined, options)).toEqual([]);
      expect(validate(schema, document, [FieldsOnCorrectTypeRule, rule], options)).toEqual([]);
    }
    expect(validationPasses(document, schema, false, mode)?.has(FieldsOnCorrectTypeRule)).toBe(
      true,
    );
    expect(calls).toEqual(
      Array(mode ? 2 : 1).fill([options.hideSuggestions, options.allowEmptySelectionSets]),
    );
  }
});

test('does not allocate passes for nondefault custom-only checks', () => {
  const schema = buildSchema('type Query {value:Int}');
  const document = parse('{value}');
  expect(validate(schema, document, [() => ({})], { hideSuggestions: false })).toEqual([]);
  expect(validationPasses(document, schema, false)).toBeUndefined();
});
