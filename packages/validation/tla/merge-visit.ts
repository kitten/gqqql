/*
 * packages/validation/src/merge.ts, LLP 0008, Spec §5.3.2.
 * One authored scope has three selections and a contributor scan with
 * no matching field names. A second binding misses the summary cache.
 * In a separate merged union, two local x fields differ on arguments.
 * A second root may supply an incompatible x. An earlier y conflict
 * may be local to the first root. Only the first error is observable.
 */
type Binding = 1 | 2;
let visits: Binding[] = [];
let summaries: Binding[] = [];
let scanned = false;
let remaining = 3;
let aborted = false;

export const visit = (binding: Binding) => {
  if (visits.length === 3 || aborted) return;
  visits = [...visits, binding];
  if (summaries.includes(binding)) return;
  if (scanned) {
    if (remaining < 4) {
      aborted = true;
      return;
    }
    remaining -= 4;
  }
  scanned = true;
  summaries = [...summaries, binding];
};

let earlier = false;
let incompatible = false;
let diagnostic: 'none' | 'local' | 'shape' | 'arguments' = 'none';

export const compare = (firstLocal: boolean, differentShape: boolean) => {
  if (diagnostic !== 'none') return;
  earlier = firstLocal;
  incompatible = differentShape;
  if (firstLocal) diagnostic = 'local';
  else if (differentShape) diagnostic = 'shape';
  else diagnostic = 'arguments';
};

/** @terminating */
export const finished = () => (visits.length === 3 || aborted) && diagnostic !== 'none';

/* @ref LLP 0023#merge-reuse */
export const repeatScanBounded = () =>
  aborted === (visits.includes(1) && visits.includes(2)) && summaries.length <= 1;

/* @ref LLP 0023#merge-reuse */
export const firstIssueAgrees = () =>
  diagnostic === 'none' || (earlier ? diagnostic === 'local' :
    incompatible ? diagnostic === 'shape' : diagnostic === 'arguments');
