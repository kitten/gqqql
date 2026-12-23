// @ref LLP 0004#typescript-outputs
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Kind } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { parseSchemaCoordinate } from '@gqqql/query-parser';

const fixtures = [
  ['query', '{ item }'],
  [
    'query',
    'query Q($xs: [Int!]! = [1]) { alias: item(xs: $xs) @d { ...F } } fragment F on Item { ... on Item { id } }',
  ],
  ['query', '{ item(input: { values: [1 -2.5 true null ENUM "text" """block"""] }) }'],
  [
    'schema',
    'schema { query: Query } scalar Key interface Node { id: Key! } type Query implements Node { id: Key! } union Result = Query',
  ],
  [
    'schema',
    'enum Choice { YES NO } input Args { flag: Boolean = false } directive @d(input: Args) on FIELD',
  ],
  ...['Query', 'Query.item', 'Query.item(id:)', '@d', '@d(input:)'].map(text => [
    'coordinate',
    text,
  ]),
];

// @ref LLP 0003#ast-shape
export function syntaxProperties({ api, property, shapes: fieldsByKind }) {
  const names = new Map(Object.entries(Kind).map(([name, kind]) => [kind, name]));
  const shapes = new Map();
  for (const [kind, fields] of fieldsByKind) {
    assert.ok(names.has(kind), 'Unknown syntax tag ' + kind);
    shapes.set(kind, { name: names.get(kind), fields });
  }
  assert.equal(shapes.size, names.size, 'Missing node variants');
  const parse = { query: api.parse, schema: api.parseSchema, coordinate: parseSchemaCoordinate };
  property({
    name: 'native syntax records',
    states: ['round trip', ...Array.from(shapes.values(), shape => shape.name)],
    examples: fixtures.map(fixture => ({ fixture, space: ' ', suffix: 0 })),
    arbitrary: fc.record({
      fixture: fc.constantFrom(...fixtures),
      space: fc.constantFrom(' ', '\n', '\t', ',', ' # ignored\n'),
      suffix: fc.nat(1000),
    }),
    predicate({ fixture: [mode, text], space, suffix }, observe) {
      const source = text.replaceAll(' ', space).replaceAll('item', 'item' + suffix);
      const root = parse[mode](source);
      checkNode(root, shapes, observe);
      const printed = print(root);
      observe('round trip', printed);
      assert.deepEqual(parse[mode](printed), root);
    },
  });
}

function checkNode(node, shapes, observe) {
  const shape = shapes.get(node?.kind);
  assert.ok(shape, 'Unknown node kind ' + node?.kind);
  const keys = Object.keys(node);
  observe(shape.name, keys);
  assert.equal(keys.length, shape.fields.length, shape.name);
  for (const { key, nullable, list } of shape.fields) {
    const label = shape.name + '.' + key;
    assert.ok(Object.hasOwn(node, key), label);
    const value = node[key];
    if (nullable && value === null) continue;
    assert.ok(value != null, label);
    assert.equal(Array.isArray(value), list, label);
    if (list) {
      for (const item of value) {
        assert.ok(item != null, label);
        if (typeof item === 'object') checkNode(item, shapes, observe);
      }
    } else if (typeof value === 'object') checkNode(value, shapes, observe);
  }
}
