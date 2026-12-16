import type { AdmissionPolicy } from '../admission';

export function policy(
  maxExpandedSelections = Infinity,
  maxFieldMergeComparisons = Infinity,
): AdmissionPolicy {
  const depth = { maxDepth: Infinity, maxListDepth: Infinity, maxSelfReferences: Infinity };
  return {
    limits: {
      maxAliasesPerOperation: Infinity,
      maxDirectivesPerDocument: Infinity,
      maxDirectivesPerLocation: Infinity,
      maxIncrementalDirectives: Infinity,
      maxQueryRootKeys: Infinity,
      maxMutationRootKeys: Infinity,
      maxExpandedSelections,
      maxFieldMergeComparisons,
    },
    denyIntrospection: false,
    proofDepth: depth,
    maxListWidth: 0,
    safeTokens: 0,
    safeNesting: 0,
    safeRootTokens: 0,
    scopes: new Map(),
  };
}
