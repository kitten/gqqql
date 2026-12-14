/*
 * LLP 0016 and LLP 0018. Models Spec §5 admission in document.ts,
 * admission.ts and operation.ts. Three requests probe one retained parent.
 * An unrelated owner uses separate evidence outside this projection.
 */
type Probe = 'standard' | 'A' | 'B' | 'AB' | 'newB' | 'invalid' | 'errorB' | 'cutoff'
  | 'source' | 'profile' | 'policy' | 'schema' | 'hooks' | 'operation' | 'evicted' | 'foreign';

let step = 0;
let attempted = false;
let parserHit = false;
let stampHit = false;
let recipeHit = false;
let source = false;
let profile = false;
let policy = false;
let schema = false;
let hooks = false;
let operation = false;
let owned = false;
let applicable = false;
let evicted = false;

/* Positions represent standard, A, B and a fresh function also named B. */
const empty = [false, false, false, false];
let required = empty;
let completed = empty;
let expected = empty;
let previous = empty;
let ran = empty;
let successful = empty;
let accepted = false;

let boundSkipped = false;
let boundOwned = false;
let boundUsesSpreads = false;
let expanded = 0;
let schemaAttempt = false;
let nativeDefinitions = false;
let typeChecked = false;
/* Original graph, deliberate profile variant, foreign profile, replaced map. */
let variant = 0;
let originalOwner = false;
let sameSchemaProof = false;
let schemaValidationEnabled = false;
let schemaValidationRun = false;

export const admitSchema = (native: boolean, typed: boolean, same: boolean, enabled: boolean, shape: 0 | 1 | 2 | 3) => {
  if (attempted) return;
  attempted = true;
  schemaAttempt = true;
  nativeDefinitions = native;
  typeChecked = typed;
  variant = shape;
  originalOwner = same;
  sameSchemaProof = same && (shape === 0 || shape === 1);
  schemaValidationEnabled = enabled;
  schemaValidationRun = enabled && !(nativeDefinitions && typeChecked && sameSchemaProof);
};

export const useBound = (authored: 1 | 2 | 3, padding: 0 | 1, spreads: boolean, runnerOwned: boolean) => {
  if (attempted) return;
  attempted = true;
  boundOwned = runnerOwned;
  boundUsesSpreads = spreads;
  expanded = authored + (spreads ? 2 : 0);
  const upper = authored + padding;
  boundSkipped = boundOwned && !boundUsesSpreads && upper <= 2;
};

export const request = (probe: Probe) => {
  if (step === 3 || attempted && step === 0) return;
  attempted = true;
  step += 1;
  source = probe !== 'source';
  profile = probe !== 'profile';
  policy = probe !== 'policy';
  schema = probe !== 'schema';
  hooks = probe !== 'hooks';
  operation = probe !== 'operation';
  evicted = probe === 'evicted';
  owned = probe !== 'foreign' && !evicted;
  parserHit = owned && source && profile && policy;
  applicable = parserHit && schema && hooks;

  const both = probe === 'AB' || probe === 'errorB' || probe === 'cutoff';
  required = [true, both || probe === 'A', both || probe === 'B', probe === 'newB'];
  previous = completed;
  const missing = required.map((need, i) => need && !(applicable && previous[i]));
  stampHit = applicable && !missing.some(work => work);
  recipeHit = stampHit && operation;
  ran = missing;

  /* A cutoff interrupts all pending work. An error belongs to one rule. */
  successful = probe === 'cutoff' ? empty : [probe !== 'invalid', true, probe !== 'errorB', true];
  accepted = ran.every((work, i) => !work || successful[i]);
  completed = evicted ? empty : previous.map((pass, i) =>
    pass || applicable && ran[i] && successful[i]);

  /* Reference history uses requirements and outcomes independently
   * of the chosen schedule, admission decision and stamp. */
  expected = evicted ? empty : expected.map((pass, i) =>
    pass || applicable && required[i] && successful[i]);
};

/** @terminating */
export const finished = () => attempted && (step === 0 || step === 3);

export const exactParserProof = () => parserHit === (owned && source && profile && policy);
export const exactOwner = () => applicable === (parserHit && schema && hooks);
export const exactValidationStamp = () => stampHit ===
  (applicable && required.every((need, i) => !need || previous[i]));
export const exactRecipe = () => recipeHit === (stampHit && operation);
export const onlyMissing = () => ran.every((work, i) =>
  work === (required[i] && !(applicable && previous[i])));

export const permanentPasses = () => completed === expected;
export const completeAdmission = () => step === 0 || accepted ===
  required.every((need, i) => !need || applicable && previous[i] || successful[i]);

export const safeBoundSkip = () => !boundSkipped || boundOwned && !boundUsesSpreads && expanded <= 2;
export const exactSchemaValidation = () => !schemaAttempt ||
  schemaValidationRun === (schemaValidationEnabled && !(nativeDefinitions && typeChecked && originalOwner && variant < 2));
