import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { extract, inventory, inventoryDigest, verifyInventory } from './extract.mjs';

const [path, option] = process.argv.slice(2);
assert.ok(path && (option === undefined || option === '--print-inventory'),
  'Usage: node verification/spec-examples/generate.mjs <September2026 HTML> [--print-inventory]');

const cases = extract(readFileSync(path));
if (option === '--print-inventory') {
  console.log(JSON.stringify(inventory(cases), null, 2));
  console.error('Inventory SHA-256: ' + inventoryDigest(cases));
} else {
  verifyInventory(cases);
  writeFileSync(new URL('./fixtures.local.json', import.meta.url), JSON.stringify(cases) + '\n');
  console.log('Verified and extracted 153 examples and 65 counterexamples.');
}
