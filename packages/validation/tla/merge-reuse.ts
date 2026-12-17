/*
 * packages/validation/src/merge.ts, LLP 0008. Cache keys around Spec §5.3.2,
 * not field validity. Two authored scopes each contain the same two spreads.
 * Merged children [Early, Late] and [Late, Early] have fixed first conflicts
 * G and F respectively. Explore three visits, including repeated scopes.
 * For exclusive shapes, site 1 conflicts in its full bucket and site 2
 * passes. Only site 2 may continue to the shape-only walk, even on reuse.
 */
type Site = 1 | 2;
let visits: Site[] = [];
let accounted: Site[] = [];
let grouped = false;
let work = 0;
let stopped = false;

export const group = (site: Site) => {
  if (visits.length === 3 || stopped) return;
  visits = [...visits, site];
  if (!accounted.includes(site)) {
    accounted = [...accounted, site];
    work += 3;
    if (work > 5) stopped = true;
  }
  if (!grouped && !stopped) grouped = true;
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

export const exclusive = (site: Site) => {
  if (buckets.length === 2) return;
  buckets = [...buckets, site];
  let conflict = blocked.includes(site);
  if (!checked.includes(site)) {
    checked = [...checked, site];
    conflict = site === 1;
    if (conflict) blocked = [...blocked, site];
  }
  if (!conflict) shapes = [...shapes, site];
};

/** @terminating */
export const finished = () => (visits.length === 3 || stopped) && orders.length === 3 && buckets.length === 2;

export const selectionChargesAgree = () =>
  visits.length === 0 || (visits.includes(1) && visits.includes(2)
    ? stopped : !stopped && work === 3 && grouped);

export const orderedConflictsAgree = () =>
  reportedG === orders.includes(1) && reportedF === orders.includes(2);

export const shapeReplayAgrees = () =>
  !shapes.includes(1) && shapes.includes(2) === buckets.includes(2);
