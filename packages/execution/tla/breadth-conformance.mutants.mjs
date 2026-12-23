import scheduleMutants from './breadth.mutants.mjs';

export default [
  ...scheduleMutants.map(mutant => ({ ...mutant, scenario: 'lists' })),
  {
    name: 'dispatch later mutation roots before earlier roots finish',
    file: 'BreadthConformance.tla',
    scenario: 'mutationRoot',
    property: 'Refines',
    find: 'Ref!EarlierRootsComplete(fixture, outcomes, job.path[1])',
    replace: 'TRUE',
  },
  {
    name: 'omit execution errors from the published response',
    file: 'BreadthConformance.tla',
    scenario: 'leaves',
    property: 'Refines',
    find: "sentErrors' = errors",
    replace: "sentErrors' = <<>>",
  },
].map(mutant => ({ ...mutant, module: 'BreadthConformance.tla' }));
