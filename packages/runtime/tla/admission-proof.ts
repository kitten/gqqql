/*
 * LLP 0018. A positive parser proof and validation stamp for one stored AST.
 * Each identity can match independently. Foreign ASTs have no proof.
 */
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
let configuredRules = false;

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

export const request = (
  sameSource: boolean, sameProfile: boolean, samePolicy: boolean, sameSchema: boolean,
  sameOperation: boolean, runnerOwned: boolean, hasConfiguredRules: boolean,
) => {
  if (attempted) return;
  attempted = true;
  source = sameSource;
  profile = sameProfile;
  policy = samePolicy;
  schema = sameSchema;
  operation = sameOperation;
  owned = runnerOwned;
  configuredRules = hasConfiguredRules;
  parserHit = owned && source && profile && policy;
  stampHit = parserHit && schema && !configuredRules;
  recipeHit = stampHit && operation;
};

/** @terminating */
export const finished = () => attempted;

export const exactParserProof = () => !parserHit || owned && source && profile && policy;
export const exactValidationStamp = () => !stampHit || parserHit && schema && !configuredRules;
export const exactRecipe = () => !recipeHit || stampHit && operation;

export const safeBoundSkip = () => !boundSkipped || boundOwned && !boundUsesSpreads && expanded <= 2;
export const exactSchemaValidation = () => !schemaAttempt ||
  schemaValidationRun === (schemaValidationEnabled && !(nativeDefinitions && typeChecked && originalOwner && variant < 2));
