// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './workspace.mjs';

export const models = {
  StreamRequired: streamBatch(true),
  StreamNullable: streamBatch(false),
  SubscriptionOverlap: {
    load: () => specification('execution', 'SubscriptionOverlap', 'subscription-overlap.ts'),
    choices: subscriptionChoices,
    translate: subscriptionPlan,
    minPaths: 6,
    minEdges: 16,
  },
  HttpBatch: {
    load: () => specification('runtime', 'HttpBatch'),
    admit: value => !value.bad,
    choices: batchChoices,
    translate: batchPlan,
    minPaths: 31,
    minEdges: 99,
  },
};

async function specification(pkg, name, generatedFrom) {
  const file = join(root, 'packages', pkg, 'tla', name);
  if (generatedFrom) {
    const { compileSource, checkGenerated } = await import('../model-artifacts.mjs');
    const path = join(root, 'packages', pkg, 'tla', generatedFrom);
    const model = compileSource(path, readFileSync(path, 'utf8'));
    assert.equal(model.module, name + '.tla');
    checkGenerated(file + '.tla', model.tla);
    checkGenerated(file + '.cfg', model.config);
  }
  return {
    source: readFileSync(file + '.tla', 'utf8'),
    config: readFileSync(file + '.cfg', 'utf8'),
  };
}

function removed(before, after) {
  const ids = before.elements.filter(id => !after.elements.includes(id));
  assert.equal(ids.length, 1);
  return ids[0];
}

function subscriptionChoices({ value, out }, previous) {
  if (!value.open) return [];
  if (value.accepted < 2) {
    const action = value.pulling ? 'accept(' + (value.accepted + 1) + ')' : 'pull';
    return out.filter(edge => edge.action === action);
  }
  const emit = out.find(edge => edge.action.startsWith('emit('));
  const stop = out.find(edge => edge.action === 'unsubscribe');
  // NOTE(@kitten): Only a reader continuation can close between buffered deliveries.
  const close = previous.action.startsWith('emit(') || (!emit && !value.emitted.range.length);
  const progress = emit ? [emit] : out.filter(edge => edge.action === 'Next');
  return close ? [stop, ...progress] : progress;
}

function subscriptionPlan(path) {
  const last = path.at(-1);
  assert.equal(last.action, 'unsubscribe');
  const order = path
    .filter(edge => edge.action === 'Next')
    .map(({ from, to }) => removed(from.value.running, to.value.running));
  const expected = last.to.value.emitted.range.map(row => row.range[row.domain.indexOf('payload')]);
  return { order, expected };
}

function batchChoices({ value, out }) {
  const fill = out.find(edge => ['Check', 'HostTurn', 'Start'].includes(edge.action));
  if (fill) return [fill];
  if (!value.active.elements.length) return [];
  const next = out.filter(edge => edge.action.startsWith('Settle'));
  if (!value.mayDisconnect) return next;
  const stop = out.find(edge => edge.action === 'Disconnect');
  const last = value.next > value.slots.range.length && value.active.elements.length === 1;
  return last ? [stop] : [stop, ...next];
}

function batchPlan(path) {
  const last = path.at(-1);
  const final = last.to.value;
  const steps = path
    .filter(edge => edge.action.startsWith('Settle'))
    .map(({ from, to }) => ({
      starts: from.value.next - 1,
      released: removed(from.value.active, to.value.active),
    }));
  const common = { limit: final.limit, size: final.slots.range.length, steps };
  if (!final.mayDisconnect) {
    assert.equal(final.active.elements.length, 0);
    return { ...common, expected: final.slots.range };
  }
  assert.equal(last.action, 'Disconnect');
  return { ...common, stoppedAt: final.stoppedAt, active: last.from.value.active.elements };
}

function streamBatch(required) {
  return {
    async load() {
      const spec = await specification('execution', 'StreamBatch');
      return {
        ...spec,
        config: spec.config + '\nCONSTANT Required = ' + (required ? 'TRUE' : 'FALSE') + '\n',
      };
    },
    choices({ value, out }) {
      if (value.finished) return [];
      // NOTE(@kitten): A batched loader takes all keys and returns one ordered vector.
      const items = value.itemState.range;
      const start = items.indexOf('pending') + 1;
      const next = items.indexOf('loading') + 1;
      if (start) return out.filter(e => e.action === 'StartLoader(' + start + ')');
      if (!next) return out.filter(e => e.action === 'FinishBatch');
      return out.filter(
        e =>
          e.action === 'ResolveOk(' + next + ',FALSE)' ||
          e.action === 'FailNonNull(' + next + ',TRUE)',
      );
    },
    translate(path) {
      const last = path.at(-1);
      assert.equal(last.action, 'FinishBatch');
      const { loaderNullAt, emittedPrefix, terminalErrorAt } = last.to.value;
      return { required, nulls: [...loaderNullAt.range], emittedPrefix, terminalErrorAt };
    },
    minPaths: required ? 4 : 8,
    minEdges: required ? 13 : 25,
  };
}
