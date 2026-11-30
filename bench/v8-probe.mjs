import assert from 'node:assert/strict';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { validate } from '@gqqql/validation';
import { execute } from '@gqqql/execution';
import { serialize } from '@gqqql/runner/response';
import { parse as parseWeb } from '@0no-co/graphql.web';
import { mercuriusExecuteCases } from './mercurius-execute-workloads.mjs';
import { mercuriusSchema, mercuriusResolvers, mercuriusWorkloads } from './compat/mercurius-workloads.mjs';
import { scaledDocuments } from './pipeline-workloads.mjs';
import { executionWorkloads } from './execution-workloads.ts';

const [stage = 'pipeline', filter = ''] = process.argv.slice(2);
const selected = new RegExp(filter);
const iterations = Number(process.env.GQQQL_V8_LAPS ?? 400);
assert(Number.isSafeInteger(iterations) && iterations > 0);

const wide = mercuriusWorkloads.wide;
const numericList = Array.from({ length: 8192 }, (_, index) => index);
const fixtures = [
  ...executionWorkloads.filter(({ name }) => ['flat 1', 'flat 1000', 'nested arrays'].includes(name)),
  ...scaledDocuments(),
  {
    name: 'Mercurius wide',
    sdl: mercuriusSchema,
    query: wide.query,
    expected: wide.data,
    plainResolvers: Object.fromEntries(Object.entries(mercuriusResolvers)
      .map(([name, resolver]) => ['Query.' + name, resolver])),
  },
  {
    name: 'numeric lists',
    sdl: 'type Query { ints: [Int!]!, floats: [Float!]! }',
    query: '{ ints floats }',
    root: { ints: numericList, floats: numericList.map(index => index / 2) },
    expected: { ints: numericList, floats: numericList.map(index => index / 2) },
  },
].filter(({ name }) => selected.test(name));
assert(fixtures.length, 'No fixtures matched');

function representation(value) {
  const properties = %HasFastProperties(value) ? 'fast' : 'dictionary';
  if (!Array.isArray(value)) return properties + (Object.getPrototypeOf(value) === null ? '/null-prototype' : '');
  if (%HasDictionaryElements(value)) return 'array/dictionary';
  if (!%HasFastElements(value)) return 'array/special';
  const kind = %HasSmiElements(value) ? 'smi' : %HasDoubleElements(value) ? 'double' : 'tagged';
  return 'array/' + (%HasHoleyElements(value) ? 'holey/' : 'packed/') + kind;
}

function inventory(value, counts = {}, visited = new Set()) {
  if (value === null || typeof value !== 'object' || visited.has(value)) return counts;
  visited.add(value);
  const kind = representation(value);
  counts[kind] = (counts[kind] ?? 0) + 1;
  for (const child of Object.values(value)) inventory(child, counts, visited);
  return counts;
}

const cases = fixtures.map(({ name, sdl, query, root, expected, resolvers, plainResolvers, variables }) => {
  const schema = schemaFromSDL(parseSchema(sdl));
  const document = parse(query);
  const request = { schema, document, root, variables, resolvers, plainResolvers };
  const result = execute(request);
  assert.equal(serialize(result), JSON.stringify({ data: expected }), name);
  assert.deepEqual(validate(schema, document), [], name);
  const run = {
    parse: () => parse(query),
    'web-parse': () => parseWeb(query, { noLocation: true }),
    validate: () => validate(schema, document),
    execute: () => execute(request),
    serialize: () => serialize(result),
    pipeline: () => {
      const parsed = parse(query);
      if (validate(schema, parsed).length !== 0) throw new Error('Invalid fixture ' + name);
      return serialize(execute({ ...request, document: parsed }));
    },
  }[stage];
  assert(run || stage === 'jit-wide', 'Unknown stage ' + stage);
  return { name, document, result, run };
});

const runs = stage === 'jit-wide'
  ? mercuriusExecuteCases().find(({ workload }) => workload === 'wide').cases
    .filter(({ name }) => name === 'graphql-jit')
  : cases;
let sink;
console.log(JSON.stringify({ stage, event: 'preflight complete' }));
for (let i = 0; i < iterations; i++) {
  if (i === Math.floor(iterations / 2)) console.log(JSON.stringify({ stage, event: 'warmup midpoint' }));
  for (const { run } of runs) sink = run();
}
assert(sink !== undefined);
for (const { name, document, result } of cases) {
  const firstList = Object.values(result.data).find(value =>
    Array.isArray(value) && value.length > 1 && typeof value[0] === 'object');
  console.log(JSON.stringify({
    name, ast: inventory(document), result: inventory(result),
    firstTwoRowsShareMap: firstList && %HaveSameMap(firstList[0], firstList[1]),
  }));
}
console.log(JSON.stringify({ stage, iterations, optimizationStatus: {
  parse: %GetOptimizationStatus(parse), validate: %GetOptimizationStatus(validate),
  execute: %GetOptimizationStatus(execute), serialize: %GetOptimizationStatus(serialize),
} }));
