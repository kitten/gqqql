import { Kind } from '@gqqql/ast';
import { formatError } from '@gqqql/errors';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { Break, Next, Skip } from '@gqqql/visitor';
import { expect, it } from 'vitest';
import {
  singletonListVariableUsages, specifiedRules, strictVariableUsages, validate, type ValidationRule,
} from './index';

const schema = schemaFromSDL(parseSchema(
  'type Query { value(arg: Int!): Int items(list: [Int]): Int item: Item } type Item { id: ID name: String }',
));

it('preserves each rule’s diagnostic multiset under composition', () => {
  const document = parse('query A($v: String) { item { id missing } value(arg: $v) } fragment Unused on Item { name }');
  const rules = Object.values(specifiedRules);
  const sorted = (errors: readonly unknown[]) => errors.map(error => JSON.stringify(error)).sort();
  expect(sorted(validate(schema, document))).toEqual(sorted(rules.flatMap(rule => validate(schema, document, { rules: [rule] }))));
});

it('keeps custom skip and break local while maintaining schema context', () => {
  const document = parse('{ item { missing id } value(arg: "bad") }');
  const seen: string[] = [];
  const tracker: ValidationRule = () => ({
    enter(node) {
      if (node.kind === Kind.Field) {
        seen.push(node.name);
        return node.name === 'item' ? Skip : Break;
      }
      return Next;
    },
  });
  const errors = validate(schema, document, { rules: [tracker, specifiedRules.fieldSelections, specifiedRules.valuesOfCorrectType] });
  expect(seen).toEqual(['item', 'value']);
  expect(errors.map(formatError)).toEqual([
    { message: 'Field missing is not defined on Item.', extensions: { coordinate: 'Item' } },
    { message: 'Literal cannot be coerced to its input type.', extensions: { coordinate: 'Query.value(arg:)' } },
  ]);
});

it('bounds diagnostics and leaves later validation calls independent', () => {
  const document = parse('{ missing first last }');
  expect(validate(schema, document, { maxErrors: 1 })).toHaveLength(1);
  expect(validate(schema, document, { maxErrors: 0 })).toHaveLength(0);
  expect(validate(schema, document)).toHaveLength(3);
});

it('checks transitive variable usages separately for each operation', () => {
  const document = parse('query A($v: Int!) { ...Outer } query B($v: String) { ...Outer } ' +
    'fragment Outer on Query { ...Inner } fragment Inner on Query { value(arg: $v) }');
  expect(validate(schema, document).map(formatError)).toEqual([
    { message: 'Variable $v is not compatible with its input position.', extensions: { coordinate: 'Query.value(arg:)' } },
  ]);
});

it('keeps strict and singleton variable rules opt-in', () => {
  const withDefault = parse('query Q($v: Int = 1) { value(arg: $v) }');
  const list = parse('query Q($v: Int) { items(list: $v) }');
  expect(validate(schema, withDefault)).toHaveLength(0);
  expect(validate(schema, withDefault, { rules: [strictVariableUsages] })).toHaveLength(1);
  expect(validate(schema, list)).toHaveLength(1);
  expect(validate(schema, list, { rules: [singletonListVariableUsages] })).toHaveLength(0);
});

it('keeps routed default diagnostics in the composed visitor order', () => {
  const document = parse('query A($x: String, $x: Int) { item { name @missing id id: name missing } ' +
    'value(arg: $undefined) value(arg: "wrong") ...Absent } ' +
    'fragment Unused on Item { id }');
  const rules = Object.values(specifiedRules);
  const expected = validate(schema, document, { rules });
  expect(expected.length).toBeGreaterThan(8);
  expect(validate(schema, document)).toEqual(expected);
  for (const maxErrors of [1, 2, 5, 8]) {
    expect(validate(schema, document, { maxErrors })).toEqual(expected.slice(0, maxErrors));
  }
});
