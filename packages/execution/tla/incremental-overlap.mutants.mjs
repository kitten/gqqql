export default [
  {
    name: 'inline independent groups when a bridge connects other groups',
    property: 'Partition',
    find: 'Eligible(g) ==\n  /\\ Keys(g) # {}',
    replace: 'Eligible(g) ==\n  /\\ shape # "bridge" /\\ Keys(g) # {}',
  },
  {
    name: 'count a repeated inner directive as a second field owner',
    property: 'Partition',
    find: 'THEN RawKeys(g) \\ {"d"} ELSE RawKeys(g)',
    replace: 'THEN RawKeys(g) ELSE RawKeys(g)',
  },
  {
    name: 'attach child data to the announcement position',
    property: 'Placement',
    find: 'IF shape \\in {"child", "repeat"} THEN <<"author">> ELSE <<>>',
    replace: '<<>>',
  },
  {
    name: 'release live sibling reservations at the first publication',
    property: 'Retained',
    find: "reserved' = reserved - Cardinality(buffered)",
    replace: "reserved' = 0",
  },
  {
    name: 'repeat a later timeout after selective recollection',
    property: 'DeadlineOnce',
    find: 'ELSE <<>>) \\o order',
    replace: 'ELSE <<>>) \\o order \\o <<"d">>',
  },
  {
    name: 'append an overflowing split after all immediate fields',
    property: 'OverflowOrder',
    find: 'ELSE <<"a", "b", "end">>',
    replace: 'ELSE <<"a", "end", "b">>',
  },
  {
    name: 'append independent overflow after the split fields',
    property: 'OverflowOrder',
    find: 'Prefix \\o RowOrder("left")',
    replace: 'RowOrder("left") \\o Prefix',
  },
  {
    name: 'inline an overflowing inner defer at the later repeated spread',
    property: 'OverflowOrder',
    find: 'RepeatOrder == Prefix \\o <<"a">>',
    replace: 'RepeatOrder == <<"a">> \\o Prefix',
  },
  {
    name: 'leave a full queue waiting for capacity before starting work',
    property: 'Terminates',
    find: 'Demand ==\n  /\\ phase = "queued"',
    replace: 'Demand ==\n  /\\ phase = "queued" /\\ reserved < cap',
  },
].map(mutant => ({
  ...mutant,
  file: 'IncrementalOverlap.tla',
  module: 'IncrementalOverlap.tla',
}));
