export default [
  {
    name: 'treat an objectLoader null as a nullable value in a non-null stream batch',
    property: 'LoaderNullEnforcesBoundary',
    scenario: 'nonNull',
    find: '  /\\ IF Required THEN',
    replace: '  /\\ IF Required /\\ ~fromLoader THEN',
  },
  {
    name: 'abort prefix item signals when a later item fails non-null',
    property: 'PrefixPreservedOnFailure',
    scenario: 'nonNull',
    find: '            IF j > i THEN TRUE ELSE signalAborted[j]]',
    replace: '            IF j # i THEN TRUE ELSE signalAborted[j]]',
  },
  {
    name: 'leave suffix items running when an earlier item fails non-null',
    property: 'SuffixCancelledOnFailure',
    scenario: 'nonNull',
    find: '            ELSE IF j > i /\\ itemState[j] \\in ActiveStates THEN "cancelled"',
    replace: '            ELSE IF FALSE THEN "cancelled"',
  },
  {
    name: 'emit staged children of a stream batch after a non-null failure',
    property: 'ValidBatchEmission',
    scenario: 'nonNull',
    find: '             IF failed # {} THEN {} ELSE {i \\in Items : stagedChild[i]}',
    replace: '             {i \\in Items : stagedChild[i]}',
  },
  {
    name: 'wait for cancelled suffix items before finishing a failed batch',
    property: 'EventuallyFinishes',
    scenario: 'nonNull',
    find: '  /\\ \\A i \\in Items : itemState[i] \\notin ActiveStates',
    replace: '  /\\ \\A i \\in Items : itemState[i] \\notin (ActiveStates \\cup {"cancelled"})',
  },
].map(mutant => ({
  ...mutant,
  file: 'StreamBatch.tla',
  module: 'StreamBatch.tla',
}));
