import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { specifiedRules, validate } from '@gqqql/validation';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema('type Query { item: Item } type Item { id: ID }'));
const mergingOnly = { rules: [specifiedRules.fieldSelectionMerging] };

for (const width of [4, 64]) {
  const fragments = Array.from({ length: width }, (_, index) =>
    'fragment F' + index + ' on Item { f' + index + ': id ' +
    (index < 2 ? '' : '...F' + (index - 2)) + ' }',
  );
  const selections = Array.from({ length: 4 }, (_, index) =>
    'item' + index + ': item { ...F' + (width - 1) + ' ...F' + (width - 2) + ' id }',
  );
  const document = parse('{ ' + selections.join(' ') + ' }\n' + fragments.join('\n'));

  expect(validate(schema, document)).toEqual([]);
  expect(validate(schema, document, mergingOnly)).toEqual([]);
  describe('merge traversal ' + width + ' fragments', () => {
    bench('field merging', () => { validate(schema, document, mergingOnly); }, matrixOptions);
    bench('all rules', () => { validate(schema, document); }, matrixOptions);
  });
}
