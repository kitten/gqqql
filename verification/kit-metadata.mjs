import { readFileSync } from 'node:fs';

export const kitRoot = new URL('.', import.meta.resolve('@0no-co/graphql-tla/package.json'));
export const kitVersion = 'v' + JSON.parse(readFileSync(new URL('package.json', kitRoot), 'utf8')).version;

function loadKitModule(path) {
  return import(new URL('kit/' + path, kitRoot));
}

export function readVectors(area) {
  return JSON.parse(readFileSync(new URL(`kit/${area}/vectors.json`, kitRoot), 'utf8'));
}

export const { AREAS } = await loadKitModule('areas.mjs');
export const kitModules = Object.fromEntries(await Promise.all(Object.entries({
  parse: 'parse/run.mjs',
  coordinate: 'coordinate/run.mjs',
  schema: 'schema/rules.mjs',
  introspect: 'introspect/run.mjs',
  validate: 'validate/check.mjs',
  coerce: 'coerce/checks.mjs',
  execution: 'execution/checks.mjs',
  drive: 'execution/drive.mjs',
  fixtures: 'fixtures.mjs',
}).map(async ([area, path]) => [area, await loadKitModule(path)])));
