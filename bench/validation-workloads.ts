import assert from 'node:assert/strict';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { specifiedRules, validate } from '@gqqql/validation';

const items = Array.from({ length: 64 }, (_, index) => 'f' + index);

export const validationFixtures = [
  { name: 'wide', source: '{ ' + items.join(' ') + ' }' },
  { name: 'deep', source: '{ item ' + '{ child '.repeat(64) + '{ id }' + '}'.repeat(65) },
  {
    name: 'invalid selections',
    source: '{ ' + items.map(name => name + ': missing').join(' ') + ' }',
    expectedErrors: 64,
  },
  {
    name: 'directives and input objects',
    source: '{ item { ' + items.map(name => name +
      ': title(filter: { active: true }) @include(if: true)').join(' ') + ' } }',
  },
  {
    name: 'overlapping fragments',
    source: '{ ' + items.map(name => name + ': item { ...First ...Second }').join(' ') + ' }' +
      'fragment First on Item { id child { id title } } fragment Second on Item { id child { title id } }',
  },
  {
    name: 'variables across fragments',
    source: 'query Values(' + items.map(name => '$' + name + ': Int!').join(', ') + ') { item { ...Values } }' +
      'fragment Values on Item { ' + items.map(name => name + ': title(limit: $' + name + ')').join(' ') + ' }',
  },
];

export function validationSchema() {
  const fields = items.map(name => name + ': ID').join(' ');
  const schema = schemaFromSDL(parseSchema(`
    type Query { item: Item ${fields} }
    type Item { id: ID title(limit: Int, filter: Filter): String child: Item }
    input Filter { active: Boolean }
  `));
  assert.deepEqual(validateSchema(schema), []);
  return schema;
}

export function validationCases() {
  const schema = validationSchema();
  return validationFixtures.map(({ name, source, expectedErrors = 0 }) => {
    const document = parse(source);
    const cases = [{ name: 'all rules', run: () => validate(schema, document) }];
    if (name === 'overlapping fragments') {
      const rules = [specifiedRules.fieldSelectionMerging];
      cases.push({ name: 'field merging', run: () => validate(schema, document, { rules }) });
    }
    for (const { run } of cases) {
      const errors = run();
      assert.equal(errors.length, expectedErrors, name);
      assert.deepEqual(run(), errors, name);
    }
    return { workload: name, cases };
  });
}
