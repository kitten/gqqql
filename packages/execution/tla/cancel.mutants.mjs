export default [
  {
    name: 'signal a live sibling on subtree abandonment',
    property: 'abortScope',
    find: "siblingAborted = reason === 'abort';",
    replace: 'siblingAborted = true;',
  },
  {
    name: 'forget iterator return when stopping an open source',
    property: 'returnExactlyOnce',
    find: "calls += 1;\n    iterator = 'returning';",
    replace: "iterator = 'closed';",
  },
  {
    name: 'yield a pending pull after cancellation',
    property: 'noLateValue',
    find: "if (stopped === 'none') values += 1;",
    replace: 'values += 1;',
  },
  {
    name: 'skip the synchronous prefix after a live pull resumes',
    property: 'resumedPrefix',
    find: 'prefixRuns += 1;',
    replace: 'prefixRuns += 0;',
  },
  {
    name: 'run a synchronous prefix when a canceled pull settles',
    property: 'resumedPrefix',
    find: '    prefixRuns += 1;\n  }',
    replace: '  }\n  prefixRuns += 1;',
  },
];
