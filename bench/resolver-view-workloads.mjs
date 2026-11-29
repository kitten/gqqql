import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { mercuriusResolvers, mercuriusSchema, mercuriusWorkloads } from './compat/mercurius-workloads.mjs';
import { executionWorkloads, flat, property, tree } from './execution-workloads.ts';

const shimControl = process.env.GQQQL_BENCH_SHIM_VIEW_CONTROL === '1';

function fixtures() {
  const wide = mercuriusWorkloads.wide;
  const callbacks = { 'Query.users': mercuriusResolvers.users };
  const allCallbacks = { ...callbacks };
  for (const [type, names] of [['User', ['id', 'name', 'score', 'active', 'team', 'friends']], ['Friend', ['id', 'name']]]) {
    for (const name of names) allCallbacks[type + '.' + name] = property(name);
  }
  return [
    flat(1), flat(50_000), tree(24, 512),
    ...executionWorkloads.filter(({ name }) => name === 'nested arrays' || name === 'deep narrow 18'),
    { name: 'Mercurius wide', sdl: mercuriusSchema, query: wide.query, resolvers: callbacks, expected: wide.data },
    { name: 'wide with field callbacks', sdl: mercuriusSchema, query: wide.query, resolvers: allCallbacks, expected: wide.data },
  ];
}

function shimRequest(fixture, readPaths = false) {
  const schema = shim.buildSchema(fixture.sdl);
  const document = shim.parse(fixture.query);
  assert.deepEqual(shim.validate(schema, document), []);
  for (const [coordinate, resolve] of Object.entries(fixture.resolvers)) {
    const [type, field] = coordinate.split('.');
    schema.getType(type).getFields()[field].resolve = readPaths
      ? (source, args, _context, info) => {
        if (info.path.key === undefined) throw new Error('Missing resolver path.');
        return resolve(source, args);
      }
      : resolve;
  }
  return { schema, document, rootValue: fixture.root, variableValues: fixture.variables };
}

export function resolverViewCases() {
  return fixtures().map(fixture => {
    const schema = schemaFromSDL(parseSchema(fixture.sdl));
    const document = parse(fixture.query);
    assert.deepEqual(validate(schema, document), []);
    const { root, variables, resolvers } = fixture;
    const request = { schema, document, root, variables };
    const pathResolvers = Object.fromEntries(Object.entries(resolvers).map(([name, resolve]) => [
      name, (source, args, _context, info) => {
        if (info.path().at(-1) === undefined) throw new Error('Missing resolver path.');
        return resolve(source, args);
      },
    ]));
    const shimExecute = shimRequest(fixture);
    const cases = [
      { name: 'native view', run: () => execute({ ...request, resolvers }) },
      { name: 'native plain', run: () => execute({ ...request, plainResolvers: resolvers }) },
      { name: 'native read paths', run: () => execute({ ...request, resolvers: pathResolvers }) },
      { name: shimControl ? 'shim no info' : 'shim info', run: () => shim.executeSync(shimExecute) },
    ];
    if (!shimControl) {
      const shimRead = shimRequest(fixture, true);
      cases.push({ name: 'shim read paths', run: () => shim.executeSync(shimRead) });
    }
    const expected = JSON.stringify({ data: fixture.expected });
    for (const { name, run } of cases) assert.equal(JSON.stringify(run()), expected, fixture.name + ' / ' + name);
    return { workload: fixture.name, cases };
  });
}
