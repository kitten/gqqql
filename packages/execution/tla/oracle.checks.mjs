import { readFileSync } from 'node:fs';

export default oracle => ({
  'LoaderScope.tla': {
    scenarios: Object.fromEntries(
      ['success', 'failure', 'cancel', 'deadline', 'mutation', 'defer', 'stream', 'event']
        .map(name => [name, `CONSTANT Scenario = "${name}"`]),
    ),
  },
  'BreadthConformance.tla': {
    imports: ['Fixtures', 'GraphQLResponse', 'Reference'],
    stack: 'huge',
    scenarios: Object.fromEntries(
      [...readFileSync(new URL('Fixtures.tla', oracle), 'utf8').matchAll(/^  (\w+) \|-> \[$/gm)]
        .map(([, name]) => [name, `CONSTANT FixtureName = "${name}"`]),
    ),
  },
  'IncrementalDefer.tla': {
    imports: ['Defer'],
    scenarios: { defer: 'CONSTANTS Scenario = "defer" NonNullItems = TRUE' },
  },
  'IncrementalStream.tla': {
    imports: ['Stream'],
    scenarios: {
      nonNull: 'CONSTANTS Scenario = "stream" NonNullItems = TRUE',
      nullable: 'CONSTANTS Scenario = "stream" NonNullItems = FALSE',
    },
  },
  'StreamBatch.tla': {
    scenarios: {
      nonNull: 'CONSTANT Required = TRUE',
      nullable: 'CONSTANT Required = FALSE',
    },
  },
});
