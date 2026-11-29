export default [
  {
    name: 'prepare a real resolver in an inline subtree',
    property: 'PreparedPurely',
    find: 'MayPrepareDefault(Ready \\ prepared, {Success}, job)',
    replace: 'MayPrepareDefault(Ready \\ prepared, {Success, SiblingResolver}, job)',
  },
  {
    name: 'publish inline work ahead of the logical depth frontier',
    property: 'PublicationAtFrontier',
    find: '/\\ AtFrontier(Ready, job)',
    replace: '/\\ TRUE',
  },
  {
    name: 'publish the failure first encountered in row order',
    property: 'FirstFailurePreserved',
    find: '/\\ InDefaultOrder(job)',
    replace: '/\\ TRUE',
  },
].map(mutant => ({ ...mutant, file: 'BreadthDefault.tla', module: 'BreadthDefault.tla' }));
