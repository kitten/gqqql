// @ref LLP 0008#empty-reference-inputs-at-document-exit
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
