/*
 * LLP 0018. A bounded count includes both invocations of a shared fragment.
 * Each comparison charges before work. The last error stops validation.
 */
type Phase = 'expansion' | 'validation' | 'rejected' | 'accepted';

let phase: Phase = 'expansion';
let occurrences = 0;
let spreads = 0;
let comparisons = 0;
let errors = 0;

export const countSpread = (size: 1 | 2) => {
  if (phase !== 'expansion' || spreads === 2) return;
  spreads += 1;
  occurrences += size;
  if (occurrences > 3) phase = 'rejected';
};

export const compare = () => {
  if (phase !== 'validation') return;
  if (comparisons === 2) {
    phase = 'rejected';
    return;
  }
  comparisons += 1;
};

export const report = () => {
  if (phase !== 'validation') return;
  errors += 1;
  if (errors === 2) phase = 'rejected';
};

export const validate = () => {
  if (phase === 'expansion' && spreads === 2) phase = 'validation';
};

export const finish = () => {
  if (phase !== 'validation') return;
  phase = errors === 0 ? 'accepted' : 'rejected';
};

/** @terminating */
export const finished = () => phase === 'accepted' || phase === 'rejected';

/* @ref LLP 0023#validation-cutoffs */
export const boundedExpansion = () => phase === 'expansion' || phase === 'rejected' || occurrences <= 3;
/* @ref LLP 0023#validation-cutoffs */
export const boundedComparisons = () => comparisons <= 2;
/* @ref LLP 0023#validation-cutoffs */
export const boundedErrors = () => errors < 2 || phase === 'rejected';
