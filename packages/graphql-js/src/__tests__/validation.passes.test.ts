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
