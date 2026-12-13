import { readFileSync } from 'node:fs';

export const kitRoot = new URL('.', import.meta.resolve('@0no-co/graphql-tla/package.json'));
export const kitVersion = 'v' + JSON.parse(readFileSync(new URL('package.json', kitRoot), 'utf8')).version;

export function readVectors(area) {
  return JSON.parse(readFileSync(new URL(`kit/${area}/vectors.json`, kitRoot), 'utf8'));
}

export const { AREAS } = await import(new URL('kit/areas.mjs', kitRoot));
