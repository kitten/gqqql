/*
 * LLP 0015. Models admission by trusted-documents.ts and index.ts.
 * Two runner schemas, one registration, and one request per run.
 */
type Stage = 'source' | 'parsed' | 'validated' | 'planned';
type Digest = 'pending' | 'matching' | 'mismatch';
type RequestKind = 'registered' | 'unknown' | 'queryText';

let stage: Stage = 'source';
let digest: Digest = 'pending';
let schema = 0;
let published = false;
let registeredSchema = 0;
let publishedPlanned = false;
let publishedMatching = false;
let seeded = false;
let cached = false;
let prepared = false;
let attempted = false;
let served = false;
let servedSchema = 0;
let servedKind: RequestKind = 'registered';
let servedCached = false;
let servedPrepared = false;

export const parseSource = () => {
  if (published || stage !== 'source') return;
  stage = 'parsed';
};

export const validateDocument = () => {
  if (published || stage !== 'parsed') return;
  stage = 'validated';
};

export const planOperations = () => {
  if (published || stage !== 'validated') return;
  stage = 'planned';
};

export const seedCache = (eligible: boolean) => {
  if (published || stage !== 'planned' || seeded) return;
  seeded = true;
  cached = true;
  prepared = eligible;
};

export const evictCache = () => {
  if (!published || !cached || attempted) return;
  cached = false;
  prepared = false;
};

export const verifyDigest = (outcome: 'matching' | 'mismatch') => {
  if (digest !== 'pending') return;
  digest = outcome;
};

export const publish = () => {
  const planned = stage === 'planned';
  const matching = digest === 'matching';
  if (published || !planned || !matching) return;
  publishedPlanned = planned;
  publishedMatching = matching;
  registeredSchema = schema;
  published = true;
};

export const replaceSchema = () => {
  if (!published || schema !== 0 || attempted) return;
  schema = 1;
};

export const request = (kind: RequestKind) => {
  if (attempted) return;
  const accepted = published && registeredSchema === schema && kind === 'registered';
  attempted = true;
  served = accepted;
  servedSchema = schema;
  servedKind = kind;
  servedCached = accepted && cached;
  servedPrepared = accepted && prepared;
};

/* @ref LLP 0023#registered-operations */
export const requiresPlan = () => !published || publishedPlanned;
/* @ref LLP 0023#registered-operations */
export const requiresMatchingDigest = () => !published || publishedMatching;
/* @ref LLP 0023#registered-operations */
export const usesCurrentSchema = () => !served || servedSchema === registeredSchema;
/* @ref LLP 0023#registered-operations */
export const acceptsOnlyKnownId = () => !served || servedKind === 'registered';
/* @ref LLP 0023#registered-operations */
export const preparedRequiresCached = () => !prepared || cached;
/* @ref LLP 0023#registered-operations */
export const servedCachedRequiresServed = () => !servedCached || served && cached;
/* @ref LLP 0023#registered-operations */
export const servedPreparedRequiresServed = () => !servedPrepared || served && prepared;

/** @terminating */
export const finished = () => attempted && (published || stage === 'planned') && digest !== 'pending';
