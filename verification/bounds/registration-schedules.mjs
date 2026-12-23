// @ref LLP 0004#model-derived-schedules
// @ref LLP 0015#runner-admission-policy
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setImmediate as turn } from 'node:timers/promises';
import { vi } from 'vitest';
import { deferredPromise } from '../helpers/deferred';

export const registration = {
  states: ['registered', 'pending', 'ready', 'mismatch', 'executed', 'rejected', 'retained'],
  run: runRegistration,
};

async function runRegistration({ api, schema }, plan, delays, observe) {
  const source = 'query Read {one}' + (plan.seeded && !plan.prepared ? ' query Other {two}' : '');
  const digest = createHash('sha256').update(source).digest();
  const documentId = 'sha256:' + digest.toString('hex');
  const registered = plan.digest === 'matching' ? source : source + '\n';
  const gate = deferredPromise();
  const spy = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(gate.promise);
  let starts = 0;
  const admissions = [];
  try {
    const runner = api.createRunner({
      schema,
      trustedDocuments: new Map([[documentId, registered]]),
      parseCache: plan.seeded ? undefined : false,
      additionalRules: [
        ({ document }) => {
          admissions.push(document.definitions[0]);
          return {};
        },
      ],
      plainResolvers: { 'Query.one': () => ++starts },
    });
    let ready;
    runner.ready.then(
      () => {
        ready = true;
      },
      error => {
        ready = error;
      },
    );
    observe('registered', { validations: admissions.length, starts });
    assert.equal(admissions.length, 1);
    assert.equal(starts, 0);
    assert.deepEqual(spy.mock.calls, [['SHA-256', new TextEncoder().encode(registered)]]);
    let outcome;
    function request(input) {
      runner.run(input).then(
        value => {
          outcome = { value };
        },
        error => {
          outcome = { error };
        },
      );
    }
    // NOTE(@kitten): A waiting call can only reach the model's request decision after verification.
    if (plan.kind === 'registered') request({ documentId, operationName: 'Read' });
    await turn();
    for (const delay of delays) if (delay) await turn();
    observe('pending', { starts, settled: !!outcome, ready: !!ready });
    assert.equal(starts, 0);
    assert.equal(outcome, undefined);
    assert.equal(ready, undefined);
    gate.resolve(Uint8Array.from(createHash('sha256').update(registered).digest()).buffer);
    await turn();
    observe(plan.published ? 'ready' : 'mismatch', ready === true);
    if (plan.published) assert.equal(ready, true);
    else {
      assert.ok(ready instanceof TypeError);
      assert.match(ready.message, /SHA-256/);
    }
    if (plan.kind === 'unknown') request({ documentId: 'unknown' });
    if (plan.kind === 'queryText') request({ query: source, operationName: 'Read' });
    await turn();
    observe(plan.served ? 'executed' : 'rejected', { starts, validations: admissions.length });
    assert.equal(starts, Number(plan.served));
    assert.equal(admissions.length, 1);
    assert.ok(outcome, 'Registration request stalled');
    if (!plan.published) {
      assert.equal(outcome.error, ready);
    } else if (!plan.served) {
      assert.ok(outcome.value?.result.errors?.length);
      assert.equal(outcome.value.result.data, undefined);
    } else {
      assert.equal(outcome.value?.result.data?.one, 1);
      assert.ok(outcome.value.operation);
      const retained = outcome.value.operation === admissions[0];
      observe('retained', retained);
      assert.equal(retained, plan.servedCached, 'Unexpected registration AST reuse');
    }
  } finally {
    spy.mockRestore();
    gate.resolve(new ArrayBuffer(32));
    await turn();
  }
}
