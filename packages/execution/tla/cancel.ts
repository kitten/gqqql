/*
 * LLP 0009 and LLP 0012. Models abandoned resolver work (§6.3.3) and
 * source iterator disposal (§6.2.3.3) for packages/execution/src/index.ts
 * (planned executor entry point). See README.md for the bounds.
 * A resumed synchronous prefix is one transition. Pure inspection
 * cannot abort within it. Cancellation can win before that transition.
 */

type Stop = 'abandoned' | 'abort';
type Iterator = 'pending' | 'open' | 'exhausted' | 'returning' | 'closed';

let stopped: 'none' | Stop = 'none';
let subtreeAborted = false;
let siblingAborted = false;
let iterator: Iterator = 'pending';
let pulling = false;
let calls = 0;
let values = 0;
let valuesAtStop = 0;
let returnNeeded = false;
let settledLive = false;
let prefixRuns = 0;

export const arrive = (kind: 'cursor' | 'factory') => {
  if (iterator !== 'pending') return;
  if (stopped === 'none') {
    iterator = 'open';
  } else if (kind === 'cursor') {
    returnNeeded = true;
    calls += 1;
    iterator = 'returning';
  } else {
    iterator = 'closed';
  }
};

export const pull = () => {
  if (stopped !== 'none' || iterator !== 'open' || pulling || values !== 0) return;
  pulling = true;
};

export const yieldValue = () => {
  if (!pulling) return;
  pulling = false;
  if (stopped === 'none') values += 1;
  if (stopped === 'none') {
    settledLive = true;
    prefixRuns += 1;
  }
};

export const exhaust = () => {
  if (!pulling || stopped !== 'none') return;
  pulling = false;
  iterator = 'exhausted';
};

export const stop = (reason: Stop) => {
  if (stopped !== 'none') return;
  const needsReturn = iterator === 'open';
  stopped = reason;
  subtreeAborted = true;
  siblingAborted = reason === 'abort';
  valuesAtStop = values;
  returnNeeded = needsReturn;
  if (needsReturn) {
    calls += 1;
    iterator = 'returning';
  }
};

export const returnSettles = () => {
  if (iterator !== 'returning') return;
  iterator = 'closed';
};

/** @terminating */
export const finished = () =>
  stopped !== 'none' && !pulling && iterator !== 'pending' && iterator !== 'returning';

/* @ref LLP 0023#iterator-cancellation */
export const abortScope = () =>
  subtreeAborted === (stopped !== 'none') && siblingAborted === (stopped === 'abort');

/* @ref LLP 0023#iterator-cancellation */
export const returnExactlyOnce = () => calls === (returnNeeded ? 1 : 0);

/* @ref LLP 0023#iterator-cancellation */
export const noLateValue = () => stopped === 'none' || values === valuesAtStop;

/* @ref LLP 0023#iterator-cancellation */
export const resumedPrefix = () => prefixRuns === (settledLive ? 1 : 0);
