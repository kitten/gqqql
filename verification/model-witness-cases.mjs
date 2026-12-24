// @ref LLP 0022#inspecting-a-streambatch-trace
import assert from 'node:assert/strict';
import executionChecks from '../packages/execution/tla/oracle.checks.mjs';

const oracle = new URL('specs/', import.meta.resolve('@0no-co/graphql-tla/package.json'));
const execution = new URL('../packages/execution/tla/', import.meta.url);
const runtime = new URL('../packages/runtime/tla/', import.meta.url);
const installed = new URL('./tla/', import.meta.url);
const { scenarios } = executionChecks(oracle)['StreamBatch.tla'];

function streamBatch(scenario, required) {
  const settings = scenarios[scenario];
  assert.equal(settings, 'CONSTANT Required = ' + (required ? 'TRUE' : 'FALSE'));
  return {
    module: 'StreamBatch.tla', directory: execution, scenario, settings,
    probes: [
      {
        name: 'LoaderNull', property: 'LoaderNullEnforcesBoundary', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`Required /\ loaderNullAt[2]`,
        disabled: !required,
        inspect(states) {
          assert.equal(states.at(-2).action, 'StartLoader(2)');
          assert.equal(states.at(-2).itemState, '<<"pending", "loading", "pending">>');
          assert.equal(states.at(-1).action, 'FailNonNull(2,TRUE)');
          assert.equal(states.at(-1).loaderNullAt, '<<FALSE, TRUE, FALSE>>');
          assert.equal(states.at(-1).itemState, '<<"pending", "nonNullFail", "cancelled">>');
        },
      },
      {
        name: 'StagedPrefix', property: 'ValidBatchEmission', kind: 'INVARIANT',
        type: 'state',
        trigger: String.raw`finished /\ stagedChild[1] /\ loaderNullAt = <<FALSE, TRUE, FALSE>>
          /\ itemState[3] = "${required ? 'cancelled' : 'ok'}"`,
        inspect(states) {
          const last = states.at(-1);
          assert.equal(last.action, 'FinishBatch');
          assert.equal(last.finished, 'TRUE');
          assert.equal(last.loaderNullAt, '<<FALSE, TRUE, FALSE>>');
          assert.equal(last.stagedChild, '<<TRUE, FALSE, FALSE>>');
          assert.equal(last.itemState, required ? '<<"ok", "nonNullFail", "cancelled">>' : '<<"ok", "ok", "ok">>');
          assert.equal(last.signalAborted, required ? '<<FALSE, FALSE, TRUE>>' : '<<FALSE, FALSE, FALSE>>');
          assert.equal(last.emittedPrefix, required ? '1' : '3');
          assert.equal(last.terminalErrorAt, required ? '2' : '0');
          assert.equal(last.emittedStagedChildren, required ? '{}' : '{1}');
        },
      },
    ],
  };
}

export const witnessCases = [
  streamBatch('nonNull', true),
  streamBatch('nullable', false),
  {
    module: 'IncrementalFanout.tla', directory: execution, scenario: 'default',
    probes: [
      {
        name: 'ChildDiscard', property: 'Bounded', kind: 'INVARIANT', type: 'action', variables: 'Vars',
        trigger: String.raw`hidden = {"n"} /\ running = {"a"} /\ phase' = "cancelled"`,
        inspect(states) {
          assert.equal(states.at(-2).reserved, '2');
          assert.equal(states.at(-2).ids, '{"A"}');
          assert.equal(states.at(-1).reserved, '0');
          assert.equal(states.at(-1).hidden, '{}');
        },
      },
      {
        name: 'TwoBuffered', property: 'Bounded', kind: 'INVARIANT', type: 'state',
        trigger: String.raw`Cardinality(ready) = 2`,
        inspect(states) {
          assert.equal(states.at(-1).reserved, '2');
          assert.equal(states.at(-1).running, '{}');
        },
      },
      {
        name: 'ChildVisible', property: 'Lifetime', kind: 'INVARIANT', type: 'action', variables: 'Vars',
        trigger: String.raw`hidden = {"n"} /\ phase' = "queued"`,
        inspect(states) {
          assert.equal(states.at(-2).ids, '{"A"}');
          assert.equal(states.at(-1).action, 'Publish');
          assert.equal(states.at(-1).ids, '{"N"}');
          assert.equal(states.at(-1).reserved, '1');
          assert.equal(states.at(-1).running, '{}');
        },
      },
      {
        name: 'SharedBuffer', property: 'Bounded', kind: 'INVARIANT', type: 'state',
        trigger: String.raw`shape = "shared" /\ ready = {"b"} /\ reserved = 4`,
        inspect(states) {
          assert.equal(states.at(-1).reserved, '4');
          assert.equal(states.at(-1).ready, '{"b"}');
        },
      },
      {
        name: 'PartialRow', property: 'Lifetime', kind: 'INVARIANT', type: 'action', variables: 'Vars',
        trigger: String.raw`shape = "list" /\ reserved = 2 /\ reserved' = 1 /\ failed = {}`,
        inspect(states) {
          assert.equal(states.at(-1).action, 'Publish');
          assert.equal(states.at(-1).ids, '{"A"}');
          assert.equal(states.at(-1).closed, '{}');
        },
      },
      {
        name: 'TwoOwnersFail', property: 'Publication', kind: 'INVARIANT', type: 'action', variables: 'Vars',
        trigger: String.raw`failed = {"b"} /\ phase' = "done"`,
        inspect(states) {
          assert.equal(states.at(-1).action, 'Publish');
          assert.equal(states.at(-1).errors, '{"A", "B"}');
          assert.equal(states.at(-1).ids, '{}');
        },
      },
      {
        name: 'AllPublished', property: 'Progress', kind: 'PROPERTY', type: 'temporal',
        trigger: String.raw`phase = "done" /\ Cardinality(sent) = 3`,
        inspect(states) {
          assert.equal(states.filter(s => s.action === 'Publish').length, 3);
          assert.equal(states.at(-1).reserved, '0');
        },
      },
    ],
  },
  {
    module: 'IncrementalOverlap.tla', directory: execution, scenario: 'default',
    probes: [
      {
        name: 'TransitiveBridge', property: 'Partition', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`shape = "bridge" /\ cap = 2 /\ phase = "queued"`,
        inspect(states) {
          assert.equal(states.at(-1).action, 'Collect');
          assert.equal(states.at(-1).jobs, '{"tail"}');
          assert.equal(states.at(-1).initial, '{"a", "b", "c"}');
        },
      },
      {
        name: 'RepeatedSpread', property: 'Partition', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`shape = "repeat" /\ cap = 2 /\ phase = "queued"`,
        inspect(states) {
          assert.equal(states.at(-1).initial, '{"a"}');
          assert.ok(['{"left", "tail"}', '{"tail", "left"}'].includes(states.at(-1).jobs));
          assert.equal(states.at(-1).reserved, '2');
        },
      },
      {
        name: 'ChildSuffix', property: 'Placement', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`shape = "child" /\ "b" \in delivered`,
        inspect(states) {
          assert.equal(states.at(-1).action, 'Finish');
          assert.equal(states.at(-1).suffix, '<<"author">>');
        },
      },
      {
        name: 'BufferedDiscard', property: 'Retained', kind: 'INVARIANT',
        type: 'action', variables: 'Vars',
        trigger: String.raw`Cardinality(buffered) = 1 /\ reserved = 2 /\ phase' = "cancelled"`,
        inspect(states) {
          assert.notEqual(states.at(-2).buffered, states.at(-2).jobs);
          assert.equal(states.at(-2).reserved, '2');
          assert.equal(states.at(-1).action, 'Discard');
          assert.equal(states.at(-1).reserved, '0');
        },
      },
      {
        name: 'PartialPublish', property: 'Retained', kind: 'INVARIANT',
        type: 'action', variables: 'Vars',
        trigger: String.raw`shape = "rows" /\ reserved = 2 /\ reserved' = 1`,
        inspect(states) {
          assert.equal(states.at(-1).action, 'Finish');
          assert.equal(states.at(-1).phase, '"running"');
          assert.equal(states.at(-1).buffered, '{}');
        },
      },
      {
        name: 'MixedRows', property: 'OverflowOrder', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`shape = "rows" /\ phase = "queued" /\ cap = 1`,
        inspect(states) {
          assert.equal(states.at(-1).jobs, '{"tail"}');
          assert.equal(states.at(-1).order, '<<<<"a", "end">>, <<"a", "b", "end">>>>');
        },
      },
      {
        name: 'RepeatedOverflow', property: 'OverflowOrder', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`shape = "repeat" /\ cap = 1 /\ phase = "queued"`,
        inspect(states) {
          assert.equal(states.at(-1).jobs, '{"left"}');
          assert.equal(states.at(-1).order, '<<<<"d", "a">>>>');
        },
      },
      {
        name: 'InterruptedMerge', property: 'DeadlineOnce', kind: 'INVARIANT',
        type: 'state', trigger: String.raw`shape = "expiry" /\ phase = "done"`,
        inspect(states) {
          assert.equal(states.at(-2).action, 'Recollect');
          assert.equal(states.at(-1).action, 'Expire');
          assert.equal(states.at(-1).jobs, '{}');
          assert.equal(states.at(-1).order, '<<"c", "a", "b", "d">>');
        },
      },
      {
        name: 'FullQueue', property: 'Terminates', kind: 'PROPERTY',
        type: 'temporal', trigger: String.raw`phase = "done" /\ shape = "child" /\ cap = 2`,
        inspect(states) {
          const actions = states.slice(1).map(s => s.action.split('(')[0]);
          assert.deepEqual(actions.slice(0, 2), ['Collect', 'Demand']);
          assert.equal(actions.filter(a => a === 'Settle').length, 2);
          assert.equal(actions.at(-1), 'Finish');
          assert.equal(states[2].reserved, '2');
          assert.equal(states.at(-1).reserved, '0');
        },
      },
    ],
  },
  {
    module: 'HttpBatch.tla', directory: runtime, scenario: 'default',
    probes: [1, 2, 3].map(limit => ({
      name: 'Limit' + limit, property: 'Bounded', kind: 'INVARIANT',
      type: 'state', trigger: String.raw`limit = ${limit} /\ Cardinality(active) = ${limit}`,
      inspect(states) {
        const last = states.at(-1);
        assert.equal(last.action, 'Start');
        assert.equal(last.limit, String(limit));
        assert.equal(last.active, ['{1}', '{1, 2}', '{1, 2, 3}'][limit - 1]);
        assert.equal(last.yielded, limit > 1 ? 'TRUE' : 'FALSE');
      },
    })),
  },
  {
    module: 'Mutation.tla', directory: oracle, configs: installed, scenario: 'default',
    probes: [{
      name: 'SecondWrite', property: 'effectsInDocumentOrder', kind: 'PROPERTY',
      type: 'action', variables: 'vars',
      trigger: String.raw`"first" \in effected /\ "second" \in (effected' \ effected)`,
      inspect(states) {
        const before = states.at(-2);
        const after = states.at(-1);
        assert.equal(before.effected, '{"first"}');
        assert.equal(after.action, 'writeEffect("second",FALSE)');
        assert.equal(after.effected, '{"first", "second"}');
      },
    }],
  },
  {
    module: 'Subscription.tla', directory: oracle, configs: installed, scenario: 'default',
    probes: [
      {
        name: 'PendingForever', property: 'sourceIsCleanedUp', kind: 'PROPERTY',
        type: 'temporal', trigger: String.raw`returnRequested /\ ~sourceReturned`, disabled: true,
      },
      {
        name: 'Cleanup', property: 'sourceIsCleanedUp', kind: 'PROPERTY',
        type: 'temporal',
        trigger: String.raw`returnRequested /\ sourceReturned /\ closed = "done"
          /\ arrived = 0 /\ source = "open" /\ ~ENABLED <<Next>>_vars`,
        inspect(states) {
          assert.equal(states.length, 5);
          assert.equal(states[1].action, 'createSourceEventStream(FALSE)');
          const pending = states.at(-3);
          const returned = states.at(-2);
          const closed = states.at(-1);
          assert.equal(pending.action, 'unsubscribe');
          assert.equal(pending.returnRequested, 'TRUE');
          assert.equal(pending.sourceReturned, 'FALSE');
          assert.equal(returned.action, 'returnSource');
          assert.equal(returned.sourceReturned, 'TRUE');
          assert.equal(closed.action, 'finishReturn');
          assert.equal(closed.returnRequested, 'TRUE');
          assert.equal(closed.sourceReturned, 'TRUE');
          assert.equal(closed.closed, '"done"');
          assert.equal(closed.arrived, '0');
          assert.equal(closed.executing, '{}');
          assert.equal(closed.source, '"open"');
        },
      },
    ],
  },
];
