// @ref LLP 0004#tests-that-are-not-model-checking
import { execute } from '@gqqql/execution';
import { print } from '@gqqql/printer';
import { parse, parseSchemaCoordinate } from '@gqqql/query-parser';
import { resolveCoordinate, schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { expect, test } from 'vitest';

function generator(seed) {
  let state = seed;
  return max => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 8) % max;
  };
}

function fixture(seed) {
  const next = generator(seed);
  const depth = 2 + next(3);
  const levels = Array.from({ length: depth }, (_, index) => ({
    name: 'Layer' + index,
    required: next(2) === 1,
    childRequired: next(2) === 1,
    itemRequired: next(2) === 1,
  }));
  const label = next(2) === 1;
  const add = next(20);
  const broken = next(2) === 1;
  let leftmost = true;
  const errors = [];
  const sdl = ['type Query { forest: [Layer0]! }'];
  for (let index = 0; index < depth; index++) {
    const level = levels[index];
    const child = index < depth - 1
      ? ' children: [' + levels[index + 1].name + (level.itemRequired ? '!' : '') + ']' +
        (level.childRequired ? '!' : '')
      : '';
    sdl.push('type ' + level.name + ' { value(add: Int!): Int' + (level.required ? '!' : '') + ' label: String!' + child + ' }');
  }
  let selection = '';
  for (let i = depth - 1; i >= 0; i--) {
    selection = 'alias: value(add: $add) label @include(if: $label)' +
      (selection ? ' branch: children { ' + selection + ' }' : '');
  }
  const source = 'query Read($add: Int!, $label: Boolean!) { forest { ...Entries } } ' +
    'fragment Entries on Layer0 { ' + selection + ' }';

  function node(index, path) {
    const level = levels[index];
    const failed = broken && leftmost && index === depth - 1;
    if (index === depth - 1) leftmost = false;
    const value = failed ? null : next(1000);
    const root = { value, label: 'node ' + next(500) + ' 🌿' };
    let expected = { alias: value == null ? null : value + add };
    if (label) expected.label = root.label;
    if (failed && level.required) {
      errors.push({
        path: [...path, 'alias'],
        coordinate: level.name + '.value',
      });
      expected = null;
    }
    if (index < depth - 1) {
      const children = Array.from({ length: 1 + next(3) }, (_, slot) => node(index + 1, [...path, 'branch', slot]));
      root.children = children.map(child => child.root);
      const values = children.map(child => child.expected);
      const result = level.itemRequired && values.includes(null) ? null : values;
      if (expected) {
        if (result === null && level.childRequired) expected = null;
        else expected.branch = result;
      }
    }
    return { root, expected };
  }

  const forest = Array.from({ length: 3 + next(6) }, (_, index) => node(0, ['forest', index]));
  const read = (parent, args) => parent.value == null ? null : parent.value + args.add;
  return {
    levels, sdl: sdl.join('\n'), source, errors,
    variables: { add, label },
    root: { forest: forest.map(node => node.root) },
    expected: { forest: forest.map(node => node.expected) },
    resolvers: Object.fromEntries(levels.map(level => [level.name + '.value', async (parent, args) => read(parent, args)])),
    batchResolvers: Object.fromEntries(levels.map(level => [
      level.name + '.value', async (field, parents) => parents.map(parent => read(parent, field.args)),
    ])),
  };
}

test.each(Array.from({ length: 80 }, (_, index) => index * 3571 + 131))(
  'generated schema, document and execution agree with expected data (seed %i)',
  async seed => {
    const f = fixture(seed);
    const schemaDocument = parseSchema(f.sdl);
    expect(parseSchema(print(schemaDocument))).toEqual(schemaDocument);
    const schema = schemaFromSDL(schemaDocument);
    expect(validateSchema(schema)).toEqual([]);
    const duplicated = schemaFromSDL(parseSchemaExtension(f.sdl + '\nextend type Layer0 { label: String! }'));
    expect(validateSchema(duplicated)).not.toEqual([]);
    for (const { name } of f.levels) {
      expect(resolveCoordinate(schema, parseSchemaCoordinate(name + '.value(add:)'))).not.toBeNull();
    }

    const document = parse(f.source);
    expect(parse(print(document))).toEqual(document);
    expect(validate(schema, document)).toEqual([]);
    expect(validate(schema, parse(f.source.replace('...Entries', 'missingField ...Entries')))).not.toEqual([]);
    const request = { schema, document, root: f.root, variables: f.variables };
    const scalar = await execute({ ...request, resolvers: f.resolvers });
    const batch = await execute({ ...request, batchResolvers: f.batchResolvers });
    expect(scalar).toEqual(batch);
    expect(JSON.stringify(scalar.data)).toBe(JSON.stringify(f.expected));
    expect((scalar.errors ?? []).map(error => ({ path: error.path, coordinate: error.extensions?.coordinate })))
      .toEqual(f.errors);
  },
);
