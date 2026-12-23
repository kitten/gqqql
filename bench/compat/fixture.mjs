import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const assets = [
  ['bench/compat/probe.mjs', ['probe.mjs']],
  ['bench/compat/directive-consumers.mjs', ['directive-consumers.mjs']],
  ['bench/compat/server-requests.mjs', ['server-requests.mjs']],
  ['bench/compat/extra-consumers.mjs', ['extra-consumers.mjs']],
  ['bench/compat/argument-workloads.mjs', ['argument-workloads.mjs', 'bench/compat/argument-workloads.mjs']],
  ['bench/compat/mercurius-workloads.mjs', ['mercurius-workloads.mjs', 'bench/compat/mercurius-workloads.mjs']],
  ['bench/runner-security.mjs', ['bench/runner-security.mjs']],
  ['bench/scoreboard-http.mjs', ['bench/scoreboard-http.mjs']],
  ['bench/scoreboard-fixtures.mjs', ['bench/scoreboard-fixtures.mjs']],
  ['bench/scoreboard-output.mjs', ['bench/scoreboard-output.mjs']],
  ['bench/execution-workloads.ts', ['bench/execution-workloads.ts']],
];

export function stageFixture(root, destination, shim) {
  for (const [source, targets] of assets) {
    for (const target of targets) {
      const path = join(destination, target);
      mkdirSync(dirname(path), { recursive: true });
      copyFileSync(join(root, source), path);
    }
  }
  if (shim) copyFileSync(join(root, 'bench/compat/probe-types.mts.fixture'), join(destination, 'probe-types.mts'));
}
