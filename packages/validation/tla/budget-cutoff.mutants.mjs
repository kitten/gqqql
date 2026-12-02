export default [
  { name: 'let repeated spreads exceed the expansion budget', property: 'boundedExpansion',
    find: 'occurrences > 3) phase', replace: 'occurrences > 4) phase' },
  { name: 'perform an extra comparison', property: 'boundedComparisons',
    find: 'comparisons === 2)', replace: 'comparisons === 3)' },
  { name: 'keep validating after the final report', property: 'boundedErrors',
    find: 'if (errors === 2) phase', replace: 'if (errors === 3) phase' },
];
