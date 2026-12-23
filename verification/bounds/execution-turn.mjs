// @ref LLP 0021#exercise-the-real-boundary
import { setImmediate as turn } from 'node:timers/promises';

export const pending = Symbol('pending');

export function byNextTurn(work) {
  return Promise.race([work, turn(pending)]);
}

export async function closeQuietly(output) {
  await byNextTurn(Promise.resolve().then(() => output.return())).catch(() => {});
}
