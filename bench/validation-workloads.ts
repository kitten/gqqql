import assert from 'node:assert/strict';
import { parse } from '@gqqql/query-parser';
import { createRunner, type ValidationCache } from '@gqqql/runner';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { specifiedRules, validate } from '@gqqql/validation';
import * as graphql17 from 'graphql';
import * as graphql16 from 'graphql16';

const items = Array.from({ length: 64 }, (_, index) => 'f' + index);

const sharedFragmentOperations = items.map((_, index) =>
  'query Read' + index + '($limit: Int!) { item { ...Shared0 } }');
const sharedFragments = items.map((name, index) =>
  'fragment Shared' + index + ' on Item { ' + name + ': title(limit: $limit) ' +
  (index + 1 < items.length ? '...Shared' + (index + 1) : '') + ' }');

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
  {
    name: 'operations sharing fragments',
    source: [...sharedFragmentOperations, ...sharedFragments].join('\n'),
  },
];

const fields = items.map(name => name + ': ID').join(' ');
const sdl = `
    type Query { item: Item ${fields} }
    type Item { id: ID title(limit: Int, filter: Filter): String child: Item }
    input Filter { active: Boolean }
  `;

export function validationSchema() {
  const schema = schemaFromSDL(parseSchema(sdl));
  assert.deepEqual(validateSchema(schema), []);
  return schema;
}

export function validationCases() {
  const schema = validationSchema();
  const configured = { rules: Object.values(specifiedRules) };
  return validationFixtures.map(({ name, source, expectedErrors = 0 }) => {
    const document = parse(source);
    const cases = [
      { name: 'all rules', run: () => validate(schema, document) },
      { name: 'configured rules', run: () => validate(schema, document, configured) },
    ];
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

export function validationReferences() {
  const schema17 = graphql17.buildSchema(sdl);
  const schema16 = graphql16.buildSchema(sdl);
  return validationFixtures.map(({ name: workload, source, expectedErrors = 0 }) => {
    const document17 = graphql17.parse(source, { noLocation: true });
    const document16 = graphql16.parse(source, { noLocation: true });
    const cases = [
      { name: 'graphql-js 17', run: () => graphql17.validate(schema17, document17) },
      { name: 'graphql-js 16', run: () => graphql16.validate(schema16, document16) },
    ];
    for (const { run } of cases) assert.equal(run().length, expectedErrors, workload);
    return { workload, cases };
  });
}

export async function warmValidationRequest() {
  const schema = validationSchema();
  const parseCache = new Map<string, ReturnType<typeof parse>>();
  const validationCache: ValidationCache = new WeakMap();
  const cachedRunner = createRunner({ schema, parseCache, validationCache });
  const source = validationFixtures[0].source;
  const requestURL = 'http://localhost/graphql?' + new URLSearchParams({ query: source });
  const warm = await cachedRunner(new Request(requestURL));
  assert.equal(warm.status, 200);
  assert('data' in await warm.json());
  const [key, document] = parseCache.entries().next().value!;
  const profile = validationCache.get(schema)?.get(document)?.standard;
  assert.deepEqual(profile, []);

  const hit = await cachedRunner(new Request(requestURL));
  assert('data' in await hit.json());
  assert.equal(parseCache.get(key), document);
  assert.equal(validationCache.get(schema)?.get(document)?.standard, profile);

  return async () => {
    const response = await cachedRunner(new Request(requestURL));
    await response.arrayBuffer();
  };
}
