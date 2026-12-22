/*
 * LLP 0016 and LLP 0018. Models Spec §5 admission in document.ts,
 * admission.ts, operation.ts and validate.ts. Three requests probe one
 * retained parent. Unrelated owners use separate evidence.
 */
type Probe = 'standard' | 'A' | 'B' | 'AB' | 'newB' | 'invalid' | 'errorB' | 'cutoff'
  | 'literal' | 'rejected' | 'source' | 'profile' | 'policy' | 'schema' | 'hooks' | 'operation' | 'evicted' | 'foreign';

let step = 0;
let attempted = false;
let parserHit = false;
let stampHit = false;
let recipeHit = false;
let source = false;
let profile = false;
let policy = false;
let schema = false;
let operation = false;
let owned = false;
let applicable = false;
let evicted = false;

/* Zero is unbound. Implementations 1 and 2 bind the same typed occurrence. */
let binding = 0;
let expectedBinding = 0;
let priorBinding = 0;
let hooks = 0;
let needsBinding = false;
let bindingHit = false;
let bindingRan = false;
let bindingSucceeded = false;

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
  hooks = probe === 'hooks' ? 2 : 1;
  operation = probe !== 'operation';
  evicted = probe === 'evicted';
  owned = probe !== 'foreign' && !evicted;
  parserHit = owned && source && profile && policy;
  applicable = parserHit && schema;

  const both = probe === 'AB' || probe === 'errorB' || probe === 'cutoff';
  const ruleA = both || probe === 'A' || probe === 'hooks' || probe === 'rejected';
  required = [true, ruleA, both || probe === 'B', probe === 'newB'];
  previous = completed;
  const missing = required.map((need, i) => need && !(applicable && previous[i]));
  stampHit = applicable && !missing.some(work => work);
  ran = missing;

  needsBinding = probe !== 'standard' && probe !== 'operation';
  priorBinding = binding;
  const available = applicable && priorBinding === hooks;
  bindingHit = needsBinding && available;
  bindingRan = needsBinding && !available;
  bindingSucceeded = probe !== 'rejected' && probe !== 'cutoff';
  recipeHit = stampHit && !needsBinding && operation;

  /* A cutoff interrupts all pending work. An error belongs to one rule. */
  successful = probe === 'cutoff' ? empty : [probe !== 'invalid', true, probe !== 'errorB', true];
  const passed = ran.every((work, i) => !work || successful[i]) && (!bindingRan || bindingSucceeded);
  accepted = passed;
  binding = evicted ? 0 : applicable && bindingRan && passed ? hooks : priorBinding;
  completed = evicted ? empty : previous.map((pass, i) =>
    pass || applicable && ran[i] && successful[i]);

  /* Reference history uses requirements and outcomes independently
   * of the chosen schedule, admission decision and stamp. */
  const staticSuccess = required.every((need, i) => !need || previous[i] || successful[i]);
  expectedBinding = evicted ? 0 :
    applicable && needsBinding && bindingSucceeded && staticSuccess ? hooks : expectedBinding;
  expected = evicted ? empty : expected.map((pass, i) =>
    pass || applicable && required[i] && successful[i]);
};

/** @terminating */
export const finished = () => attempted && (step === 0 || step === 3);

/* @ref LLP 0023#admission-identity */
export const exactParserProof = () => parserHit === (owned && source && profile && policy);
/* @ref LLP 0023#admission-identity */
export const exactOwner = () => applicable === (parserHit && schema);
/* @ref LLP 0023#admission-identity */
export const exactValidationStamp = () => stampHit ===
  (applicable && required.every((need, i) => !need || previous[i]));
/* @ref LLP 0023#admission-identity */
export const exactRecipe = () => recipeHit === (stampHit && !needsBinding && operation);
/* @ref LLP 0023#admission-passes */
export const exactBinding = () => bindingHit ===
  (needsBinding && applicable && priorBinding === hooks);
/* @ref LLP 0023#admission-passes */
export const onlyMissingBinding = () => bindingRan ===
  (needsBinding && !(applicable && priorBinding === hooks));
/* @ref LLP 0023#admission-passes */
export const successfulBindings = () => binding === expectedBinding;
/* @ref LLP 0023#admission-passes */
export const onlyMissing = () => ran.every((work, i) =>
  work === (required[i] && !(applicable && previous[i])));

/* @ref LLP 0023#admission-passes */
export const permanentPasses = () => completed === expected;
/* @ref LLP 0023#admission-passes */
export const completeAdmission = () => step === 0 || accepted ===
  (required.every((need, i) => !need || applicable && previous[i] || successful[i]) &&
    (!needsBinding || applicable && priorBinding === hooks || bindingSucceeded));

/* @ref LLP 0023#admission-identity */
export const safeBoundSkip = () => !boundSkipped || boundOwned && !boundUsesSpreads && expanded <= 2;
/* @ref LLP 0023#admission-identity */
export const exactSchemaValidation = () => !schemaAttempt ||
  schemaValidationRun === (schemaValidationEnabled && !(nativeDefinitions && typeChecked && originalOwner && variant < 2));
