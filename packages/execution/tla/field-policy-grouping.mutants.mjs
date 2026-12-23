export default [
  {
    name: 'drop parent pageSize propagation into abstract child group (field-policies.ts pushChild)',
    property: 'ParentSizePropagates',
    find: '         abstractUnit == parentWeight[1] + pageSize * SumChild(childWeights)',
    replace: '         abstractUnit == parentWeight[1] + SumChild(childWeights)',
  },
  {
    name: 'charge wrong child member weight for merged narrowed slice',
    property: 'NarrowedSliceAgrees',
    find: '         narrowedUnit == parentWeight[1] + pageSize * childWeights[1]',
    replace: '         narrowedUnit == parentWeight[1] + pageSize * childWeights[2]',
  },
  {
    name: 'use wrong concrete object during DERIVED_GROUP_CAP fallback split',
    property: 'CapFallbackSound',
    find: '           THEN ObjectCost(1, pageSize, parentWeight, childWeights, TRUE) +',
    replace: '           THEN ObjectCost(3, pageSize, parentWeight, childWeights, TRUE) +',
  },
  {
    name: 'merge distinct-policy implementer into object 3 cost on unmerged branch',
    property: 'UnmergedSliceAgrees',
    find: '           ELSE ObjectCost(1, pageSize, parentWeight, childWeights, narrowedChild) +',
    replace: '           ELSE ObjectCost(3, pageSize, parentWeight, childWeights, narrowedChild) +',
  },
].map(mutant => ({
  ...mutant,
  file: 'FieldPolicyGrouping.tla',
  module: 'FieldPolicyGrouping.tla',
}));
