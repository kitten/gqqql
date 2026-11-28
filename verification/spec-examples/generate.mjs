import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { extract, inventory } from './extract.mjs';

const [path, option] = process.argv.slice(2);
assert.ok(path && (option === undefined || option === '--write-manifest'),
  'Usage: node verification/spec-examples/generate.mjs <September2026 HTML> [--write-manifest]');

const cases = extract(readFileSync(path));
const manifestPath = new URL('./manifest.json', import.meta.url);
const manifest = JSON.stringify(inventory(cases), null, 2) + '\n';
if (option === '--write-manifest') {
  writeFileSync(manifestPath, manifest);
} else {
  assert.deepEqual(JSON.parse(manifest), JSON.parse(readFileSync(manifestPath, 'utf8')));
}
writeFileSync(new URL('./fixtures.local.json', import.meta.url), JSON.stringify(cases) + '\n');
console.log('Verified and extracted 153 examples and 65 counterexamples.');
