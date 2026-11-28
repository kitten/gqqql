import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const sdl = `
  input Filter { offset: Int! active: Boolean = true }
  type Query { rows(filter: Filter!): [Row!]! }
  type Row { id: ID! name: String! }
`;
const variants = [
  ['default', {}],
  ['all off', { experimentalFragmentArguments: false, oneOf: false, incrementalDelivery: false }],
  ['all on', { experimentalFragmentArguments: true, oneOf: true, incrementalDelivery: true }],
];
const otherVariants = [
  ['fragment arguments only', { experimentalFragmentArguments: true, oneOf: false }],
  ['incremental delivery only', { oneOf: false, incrementalDelivery: true }],
  ['fragment arguments and OneOf', { experimentalFragmentArguments: true }],
  ['OneOf and incremental delivery', { incrementalDelivery: true }],
  ['fragment arguments and incremental delivery', { experimentalFragmentArguments: true, oneOf: false, incrementalDelivery: true }],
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
  const reference = process.env.GQQQL_FEATURE_PROFILE_REFERENCE;
  let profiles;
  if (reference) {
    const root = pathToFileURL(reference + '/');
    const [runtime, values] = await Promise.all([
      import(new URL('packages/runtime/dist/index.js', root)),
      import(new URL('packages/values/dist/index.js', root)),
    ]);
    const baselineOption = 'experimentalFragmentArguments' in runtime.createGraphQL().features
      ? 'experimentalFragmentArguments' : 'fragmentArguments';
    profiles = [...variants, ...otherVariants].flatMap(([name, features]) => [
      ['baseline ' + name, {
        ...runtime.createGraphQL({ features: { ...features, [baselineOption]: features.experimentalFragmentArguments } }),
        compileVariableCoercion: values.compileVariableCoercion,
      }],
      [name, { ...createGraphQL({ features }), compileVariableCoercion }],
    ]);
  } else {
    profiles = variants.map(([name, features]) => [name, { ...createGraphQL({ features }), compileVariableCoercion }]);
  }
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
    const ordinaryInput = api.features?.oneOf === false;
    const choiceSchema = api.schemaFromSDL(
      'input Choice ' + (ordinaryInput ? '' : '@oneOf ') +
      '{ number: Int text: String } type Query { select(choice: Choice): Int }',
    );
    const choiceDocument = api.parse('query($choice: Choice) { select(choice: $choice) }');
    const choice = api.compileVariableCoercion(choiceSchema, choiceDocument.definitions[0].variables);
    const choiceValue = { choice: { number: 3 } };
    add('single input choice', name, () => choice.coerce(choiceValue), { ok: true, value: choiceValue });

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

  const source = 'query($filter: Filter!) { rows(filter: $filter) { ...R(names: true) } } fragment R($names: Boolean!) on Row { id name @include(if: $names) }';
  const fragmentProfiles = reference
    ? profiles.filter(([, api]) => api.features?.experimentalFragmentArguments ?? api.features?.fragmentArguments) :
    [['enabled construct', createGraphQL({ features: { experimentalFragmentArguments: true } })]];
  for (const [name, fragment] of fragmentProfiles) {
    const schema = fragment.schemaFromSDL(sdl);
    add('fragment arguments pipeline 250', name, () => {
      const document = fragment.parse(source);
      assert.equal(fragment.validate(schema, document).length, 0);
      return JSON.stringify(fragment.execute({ schema, document, root: { rows }, variables }));
    }, JSON.stringify({ data: { rows } }));
  }

  for (const [workload, cases] of fixtures) yield { phase: 'feature-profiles', workload, cases };

  const local = await import('./incremental-workloads.ts');
  const staged = [['enabled', local.incrementalCases()]];
  if (reference || baseline) {
    const path = new URL('bench/incremental-workloads.ts', pathToFileURL((reference ?? baseline) + '/'));
    const base = await import(path);
    staged.unshift(['pre-profile', base.incrementalCases()]);
  }
  const paired = new Map();
  for (const [name, workloads] of staged) {
    for (const { workload, cases, collect, expected } of workloads) {
      assert.deepEqual(await collect(), expected);
      let runs = paired.get(workload);
      if (!runs) paired.set(workload, runs = []);
      runs.push({ ...cases.find(item => item.name === 'consume stages'), name });
    }
  }
  for (const [workload, cases] of paired) {
    yield { phase: 'feature-profiles', workload: 'staged ' + workload, cases };
  }
}
