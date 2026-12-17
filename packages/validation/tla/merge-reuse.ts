/*
 * packages/validation/src/merge.ts, LLP 0008. Cache keys around Spec §5.3.2,
 * not field validity. Two authored scopes each contain the same two spreads.
 * A scope may be visited with either of two distinct substitution identities.
 * Merged children [Early, Late] and [Late, Early] have fixed first conflicts
 * G and F respectively. Explore three visits, including repeated scopes.
 * The same pair of roots has an inter-root spread mismatch in full mode
 * and compatible shapes in exclusive mode. Check both orders of reuse.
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
    if (work > 5) stopped = true;
  }
  if (!stopped) {
    requested = [...requested, binding];
    const bindingKey = binding;
    if (!grouped.includes(bindingKey)) grouped = [...grouped, bindingKey];
  }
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

/** @terminating */
export const finished = () => (visits.length === 3 || stopped) && orders.length === 3 && buckets.length === 2;

export const selectionChargesAgree = () =>
  visits.length === 0 || (visits.includes(1) && visits.includes(2)
    ? stopped : !stopped && work === 3);

export const groupingCountsAgree = () =>
  grouped.includes(1) === requested.includes(1) &&
  grouped.includes(2) === requested.includes(2) &&
  grouped.length === (requested.includes(1) ? 1 : 0) + (requested.includes(2) ? 1 : 0);

export const orderedConflictsAgree = () =>
  reportedG === orders.includes(1) && reportedF === orders.includes(2);

export const shapeReplayAgrees = () =>
  !shapes.includes(1) && shapes.includes(2) === buckets.includes(2);
