export default [
  {
    name: 'launch a ready child while a shallower resolver is running',
    file: 'BreadthSchedule.tla',
    module: 'Breadth.tla',
    property: 'WaveOrder',
    find: '/\\ AtFrontier(ready, job)',
    replace: '/\\ TRUE',
  },
  {
    name: 'dispatch only one parent to the batch resolver',
    file: 'BreadthSchedule.tla',
    module: 'Breadth.tla',
    property: 'WholeBatch',
    find: 'LET batch == Peers(ready, job) IN',
    replace: 'LET batch == {job} IN',
  },
];
