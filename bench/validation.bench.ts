// @ref LLP 0008#empty-reference-inputs-at-document-exit
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { specifiedRules, validate } from '@gqqql/validation';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';
import { catalogSchema } from './validation-fixture.js';

const schema = schemaFromSDL(parseSchema('type Query { value(n: Int): Int }'));
const unusedOnly = { rules: [specifiedRules.fragmentsMustBeUsed] };

function fragmentDocument(operations: number, heads: number, tail: number, variable: boolean) {
  const definitions: string[] = [];
  const spreads = Array.from({ length: heads }, (_, index) => '...H' + index).join(' ');
  for (let i = 0; i < operations; i++) {
    definitions.push('query Q' + i + (variable ? '($n: Int)' : '') + ' { ' + spreads + ' }');
  }
  for (let i = 0; i < heads; i++) definitions.push('fragment H' + i + ' on Query { ...T0 }');
  const leaf = variable ? 'value(n: $n)' : 'value';
  for (let i = 0; i < tail; i++) {
    const selection = i + 1 < tail ? '...T' + (i + 1) : leaf;
    definitions.push('fragment T' + i + ' on Query { ' + selection + ' }');
  }
  return parse(definitions.join('\n'));
}

for (const [operations, heads, tail] of [[1, 1, 1], [64, 1, 128], [64, 2, 128]] as const) {
  for (const variable of [false, true]) {
    const document = fragmentDocument(operations, heads, tail, variable);
    const label = operations + ' operations, ' + heads + ' heads, tail ' + tail +
      (variable ? ', shared variable' : ', no variables');
    describe('validate fragment reachability: ' + label, () => {
      for (const [name, options] of [['all rules', undefined], ['unused fragments only', unusedOnly]] as const) {
        expect(validate(schema, document, options)).toEqual([]);
        bench(name, () => { validate(schema, document, options); }, matrixOptions);
      }
    });
  }
}

describe('validate a variable and six interface fields', () => {
  const catalog = catalogSchema();
  const document = parse('query Q($n: Int!) { items { f0(a: $n) f1 f2 f3 f4 f5 } }');
  const { argumentNames, fieldSelections, allVariablesUsed } = specifiedRules;
  for (const [label, options] of [
    ['default rules', undefined],
    ['explicit specified rules', { rules: Object.values(specifiedRules) }],
    ['field selections only', { rules: [fieldSelections] }],
    ['argument, field and variable rules', { rules: [argumentNames, fieldSelections, allVariablesUsed] }],
  ] as const) {
    expect(validate(catalog, document, options)).toEqual([]);
    bench(label, () => { validate(catalog, document, options); }, matrixOptions);
  }
});

describe('validate wide arguments and leaf selections', () => {
  const names = Array.from({ length: 128 }, (_, i) => 'n' + i);
  const fields = names.map(name => name + ':value').join(' ');
  const wide = schemaFromSDL(parseSchema('type Query { row: Row value: Int f(' +
    names.map(name => name + ':Int!').join(' ') + '): Int } type Row { value: Int }'));
  for (const [label, source] of [
    ['required arguments', '{f(' + names.map(name => name + ':1').join(' ') + ')}'],
    ['distinct leaves beside a spread', '{row{' + fields + '} ...F} fragment F on Query {value}'],
  ]) {
    const document = parse(source);
    expect(validate(wide, document)).toEqual([]);
    bench(label, () => { validate(wide, document); }, matrixOptions);
  }
});

describe('shim completed rule reuse', () => {
  const schema = shim.buildSchema('type Query { value: Int }');
  const document = shim.parse('{' + Array.from({ length: 256 }, (_, i) => 'f' + i + ':value').join(' ') + '}');
  for (const [label, rules] of [
    ['standard', shim.specifiedRules],
    ['copied', [...shim.specifiedRules]],
    ['extended', [...shim.specifiedRules, () => ({})]],
  ] as const) {
    expect(shim.validate(schema, document, rules)).toEqual([]);
    bench(label, () => { shim.validate(schema, document, rules); }, matrixOptions);
  }
});
