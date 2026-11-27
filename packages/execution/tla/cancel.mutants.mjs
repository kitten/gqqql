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
];
