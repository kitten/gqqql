export default [
  { name: 'publish after validation but before planning', property: 'requiresPlan',
    find: "published || !planned ||", replace: "published || stage !== 'validated' ||" },
  { name: 'publish after a digest mismatch', property: 'requiresMatchingDigest',
    find: "|| !matching) return;", replace: "|| digest === 'pending') return;" },
  { name: 'serve a registration created for the old runner schema', property: 'usesCurrentSchema',
    find: "published && registeredSchema === schema && kind", replace: "published && kind" },
  { name: 'admit arbitrary request text with an existing registry', property: 'acceptsOnlyKnownId',
    find: "kind === 'registered';", replace: "kind !== 'unknown';" },
];
