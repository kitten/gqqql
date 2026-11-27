// @ref LLP 0003#dependency-graph
import { readFileSync, readdirSync } from 'node:fs';

const layers = [
  ['ast'],
  ['errors'],
  ['query-parser', 'printer', 'visitor'],
  ['schema-parser'],
  ['schema'],
  ['values', 'response'],
  ['validation'],
  ['execution'],
  ['runner', 'graphql-js', 'jit'],
];
const layerByName = new Map(
  layers.flatMap((names, layer) => names.map(name => [`@gqqql/${name}`, layer])),
);
const root = new URL('../', import.meta.url);
const directories = readdirSync(new URL('packages/', root), { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => `packages/${entry.name}`);
const errors = [];

for (const directory of ['.', 'bench', 'verification', ...directories]) {
  const manifest = JSON.parse(readFileSync(new URL(`${directory}/package.json`, root), 'utf8'));
  const isLibrary = directory.startsWith('packages/');
  const sourceLayer = layerByName.get(manifest.name);
  if (isLibrary) {
    const expected = `@gqqql/${directory.slice('packages/'.length)}`;
    if (manifest.name !== expected || sourceLayer === undefined) {
      errors.push(`${directory}: expected ${expected} on a declared layer`);
    }
  }

  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    for (const [dependency, version] of Object.entries(manifest[section] ?? {})) {
      const target = version.match(/^(?:npm:|workspace:)((?:@[^/]+\/)?[^@]+)@/)?.[1] ?? dependency;
      if (dependency === 'graphql' || target === 'graphql') {
        if (directory !== 'bench' && !(directory === 'packages/graphql-js' && section === 'devDependencies')) {
          errors.push(`${directory}: ${section} cannot declare ${dependency}`);
        }
      }
      if (!isLibrary || !target.startsWith('@gqqql/')) continue;
      const targetLayer = layerByName.get(target);
      if (targetLayer === undefined || targetLayer >= sourceLayer) {
        errors.push(`${manifest.name}: ${target} must be on a lower layer`);
      }
    }
  }
}

for (const name of layers.flat()) {
  if (!directories.includes(`packages/${name}`)) errors.push(`Missing package ${name}`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Package graph check passed.');
}
