import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const sdl = `
  input Filter { offset: Int! active: Boolean = true }
  type Query { rows(filter: Filter!): [Row!]! }
  type Row { id: ID! name: String! }
`;
const variants = [
  ['default', {}],
  ['all off', { fragmentArguments: false, oneOf: false, incrementalDelivery: false }],
  ['all on', { fragmentArguments: true, oneOf: true, incrementalDelivery: true }],
];
const rows = Array.from({ length: 250 }, (_, index) => ({ id: String(index), name: 'Row ' + index }));
const variables = { filter: { offset: 0 }, names: true };
const query = 'query($filter: Filter!, $names: Boolean!) { rows(filter: $filter) { ...R } } fragment R on Row { id name @include(if: $names) }';

async function builtPhases(checkout) {
  const load = name => import(new URL('packages/' + name + '/dist/index.js', pathToFileURL(checkout + '/')));
  const [schema, sdl, parser, validation, execution, values] = await Promise.all(
    ['schema', 'schema-parser', 'query-parser', 'validation', 'execution', 'values'].map(load),
  );
  return {
    schemaFromSDL: source => schema.schemaFromSDL(sdl.parseSchema(source)),
    parse: parser.parse, validate: validation.validate, execute: execution.execute,
    compileVariableCoercion: values.compileVariableCoercion,
  };
}

export async function* featureProfileCases() {
  const { createGraphQL } = await import('@gqqql/runtime');
  const { compileVariableCoercion } = await import('@gqqql/values');
  const profiles = variants.map(([name, features]) => [name, {
    ...createGraphQL({ features }), compileVariableCoercion,
  }]);
  const baseline = process.env.GQQQL_PROFILE_BASELINE;
  if (baseline) profiles.unshift(['pre-profile', await builtPhases(baseline)]);
  const fixtures = new Map();
  function add(workload, name, run, expected) {
    assert.deepEqual(JSON.parse(JSON.stringify(run())), expected);
    let cases = fixtures.get(workload);
    if (!cases) fixtures.set(workload, cases = []);
    cases.push({ name, run });
  }

  for (const [name, api] of profiles) {
    const schema = api.schemaFromSDL(sdl);
    const document = api.parse(query);
    const coerced = api.compileVariableCoercion(schema, document.definitions[0].variables);
    add('cold schema construction', name, () => api.schemaFromSDL(sdl).roots.query, 'Query');
    add('catalog parse', name, () => api.parse(query).definitions.length, 2);
    add('catalog validate', name, () => api.validate(schema, document), []);
    add('catalog variables', name, () => coerced.coerce(variables), {
      ok: true, value: { filter: { offset: 0, active: true }, names: true },
    });

    for (const size of [1, rows.length]) {
      const selected = rows.slice(0, size);
      const root = { rows: selected };
      const result = { data: { rows: selected } };
      const prepared = { schema, document, root, variables };
      add('warm execution ' + size, name, () => api.execute(prepared), result);
      add('pipeline ' + size, name, () => {
        const document = api.parse(query);
        assert.equal(api.validate(schema, document).length, 0);
        return JSON.stringify(api.execute({ ...prepared, document }));
      }, JSON.stringify(result));
    }
  }

  const fragment = createGraphQL({ features: { fragmentArguments: true } });
  const schema = fragment.schemaFromSDL(sdl);
  const source = 'query($filter: Filter!) { rows(filter: $filter) { ...R(names: true) } } fragment R($names: Boolean!) on Row { id name @include(if: $names) }';
  add('fragment arguments pipeline 250', 'enabled construct', () => {
    const document = fragment.parse(source);
    assert.equal(fragment.validate(schema, document).length, 0);
    return JSON.stringify(fragment.execute({ schema, document, root: { rows }, variables }));
  }, JSON.stringify({ data: { rows } }));

  for (const [workload, cases] of fixtures) yield { phase: 'feature-profiles', workload, cases };
}
