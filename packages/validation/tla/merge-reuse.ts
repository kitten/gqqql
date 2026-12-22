/*
 * packages/validation/src/merge.ts, LLP 0008. Cache keys around Spec §5.3.2,
 * not field validity. Two authored scopes each contain the same two spreads.
 * A scope may be visited with either of two distinct substitution identities.
 * Merged children [Early, Late] and [Late, Early] have fixed first conflicts
 * G and F respectively. Explore three visits, including repeated scopes.
 * The same pair of roots has an inter-root spread mismatch in full mode
 * and compatible shapes in exclusive mode. Check both orders of reuse.
 * With one named fragment, an operation starts at depth zero and a
 * definition starts at depth one. Only a new binding consumes depth.
 * Two standalone forwarders each call their target twice. Both sibling
 * pairs disagree. The tail's mismatch is encountered first from either root.
 */
type Site = 1 | 2;
let visits: Site[] = [];
let accounted: Site[] = [];
let requested: Site[] = [];
let grouped: Site[] = [];
let work = 0;
let stopped = false;

export const group = (site: Site, binding: Site) => {
  if (visits.length === 3 || stopped) return;
  visits = [...visits, site];
  if (!accounted.includes(site)) {
    accounted = [...accounted, site];
    work += 3;
    if (work > 5) {
      stopped = true;
      return;
    }
  }
  requested = [...requested, binding];
  const bindingKey = binding;
  if (!grouped.includes(bindingKey)) grouped = [...grouped, bindingKey];
};

let orders: Site[] = [];
let entered: Site[] = [];
let reportedF = false;
let reportedG = false;

export const merge = (earlyFirst: boolean) => {
  if (orders.length === 3) return;
  const order = earlyFirst ? 1 : 2;
  orders = [...orders, order];
  const key = order;
  if (!entered.includes(key)) {
    entered = [...entered, key];
    if (earlyFirst) reportedG = true;
    else reportedF = true;
  }
};

let buckets: Site[] = [];
let checked: Site[] = [];
let blocked: Site[] = [];
let shapes: Site[] = [];

export const exclusive = (shapeOnly: boolean) => {
  if (buckets.length === 2) return;
  const mode = shapeOnly ? 2 : 1;
  buckets = [...buckets, mode];
  const modeKey = mode;
  let conflict = blocked.includes(modeKey);
  if (!checked.includes(modeKey)) {
    checked = [...checked, modeKey];
    conflict = !shapeOnly;
    if (conflict) blocked = [...blocked, modeKey];
  }
  if (!conflict) shapes = [...shapes, mode];
};

let definitionRoot = false;
let knownBinding = false;
let resolution: 'pending' | 'bound' | 'aborted' | 'skipped' = 'pending';

export const bind = (definition: boolean, cached: boolean) => {
  if (resolution !== 'pending') return;
  definitionRoot = definition;
  knownBinding = cached;
  const depth = definition ? 1 : 0;
  if (!cached && depth >= 1) resolution = 'aborted';
  else resolution = 'bound';
};

let forwarders: Site[] = [];
let tailConflict: 0 | 2 = 0;
let tailChecks = 0;
let firstConflict: 0 | 1 | 2 = 0;

export const forward = (root: Site) => {
  if (forwarders.includes(root)) return;
  forwarders = [...forwarders, root];
  if (tailConflict === 0) {
    tailChecks += 1;
    tailConflict = 2;
  }
  firstConflict = tailConflict;
};

/** @terminating */
export const finished = () => (visits.length === 3 || stopped) && orders.length === 3 && buckets.length === 2 &&
  resolution !== 'pending' && forwarders.length === 2;

/* @ref LLP 0023#merge-reuse */
export const selectionChargesAgree = () =>
  visits.length === 0 || (visits.includes(1) && visits.includes(2)
    ? stopped : !stopped && work === 3);

/* @ref LLP 0023#merge-reuse */
export const groupingCountsAgree = () =>
  grouped.includes(1) === requested.includes(1) &&
  grouped.includes(2) === requested.includes(2) &&
  grouped.length === (requested.includes(1) ? 1 : 0) + (requested.includes(2) ? 1 : 0);

/* @ref LLP 0023#merge-reuse */
export const orderedConflictsAgree = () =>
  reportedG === orders.includes(1) && reportedF === orders.includes(2);

/* @ref LLP 0023#merge-reuse */
export const shapeReplayAgrees = () =>
  !shapes.includes(1) && shapes.includes(2) === buckets.includes(2);

/* @ref LLP 0023#fragment-binding */
export const substitutionResolved = () =>
  resolution === 'pending' ||
  (definitionRoot && !knownBinding ? resolution === 'aborted' : resolution === 'bound');

/* @ref LLP 0023#fragment-binding */
export const forwardingAgrees = () =>
  forwarders.length === 0 || (tailChecks === 1 && firstConflict === 2);
