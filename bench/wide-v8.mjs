import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mercuriusWarmCases } from './mercurius-execute-workloads.mjs';
import { mercuriusResolvers, mercuriusSchema, mercuriusWorkloads } from './compat/mercurius-workloads.mjs';

function nativeCjs() {
  const require = createRequire(import.meta.url);
  const { execute } = require('@gqqql/execution');
  const { parse } = require('@gqqql/query-parser');
  const { schemaFromSDL } = require('@gqqql/schema');
  const { parseSchema } = require('@gqqql/schema-parser');
  const request = {
    schema: schemaFromSDL(parseSchema(mercuriusSchema)),
    document: parse(mercuriusWorkloads.wide.query),
    variables: {},
    plainResolvers: Object.fromEntries(Object.entries(mercuriusResolvers)
      .map(([name, resolve]) => ['Query.' + name, resolve])),
    validate: false,
  };
  return () => execute(request);
}

const [engine, requests = '18000'] = process.argv.slice(2);
const count = Number(requests);
assert(Number.isSafeInteger(count) && count > 0 && global.gc);
let cases;
for (const fixture of mercuriusWarmCases()) {
  if (fixture.workload === 'wide') {
    cases = fixture.cases;
    break;
  }
}
assert(cases, 'Missing wide fixture');
const run = engine === 'gqqql native CJS' ? nativeCjs() : cases.find(({ name }) => name === engine)?.run;
assert(run, 'Choose gqqql native, gqqql native CJS, gqqql shim or graphql-jit');
const expected = JSON.stringify({ data: mercuriusWorkloads.wide.data });
for (let i = 0; i < 3000; i++) run();
global.gc();
console.log('BEGIN WIDE');
let result;
for (let i = 0; i < count; i++) result = run();
console.log('END WIDE');
assert.equal(JSON.stringify(result), expected);

const users = result.data.users;
for (const [name, object] of [
  ['root', result.data],
  ['user', users[0]],
  ['friend', users[0].friends[0]],
  ['users', users],
  ['friends', users[0].friends],
]) {
  console.log(JSON.stringify({
    name,
    fast: %HasFastProperties(object),
    nullPrototype: Object.getPrototypeOf(object) === null,
    packed: Array.isArray(object) ? %HasFastPackedElements(object) : undefined,
    keys: Array.isArray(object) ? undefined : Object.keys(object),
  }));
  if (process.env.GQQQL_V8_MAPS) %DebugPrint(object);
}
console.log(JSON.stringify({
  sameUserMap: users.every(user => %HaveSameMap(users[0], user)),
  sameFriendMap: users.every(user => user.friends.every(friend =>
    %HaveSameMap(users[0].friends[0], friend))),
  packedArrays: [users, ...users.map(user => user.friends)]
    .filter(array => %HasFastPackedElements(array)).length,
}));
