import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { bench, describe } from 'vitest';
import { specifiedRules, validate } from '@gqqql/validation';
import { matrixOptions } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema('type Query { node: Node } type Node { id: ID name: String child: Node }'));
const fragments = Array.from({ length: 20 }, (_, index) =>
  'fragment F' + index + ' on Node { child { id name } ' +
  (index === 0 ? '' : '...F' + (index - 1)) + ' }',
);
const document = parse('query Q { node { ...F19 ...F18 child { id } } }\n' + fragments.join('\n'));
const mergingOnly = { rules: [specifiedRules.fieldSelectionMerging] };

if (validate(schema, document).length) throw new Error('Expected a valid field merging benchmark fixture.');

describe('validate shared fragment selections', () => {
  bench('all spec rules', () => { validate(schema, document); }, matrixOptions);
  bench('field selection merging', () => { validate(schema, document, mergingOnly); }, matrixOptions);
});
