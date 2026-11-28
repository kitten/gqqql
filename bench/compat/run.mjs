import { spawnSync } from 'node:child_process';
import { accessSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const prepareMercurius = process.argv.includes('--prepare-mercurius');
const [mode, checkout, ...extra] = process.argv.slice(2).filter(arg => arg !== '--prepare-mercurius');
if (!['baseline', 'shim'].includes(mode) || extra.length || (mode === 'baseline' && checkout)) {
  throw new Error('Usage: pnpm --filter ./bench run compat <baseline|shim> [built gqqql checkout] [--prepare-mercurius]');
}

const readManifest = directory => JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
const { devDependencies: bench } = readManifest(join(root, 'bench'));
const fixture = mkdtempSync(join(tmpdir(), 'gqqql-compat-'));
console.log('Compatibility fixture:', fixture);

function run(command, args, cwd = fixture, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const dependencies = {
  '@apollo/server': '5.5.2',
  '@envelop/core': '6.0.1',
  '@graphql-tools/schema': '11.0.10',
  fastify: '5.12.8',
  'graphql-http': '1.23.1',
  'graphql-ws': '6.4.3',
  mercurius: '16.13.0',
  ws: '8.23.0',
  graphql: bench.graphql,
  'graphql-yoga': bench['graphql-yoga'],
  vitest: bench.vitest,
};
const overrides = {};
if (prepareMercurius) {
  dependencies.autocannon = '8.0.0';
  overrides['graphql-jit'] = bench['graphql-jit'];
}
if (mode === 'shim') {
  const packages = join(resolve(checkout ?? root), 'packages');
  function pack(name) {
    if (overrides[name]) return overrides[name];
    const directory = join(packages, name.slice('@gqqql/'.length));
    const manifest = readManifest(directory);
    accessSync(join(directory, manifest.main));
    accessSync(join(directory, manifest.module));
    const filename = name.slice('@gqqql/'.length) + '.tgz';
    const spec = 'file:./' + filename;
    overrides[name] = spec;
    for (const [dependency, range] of Object.entries({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    })) {
      if (dependency.startsWith('@gqqql/') && range.startsWith('workspace:')) pack(dependency);
    }
    if (run('pnpm', ['pack', '--out', join(fixture, filename)], directory)) {
      throw new Error('Could not pack ' + name);
    }
    return spec;
  }
  overrides.graphql = pack('@gqqql/graphql-js');
  dependencies['@gqqql/runtime'] = pack('@gqqql/runtime');
}

writeFileSync(join(fixture, 'package.json'), JSON.stringify({
  name: 'gqqql-compat',
  private: true,
  type: 'module',
  packageManager: readManifest(root).packageManager,
  dependencies,
}, null, 2) + '\n');
writeFileSync(join(fixture, 'pnpm-workspace.yaml'), [
  'autoInstallPeers: false',
  'strictPeerDependencies: false',
  'allowBuilds:',
  '  "@apollo/protobufjs": false',
  ...(Object.keys(overrides).length ? ['overrides:'] : []),
  ...Object.entries(overrides).map(([name, spec]) =>
    '  ' + JSON.stringify(name) + ': ' + JSON.stringify(spec)),
  '',
].join('\n'));

mkdirSync(join(fixture, 'bench'));
for (const file of ['measure.mjs', 'profile.mjs', 'workload-matrix.mjs', 'runner.bench.ts', 'runner-workloads.ts', 'execution-preflight.ts', 'vitest.record.config.ts']) {
  copyFileSync(join(root, 'bench', file), join(fixture, 'bench', file));
}
for (const file of ['probe.mjs', 'server-requests.mjs', 'extra-consumers.mjs', 'argument-workloads.mjs', 'mercurius-workloads.mjs', 'mercurius-bench.mjs']) {
  copyFileSync(join(root, 'bench/compat', file), join(fixture, file));
}
if (mode === 'shim') {
  copyFileSync(join(root, 'bench/compat/probe-types.mts.fixture'), join(fixture, 'probe-types.mts'));
}

if (run('pnpm', ['install', '--no-frozen-lockfile'])) process.exit(1);
if (prepareMercurius) process.exit(0);
const types = mode === 'shim' ? run('pnpm', [
  'exec', 'tsc', '--noEmit', '--strict', '--target', 'es2022', '--module', 'nodenext',
  join(fixture, 'probe-types.mts'),
], root) : 0;
const probes = run(process.execPath, ['--experimental-import-meta-resolve', 'probe.mjs', mode]);
const benchEnvironment = { ...process.env, GQQQL_BENCH_YOGA_ONLY: '1', GQQQL_BENCH_SHIM: mode === 'shim' ? '1' : '0' };
const phase = process.env.GQQQL_BENCH_COMPAT_PHASE ?? 'runner';
const measurementPath = process.env.GQQQL_BENCH_COMPAT_MEASURE;
const measurement = measurementPath ? run(process.execPath, [
  'bench/measure.mjs', phase, resolve(measurementPath),
], fixture, benchEnvironment) : 0;
const profilePath = process.env.GQQQL_BENCH_COMPAT_PROFILE;
const profile = profilePath ? run(process.execPath, [
  '--expose-gc', 'bench/profile.mjs', phase, resolve(profilePath),
], fixture, benchEnvironment) : 0;
const yoga = run('pnpm', [
  'exec', 'vitest', 'bench', '--run', '--no-file-parallelism',
  '--config', 'bench/vitest.record.config.ts', 'runner.bench.ts',
], fixture, benchEnvironment);

process.exitCode = types || probes || measurement || profile || yoga;
