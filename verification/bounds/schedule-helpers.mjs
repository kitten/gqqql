// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';

export async function beforeNextTurn(work, message) {
  const pending = Symbol();
  const result = await Promise.race([work, turn(pending)]);
  assert.notEqual(result, pending, message);
  return result;
}
