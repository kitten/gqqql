/*
 * LLP 0018. One initial payload and a deferred or streamed patch, or one
 * subscription event. Expiration races with delivery and disconnect.
 */
type Delivery = 'incremental' | 'subscription';
type State = 'new' | 'active' | 'closed';

let mode: Delivery = 'incremental';
let state: State = 'new';
let initial = false;
let expired = false;
let timedOut = false;
let disconnect = false;
let emitted = 0;
let lastDelivery = 0;
let cutoff = 0;
let closes = 0;
let ticks = 0;
let origin = 0;
let startedAt = 0;
let executing = false;
let firstFieldDone = false;
let timeoutData = false;
let keptFirstField = false;
let timeoutPath = false;

export const start = (delivery: Delivery) => {
  if (state !== 'new') return;
  mode = delivery;
  state = 'active';
  origin = ticks;
  startedAt = ticks;
};

export const tick = () => {
  if (ticks === 3 || state === 'closed') return;
  ticks += 1;
};

export const beginExecution = () => {
  if (state !== 'active' || executing || ticks - startedAt >= 2) return;
  executing = true;
};

export const finishField = () => {
  if (state !== 'active' || !executing || firstFieldDone || ticks - startedAt >= 2) return;
  firstFieldDone = true;
};

export const firstPayload = () => {
  if (state !== 'active' || !executing || initial || mode !== 'incremental') return;
  if (ticks - startedAt >= 2) return;
  initial = true;
  lastDelivery = ticks;
};

export const expire = () => {
  if (state !== 'active' || ticks - startedAt < 2) return;
  expired = true;
  timedOut = true;
  timeoutData = executing;
  keptFirstField = executing && firstFieldDone;
  timeoutPath = executing;
  cutoff = emitted;
  state = 'closed';
  closes += 1;
};

export const complete = () => {
  if (state !== 'active' || mode === 'incremental' && !initial) return;
  if (!executing) return;
  if (ticks - startedAt >= 2) return;
  emitted += 1;
  lastDelivery = ticks;
  state = 'closed';
  closes += 1;
};

export const close = () => {
  if (state !== 'active') return;
  disconnect = true;
  cutoff = emitted;
  state = 'closed';
  closes += 1;
};

/** @terminating */
export const finished = () => state === 'closed';

export const deadlineAfterStart = () => !expired || ticks - startedAt >= 2;
export const keepsOriginDeadline = () => startedAt === origin;
export const deadlineEmitsTimeout = () => !expired || timedOut;
export const observesAbsoluteDeadline = () => !initial && emitted === 0 || lastDelivery - startedAt < 2;
export const noLateDelivery = () => !expired && !disconnect || emitted === cutoff;
export const closesOnce = () => state !== 'closed' || closes === 1;
export const inputTimeoutOmitsData = () => !expired || executing || !timeoutData;
export const executionTimeoutKeepsCompleted = () => !expired || !executing || timeoutData && keptFirstField === firstFieldDone;
export const executionTimeoutHasUnfinishedPath = () => !expired || !executing || timeoutPath;
