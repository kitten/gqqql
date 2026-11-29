import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mercuriusWarmCases } from './mercurius-execute-workloads.mjs';
import { mercuriusResolvers, mercuriusSchema, mercuriusWorkloads } from './compat/mercurius-workloads.mjs';

function nativeCjs(withResolverInfo) {
  const require = createRequire(import.meta.url);
  const { execute } = require('@gqqql/execution');
  const { parse } = require('@gqqql/query-parser');
  const { schemaFromSDL } = require('@gqqql/schema');
  const { parseSchema } = require('@gqqql/schema-parser');
  const request = {
    schema: schemaFromSDL(parseSchema(mercuriusSchema)),
    document: parse(mercuriusWorkloads.wide.query),
    variables: {},
    [withResolverInfo ? 'resolvers' : 'plainResolvers']: Object.fromEntries(Object.entries(mercuriusResolvers)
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
const run = engine === 'gqqql native CJS' ? nativeCjs(false)
  : engine === 'gqqql native CJS rich' ? nativeCjs(true)
  : cases.find(({ name }) => name === engine)?.run;
assert(run, 'Choose gqqql native, gqqql native CJS, gqqql native CJS rich, gqqql shim or graphql-jit');
const expected = JSON.stringify({ data: mercuriusWorkloads.wide.data });
const samplePath = process.env.GQQQL_V8_HEAP_SAMPLE;
const snapshotPath = process.env.GQQQL_V8_ARRAY_SNAPSHOT;
const observe = snapshotPath || process.env.GQQQL_V8_GENERATIONS;
for (let i = 0; i < 3000; i++) run();
global.gc();
let session;
if (samplePath) {
  const { Session } = await import('node:inspector/promises');
  session = new Session();
  session.connect();
  await session.post('HeapProfiler.startSampling', {
    samplingInterval: 8192,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: false,
  });
}
console.log('BEGIN WIDE');
let result;
let oldUsersArray;
let seen = 0;
const old = Object.create(null);
function observeResult(value) {
  seen++;
  const { data } = value;
  const user = data.users[0];
  for (const [kind, object] of [
    ['response wrapper', value], ['response root', data], ['users list', data.users],
    ['user record', user], ['friends list', user.friends], ['friend record', user.friends[0]],
  ]) {
    if (!%InYoungGeneration(object)) old[kind] = (old[kind] ?? 0) + 1;
  }
}
if (observe) {
  for (let i = 0; i < count; i++) {
    result = run();
    if (i % 257 === 19) observeResult(result);
    if (snapshotPath && i > count - 100 && !oldUsersArray &&
        !%InYoungGeneration(result.data.users) && %InYoungGeneration(result.data.users[0])) {
      oldUsersArray = result.data.users;
    }
  }
} else {
  for (let i = 0; i < count; i++) result = run();
}
console.log('END WIDE');
assert.equal(JSON.stringify(result), expected);
if (observe) console.log(JSON.stringify({ sampledRequests: seen, old }));
if (session) {
  const { profile } = await session.post('HeapProfiler.stopSampling');
  session.disconnect();
  const { writeFileSync } = await import('node:fs');
  writeFileSync(samplePath, JSON.stringify(profile));
}
if (snapshotPath) {
  assert(oldUsersArray, 'No old result array with young records was observed');
  globalThis.retainerProbe = { oldUsersArray };
  const { writeHeapSnapshot } = await import('node:v8');
  writeHeapSnapshot(snapshotPath);
}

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
