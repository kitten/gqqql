/*
 * LLP 0018. One initial payload and a deferred or streamed patch, or one
 * subscription event. Expiration races with delivery and disconnect.
 * engine.ts checks fast and generic list positions after retrieving each entry
 * and before admitting its child (Spec §6.4, LLP 0019).
 */
type Delivery = 'incremental' | 'subscription';
type State = 'new' | 'active' | 'closed';
type ChildPending = 'none' | 'lazy' | 'promise';
type ReadFailure = 'none' | 'throw' | 'reject';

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
let listStarted = false;
let listRequired = false;
let itemRequired = false;
let loadableList = false;
let genericList = false;
let childPending: ChildPending = 'none';
let childTimeoutsAtExpiry = 0;
let listRead = false;
let readFailure: ReadFailure = 'none';
let listStopped = false;
let admitted = 0;
let admittedAtExpiry = 0;
let admissionExpired = false;
let listTimeouts = 0;
let childTimeouts = 0;
let listNulled = false;
let rootNulled = false;
let listAlive = true;
let descendantDone = false;
let descendantTimeouts = 0;
let pendingStarted = false;
let pendingAtExpiry = 0;
let capturedPendingTimeouts = 0;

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

export const beginList = (requiredList: boolean, requiredItem: boolean, loadable: boolean, generic: boolean, pendingSibling: boolean) => {
  if (state !== 'active' || !executing || listStarted || ticks - startedAt >= 2) return;
  listStarted = true;
  listRequired = requiredList;
  itemRequired = requiredItem;
  loadableList = loadable;
  genericList = generic;
  pendingStarted = pendingSibling;
};

export const readListEntry = (crossesDeadline: boolean, failure: ReadFailure) => {
  if (state !== 'active' || !listStarted || listRead || listStopped || admitted === 2) return;
  listRead = true;
  readFailure = failure;
  const expiresAt = startedAt + 2;
  if (admitted === 1 && crossesDeadline && expiresAt <= 3 && ticks < expiresAt) ticks = expiresAt;
};

export const admitListEntry = (pending: ChildPending) => {
  if (state !== 'active' || !listRead || listStopped) return;
  const late = ticks - startedAt >= 2;
  if (late) {
    admissionExpired = true;
    admittedAtExpiry = admitted;
    childTimeoutsAtExpiry = childTimeouts;
    pendingAtExpiry = pendingStarted ? 1 : 0;
  }
  if (late) {
    listAlive = false;
    listTimeouts += 1;
    if (listAlive && admitted > 0 && childPending !== 'none' && childTimeouts === 0) childTimeouts += 1;
    capturedPendingTimeouts = pendingAtExpiry;
    listNulled = true;
    rootNulled = listRequired;
    listStopped = true;
    return;
  }
  listRead = false;
  if (readFailure !== 'none') {
    listNulled = true;
    rootNulled = listRequired;
    listStopped = true;
    return;
  }
  if (admitted === 0) childPending = pending;
  admitted += 1;
  if (late) {
    childTimeouts += 1;
    if (itemRequired) {
      listNulled = true;
      rootNulled = listRequired;
    }
    listStopped = true;
  }
};

export const recordChildTimeout = () => {
  if (state !== 'active' || !listAlive || admitted !== 1 || childPending === 'none' || childTimeouts !== 0) return;
  if (ticks - startedAt < 2) return;
  childTimeouts = 1;
};

export const dispatchQueuedDescendant = () => {
  if (state !== 'active' || !listStarted || admitted === 0 || descendantDone || !listAlive) return;
  if (!listStopped && admitted < 2) return;
  descendantDone = true;
  if (ticks - startedAt >= 2) descendantTimeouts += 1;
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

/* @ref LLP 0023#absolute-deadline */
export const deadlineAfterStart = () => !expired || ticks - startedAt >= 2;
/* @ref LLP 0023#absolute-deadline */
export const keepsOriginDeadline = () => startedAt === origin;
/* @ref LLP 0023#absolute-deadline */
export const deadlineEmitsTimeout = () => !expired || timedOut;
/* @ref LLP 0023#absolute-deadline */
export const observesAbsoluteDeadline = () => !initial && emitted === 0 || lastDelivery - startedAt < 2;
/* @ref LLP 0023#absolute-deadline */
export const noLateDelivery = () => !expired && !disconnect || emitted === cutoff;
/* @ref LLP 0023#absolute-deadline */
export const closesOnce = () => state !== 'closed' || closes === 1;
/* @ref LLP 0023#timeout-response */
export const inputTimeoutOmitsData = () => !expired || executing || !timeoutData;
/* @ref LLP 0023#timeout-response */
export const executionTimeoutKeepsCompleted = () => !expired || !executing || timeoutData && keptFirstField === firstFieldDone;
/* @ref LLP 0023#timeout-response */
export const executionTimeoutHasUnfinishedPath = () => !expired || !executing || timeoutPath;

/* @ref LLP 0023#list-admission-timeout */
export const listAdmissionOwnsExpiry = () => !admissionExpired ||
  listStopped && listNulled && rootNulled === listRequired &&
  listTimeouts === 1 && admitted === admittedAtExpiry;

/* @ref LLP 0023#list-admission-timeout */
export const listExpiryCutsOffQueuedDescendants = () => listTimeouts === 0 ||
  descendantTimeouts === 0 && childTimeouts <= childTimeoutsAtExpiry;

/* @ref LLP 0023#list-admission-timeout */
export const listExpiryKeepsRecordedChildTimeout = () => listTimeouts === 0 || childTimeouts >= childTimeoutsAtExpiry;

/* @ref LLP 0023#list-admission-timeout */
export const listExpiryKeepsCapturedPending = () => listTimeouts === 0 || capturedPendingTimeouts === pendingAtExpiry;
