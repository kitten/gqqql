/*
 * LLP 0009 and LLP 0012. Models the response stream and unsubscribe
 * (§6.2.3.2–§6.2.3.3) for packages/execution/src/index.ts (planned executor
 * entry point). See README.md for the two-event bound.
 */

type EventId = 1 | 2;
type Response = { id: EventId; payload: number };

let open = true;
let pulling = false;
let accepted = 0;
let acceptedAtClose = 0;
let running = new Set<EventId>();
let ready = new Map<EventId, number>();
let cancelled = new Set<EventId>();
let runningAtClose = new Set<EventId>();
let emitted: Response[] = [];
let emittedAtClose = 0;

const payloadOf = (id: EventId) => id * 10;

export const pull = () => {
  if (!open || pulling || accepted === 2) return;
  pulling = true;
};

export const accept = (id: EventId) => {
  if (!pulling || id !== accepted + 1) return;
  pulling = false;
  if (!open) return;
  accepted += 1;
  running.add(id);
};

export const complete = (id: EventId) => {
  if (!running.has(id)) return;
  running.delete(id);
  if (!open) return;
  ready.set(id, payloadOf(id));
};

export const emit = (id: EventId) => {
  if (id !== emitted.length + 1 || !ready.has(id)) return;
  const response = { id, payload: ready.get(id)! };
  ready.delete(id);
  if (open) emitted.push(response);
};

export const unsubscribe = () => {
  if (!open) return;
  runningAtClose = running;
  cancelled = running;
  acceptedAtClose = accepted;
  emittedAtClose = emitted.length;
  open = false;
};

/** @terminating */
export const finished = () => !open && !pulling && running.size === 0;

/* @ref LLP 0023#subscription-responses */
export const orderedResponses = () => emitted.every((response, index) => response.id === index + 1);

/* @ref LLP 0023#subscription-responses */
export const eventResultsIsolated = () => emitted.every(response => response.payload === payloadOf(response.id));

/* @ref LLP 0023#subscription-closure */
export const inFlightCancelled = () => open || cancelled === runningAtClose;

/* @ref LLP 0023#subscription-closure */
export const noEmissionAfterClose = () => open || emitted.length === emittedAtClose;

/* @ref LLP 0023#subscription-closure */
export const noEventAfterClose = () => open || accepted === acceptedAtClose;
