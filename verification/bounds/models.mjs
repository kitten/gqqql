// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './workspace.mjs';

export const models = {
  StreamRequired: streamBatch(true),
  StreamNullable: streamBatch(false),
  AsyncCursor: {
    load: () => specification('execution', 'AsyncCursor'),
    choices: cursorChoices,
    translate: cursorPlan,
    minPaths: 42,
    minEdges: 76,
  },
  SubscriptionOverlap: {
    load: () => specification('execution', 'SubscriptionOverlap', 'subscription-overlap.ts'),
    choices: subscriptionChoices,
    translate: subscriptionPlan,
    minPaths: 12,
    minEdges: 34,
  },
  Registration: {
    load: () => specification('runtime', 'Registration', 'registration.ts'),
    choices: registrationChoices,
    translate: registrationPlan,
    minPaths: 12,
    minEdges: 26,
  },
  HttpBatch: {
    load: () => specification('runtime', 'HttpBatch'),
    admit: value => !value.bad,
    choices: batchChoices,
    translate: batchPlan,
    minPaths: 49,
    minEdges: 129,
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
  // NOTE(@kitten): Two concurrent reads keep a pull outstanding until both events start.
  if (value.open && !value.pulling && value.accepted < 2)
    return out.filter(edge => edge.action === 'pull');
  const emit = out.find(edge => edge.action.startsWith('emit('));
  if (value.open && emit && !previous.action.startsWith('emit(')) return [emit];
  return out.filter(edge => {
    if (edge.action === 'unsubscribe')
      return !value.emitted.range.length || previous.action.startsWith('emit(');
    if (edge === emit) return value.open;
    if (edge.action.startsWith('accept(')) return true;
    // NOTE(@kitten): Next also labels terminal stuttering. Drain only real completions.
    return (
      edge.action === 'Next' &&
      edge.to.value.running.elements.length < value.running.elements.length
    );
  });
}

function subscriptionPlan(path) {
  const close = path.find(edge => edge.action === 'unsubscribe').to.value;
  const expected = close.emitted.range.map(row => row.range[row.domain.indexOf('payload')]);
  const steps = [];
  for (const { action, from, to } of path) {
    if (action.startsWith('accept(')) steps.push({ accept: from.value.accepted + 1 });
    if (action === 'Next') steps.push({ release: removed(from.value.running, to.value.running) });
    if (action === 'unsubscribe') steps.push({ cancel: to.value.cancelled.elements });
    if (action.startsWith('emit(')) steps.at(-1).delivered = to.value.emitted.range.length;
  }
  const end = path.at(-1).to.value;
  assert.equal(end.pulling, false);
  assert.deepEqual(end.running.elements, []);
  return { steps, expected };
}

function batchChoices({ value, out }) {
  const fill = out.find(edge => ['Check', 'Start'].includes(edge.action));
  if (fill) return [fill];
  if (!value.active.elements.length) return [];
  const next = out.filter(edge => edge.action === 'HostTurn' || edge.action.startsWith('Settle'));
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
  const early = path.filter(
    edge => edge.action.startsWith('Settle') && final.limit > 1 && !edge.from.value.yielded,
  ).length;
  const common = {
    limit: final.limit,
    size: final.slots.range.length,
    steps,
    early,
    yielded: final.yielded,
  };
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
      const items = value.itemState.range;
      const start = items.indexOf('pending') + 1;
      const next = items.indexOf('loading') + 1;
      if (!start && !next) return out.filter(e => e.action === 'FinishBatch');
      // NOTE(@kitten): A loader takes every key before returning one ordered vector.
      if (next) {
        if (start) return out.filter(e => e.action === 'StartLoader(' + start + ')');
        return out.filter(
          e =>
            e.action === 'ResolveOk(' + next + ',FALSE)' ||
            e.action === 'FailNonNull(' + next + ',TRUE)',
        );
      }
      // NOTE(@kitten): Independent field gates can settle in any order.
      return out.filter(
        e =>
          (items.every(item => item === 'pending') && e.action === 'StartLoader(1)') ||
          e.action.startsWith('ResolveOk(') ||
          e.action.startsWith('FailNonNull('),
      );
    },
    translate(path) {
      const last = path.at(-1);
      assert.equal(last.action, 'FinishBatch');
      const {
        loaderNullAt,
        emittedPrefix,
        terminalErrorAt,
        stagedChild,
        emittedStagedChildren,
        itemState,
      } = last.to.value;
      const common = { required, emittedPrefix, terminalErrorAt };
      if (path[0].action.startsWith('StartLoader('))
        return { ...common, nulls: [...loaderNullAt.range] };
      const steps = path.slice(0, -1).map(({ from, to }) => {
        const states = to.value.itemState.range;
        const index = states.findIndex((state, i) => state !== from.value.itemState.range[i]);
        assert.ok(index >= 0);
        return {
          index,
          fail: states[index] !== 'ok',
          // NOTE(@kitten): Already settled resolvers no longer own a live signal.
          signals: states.map((state, i) =>
            state === 'pending' || state === 'cancelled' ? to.value.signalAborted.range[i] : null,
          ),
        };
      });
      return {
        ...common,
        steps,
        errors: itemState.range.flatMap((state, i) => (state === 'nullableErr' ? [i] : [])),
        child: stagedChild.range[0],
        published: emittedStagedChildren.elements.includes(1),
      };
    },
    minPaths: required ? 55 : 80,
    minEdges: required ? 88 : 111,
  };
}

function cursorChoices({ value, out }) {
  // NOTE(@kitten): A turn between releases lets queued child work drain.
  if (value.drainPending) return out.filter(edge => edge.action === 'Drain');
  return out.filter(({ action, to }) => {
    if (
      action === 'SettlePull("itemAsyncChildFail")' &&
      value.activeTickets.elements.includes('child')
    )
      return false;
    // NOTE(@kitten): A real iterator needs an explicit final pull for exhaustion.
    return !action.startsWith('SettlePull("item') || to.value.pulls > value.pulls;
  });
}

function cursorPlan(path) {
  const steps = [];
  for (const [i, edge] of path.entries()) {
    if (edge.action === 'Drain') continue;
    const next = path[i + 1];
    const { pulls, returnCalls, completed } = (next?.action === 'Drain' ? next : edge).to.value;
    const action = /^SettlePull\("([a-zA-Z]+)"\)$/.exec(edge.action)?.[1] ?? edge.action;
    steps.push({ action, pulls, returnCalls, completed });
  }
  const end = path.at(-1).to.value;
  assert.ok(end.completed && !end.pullInFlight);
  return { steps, listAlive: end.listAlive };
}

function registrationChoices({ value, out }) {
  if (value.attempted) return [];
  if (value.stage !== 'planned')
    return out.filter(edge =>
      ['parseSource', 'validateDocument', 'planOperations'].includes(edge.action),
    );
  if (value.digest === 'pending')
    return out.filter(
      edge => edge.action.startsWith('seedCache(') || edge.action.startsWith('verifyDigest('),
    );
  if (value.digest === 'mismatch')
    return out.filter(edge => edge.action === 'request("registered")');
  return out.filter(edge =>
    value.published ? edge.action.startsWith('request(') : edge.action === 'publish',
  );
}

function registrationPlan(path) {
  const { seeded, prepared, digest, published, servedKind, served, servedCached } =
    path.at(-1).to.value;
  return { seeded, prepared, digest, published, kind: servedKind, served, servedCached };
}
