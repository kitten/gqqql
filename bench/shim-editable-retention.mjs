import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Kind, buildSchema, executeSync, parse, toNativeNode } from '@gqqql/graphql-js';

assert(typeof globalThis.gc === 'function', 'Run with node --expose-gc');

const schema = buildSchema('type Query { value: Int! }');
const source = parse('{ value }');
let view;
schema.getQueryType().getFields().value.resolve = (_source, _args, _context, info) => {
  view = toNativeNode(info.fieldNodes[0]);
  return 1;
};

function run(document, key) {
  assert.equal(executeSync({ schema, document }).data[key], 1);
  const snapshot = new WeakRef(view);
  view = undefined;
  return snapshot;
}

function oneUse() {
  const document = structuredClone(source);
  return [new WeakRef(document), run(document, 'value')];
}

function reusedThenDropped() {
  const document = structuredClone(source);
  run(document, 'value');
  const snapshot = run(document, 'value');
  assert.equal(Object.isFrozen(snapshot.deref()), true);
  return [new WeakRef(document), snapshot];
}

const dropped = Array.from({ length: 128 }, () => [...oneUse(), ...reusedThenDropped()]).flat();
const live = structuredClone(source);
run(live, 'value');
const field = live.definitions[0].selectionSet.selections[0];
for (let index = 0; index < 128; index++) {
  const key = 'alias' + index;
  field.alias = { kind: Kind.NAME, value: key };
  dropped.push(run(live, key));
}
const last = dropped.pop();

function forceCollection() {
  globalThis.gc();
  return dropped.filter(ref => ref.deref()).length;
}

let remaining;
for (let i = 0; i < 12; i++) {
  await setImmediate();
  remaining = forceCollection();
  if (!remaining) break;
}
assert.equal(remaining, 0, 'Unreachable documents and superseded snapshots must be collectible');
assert(last.deref(), 'The live document still owns its current snapshot');
assert.equal(run(live, 'alias127').deref(), last.deref(), 'The retained snapshot serves an unchanged document');
console.log('Collected 512 unreachable document/field references and 127 superseded snapshot fields');
