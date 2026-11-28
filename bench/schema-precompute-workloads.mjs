import assert from 'node:assert/strict';
import { createGraphQL } from '@gqqql/runtime';
import { inputType } from '@gqqql/schema';

const variants = [
  ['all off', { experimentalFragmentArguments: false, oneOf: false, incrementalDelivery: false }],
  ['all on', { experimentalFragmentArguments: true, oneOf: true, incrementalDelivery: true }],
];
const indices = count => Array.from({ length: count }, (_, i) => i);
const diagnostic = (message, coordinate) => coordinate ? { message, coordinate } : { message };

export function* schemaPrecomputeCases() {
  for (const size of [4, 64]) {
    const defs = indices(size).flatMap(i => [
      'type A' + i + ' implements Left { id: Int! }',
      'type B' + i + ' implements Right { id: Int! }',
    ]);
    const sdl = [
      'interface Left { id: Int! } interface Right { id: Int! } interface Empty { id: Int! }',
      'type Query { node: Left empty: Empty item(filter: Filter): Int! }',
      'input Detail { code: Int! tags: [String!] }',
      'input Filter { detail: [Detail!]! limit: Int = 10 }',
      'directive @inspect(filter: Filter!) on FIELD',
      ...defs,
      'type Both implements Left & Right { id: Int! }',
    ].join('\n');
    const cases = new Map();
    for (const [name, features] of variants) {
      const api = createGraphQL({ features });
      const prepared = api.parseSchema(sdl);
      const build = () => api.schemaFromSDL(prepared);
      const schema = build();
      assert.deepEqual(api.validateSchema(schema), []);
      assert.equal(schema.possibleTypes.get('Left').length, size + 1);
      assert.equal(schema.possibleTypes.get('Right').at(-1).name, 'Both');
      const inputRef = schema.directives.get('inspect').arguments[0].type;
      const extended = api.extendSchema(schema, 'extend input Filter { extra: Boolean }');
      assert.equal(inputType(schema, inputRef).fieldMap.has('extra'), false);
      assert.equal(inputType(extended, inputRef).fieldMap.has('extra'), true);
      const count = size === 4 ? 5 : 56;
      const abstractQuery = '{' + indices(count).map(i => ' a' + i + ':node { ... on Right { id } }').join('') + '}';
      const inputQuery = '{' + indices(count).map(i =>
        ' a' + i + ':item(filter:{detail:{code:1}}) @inspect(filter:{detail:[{code:2,tags:["a","b"]}],limit:4})').join('') + '}';
      const json = JSON.stringify;
      const check = (source, expected) => assert.deepEqual(JSON.parse(json(api.validate(schema, api.parse(source)))), expected);
      check('{empty {... on Empty {id}}}', [diagnostic('Fragment on Empty cannot be spread in Empty.')]);
      check('{node {... on B0 {id}}}', [diagnostic('Fragment on B0 cannot be spread in Left.')]);
      check('{item @inspect(filter:{detail:{code:"bad"}})}', [
        diagnostic('Literal cannot be coerced to its input type.', 'Detail.code'),
      ]);
      check('{item @inspect(filter:{detail:{code:1,extra:2}})}', [
        diagnostic('Literal cannot be coerced to its input type.', 'Filter.detail'),
        diagnostic('Unknown input field extra.', 'Detail'),
      ]);
      const resolved = { node: { __typename: 'Both', id: 7 }, item: 9 };
      const bad = api.execute({ schema, document: api.parse('{node {id}}'), root: { node: { __typename: 'B0', id: 7 } } });
      assert.deepEqual(JSON.parse(json(bad)), { data: { node: null }, errors: [
        { message: 'Abstract type Left must resolve to one of its possible object types.', path: ['node'], extensions: { coordinate: 'Query.node' } },
      ] });
      function add(workload, run) {
        const key = (size === 4 ? 'small' : 'scale') + ' ' + workload;
        if (!cases.has(key)) cases.set(key, []);
        cases.get(key).push({ name, run });
      }
      add('cold build', build);
      for (const [kind, source, value] of [['abstract', abstractQuery, { id: 7 }], ['directive input', inputQuery, 9]]) {
        const document = api.parse(source);
        const validate = () => api.validate(schema, document);
        assert.deepEqual(validate(), []);
        const expected = json({ data: Object.fromEntries(indices(count).map(i => ['a' + i, value])) });
        const pipeline = () => {
          const fresh = api.parse(source);
          const errors = api.validate(schema, fresh);
          if (errors.length) throw new Error(json(errors));
          return json(api.execute({ schema, document: fresh, root: resolved }));
        };
        assert.equal(pipeline(), expected);
        add(kind + ' validate', validate);
        add(kind + ' request', pipeline);
      }
      assert.equal(schema.directives.has('defer'), features.incrementalDelivery);
    }
    for (const [workload, entries] of cases) yield { workload, cases: entries };
  }
}
