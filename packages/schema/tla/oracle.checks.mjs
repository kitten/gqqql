export default () => ({
  'SdlBuildTypeSystem.tla': { imports: ['TypeSystem'] },
  'SdlBuildExtensions.tla': {
    imports: ['TypeSystem'],
    scenarios: Object.fromEntries(
      ['ordered', 'collision', 'history', 'repair', 'implicit', 'explicit',
        'interface', 'input', 'enum', 'scalar', 'cycle', 'reserved']
        .map(name => [name, `CONSTANT Scenario = "${name}"`]),
    ),
  },
});
