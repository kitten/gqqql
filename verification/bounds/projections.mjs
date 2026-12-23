// @ref LLP 0004#generated-projections
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as shim from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';

const scalar = {
  Int: n => n,
  Float: n => n + 0.5,
  Boolean: n => n % 2 === 0,
  String: n => 'row ' + n + ' 🌿',
  ID: n => n,
  Color: n => (n % 2 ? 'RED' : 'BLUE'),
};
const shapes = matrix({
  type: Object.keys(scalar),
  list: [false, true],
  spread: ['direct', 'inline', 'named'],
});

function projection({ shape: { type, list, spread }, width, number, promised }) {
  const valueType = list ? '[' + type + '!]' : type;
  const sdl = `
    enum Color { RED BLUE }
    input Filter { value: ${valueType}! }
    type Row { id: ID! echo(filter: Filter!): ${valueType}! }
    type Query { rows: [Row!]! }
  `;
  const alias = 'result' + width;
  const field = alias + ': echo(filter: $filter) @include(if: $enabled)';
  const selection = {
    direct: field,
    inline: '... on Row { ' + field + ' }',
    named: '...Values',
  };
  const query =
    'query Read($filter: Filter!, $enabled: Boolean! = true) { rows { id ' +
    selection[spread] +
    ' } }' +
    (spread === 'named' ? ' fragment Values on Row { ' + field + ' }' : '');
  const rows = Array.from({ length: width }, (_, id) => ({ id }));
  const calls = [];
  function echo(row, { filter }) {
    calls.push({ id: row.id, value: filter.value });
    return promised ? Promise.resolve(filter.value) : filter.value;
  }
  function input(offset) {
    return scalar[type](number + offset);
  }
  function coerce(value) {
    return type === 'ID' ? String(value) : value;
  }
  // NOTE(@kitten): Offset zero exercises singleton coercion before sending an explicit list.
  function scenario(offset, enabled) {
    const value = list && offset ? [input(offset), input(offset + 1)] : input(offset);
    const expected = list ? [value].flat().map(coerce) : coerce(value);
    return {
      variables: { filter: { value }, ...(enabled ? {} : { enabled }) },
      calls: enabled ? rows.map(({ id }) => ({ id, value: expected })) : [],
      data: {
        rows: rows.map(({ id }) => ({ id: String(id), ...(enabled && { [alias]: expected }) })),
      },
    };
  }
  return { sdl, query, root: { rows }, echo, calls, scenario };
}

// @ref LLP 0009#operation-recipes
function prepare(api, surface, { sdl, query, root, echo }) {
  if (surface === 'shim') {
    const schema = shim.buildSchema(sdl);
    const document = shim.parse(query);
    schema.getType('Row').getFields().echo.resolve = echo;
    assert.deepEqual(shim.validate(schema, document), []);
    return variableValues => shim.execute({ schema, document, rootValue: root, variableValues });
  }
  const schema = api.schemaFromSDL(sdl);
  const document = api.parse(query);
  assert.deepEqual(api.validate(schema, document), []);
  const resolvers = { 'Row.echo': echo };
  if (surface === 'native')
    return variables => api.execute({ schema, document, root, variables, resolvers });
  const runner = api.createRunner({ schema, root, plainResolvers: resolvers });
  return async variables => (await runner.run({ query, variables })).result;
}

// @ref LLP 0011#variable-and-argument-adaptation
// @ref LLP 0016#decoded-operations
export function projectionProperties({ api, property }) {
  for (const surface of ['native', 'decoded', 'shim']) {
    property({
      name: 'generated ' + surface + ' projection',
      states: ['cold', 'excluded', 'invalid', 'warm'],
      examples: shapes.examples.map((shape, i) => ({
        shape,
        width: i % 2 ? 3 : 1,
        number: i,
        promised: i % 2 === 0,
      })),
      arbitrary: fc.record({
        shape: shapes.arbitrary,
        width: fc.integer({ min: 1, max: 12 }),
        number: fc.integer({ min: -1000, max: 1000 }),
        promised: fc.boolean(),
      }),
      axes: ({ shape: { type, list, spread }, width, promised }) => ({
        type,
        list,
        spread,
        width: width <= 1 ? 'one' : width <= 4 ? 'small' : 'wide',
        promised,
      }),
      async predicate(input, observe) {
        const fixture = projection(input);
        const run = prepare(api, surface, fixture);
        async function success(stage, scenario) {
          fixture.calls.length = 0;
          const result = await run(scenario.variables);
          observe(stage, { calls: fixture.calls.length, errors: result.errors?.length });
          assert.equal(result.errors, undefined);
          assert.deepEqual(
            fixture.calls.toSorted((a, b) => a.id - b.id),
            scenario.calls,
          );
          assert.deepEqual(JSON.parse(JSON.stringify(result.data)), scenario.data);
        }
        await success('cold', fixture.scenario(0, true));
        await success('excluded', fixture.scenario(1, false));
        fixture.calls.length = 0;
        const invalid = await run({ filter: { value: null } });
        observe('invalid', invalid.errors?.length);
        assert.ok(invalid.errors?.length);
        assert.equal(invalid.data, undefined);
        assert.deepEqual(fixture.calls, []);
        await success('warm', fixture.scenario(2, true));
      },
    });
  }
}
