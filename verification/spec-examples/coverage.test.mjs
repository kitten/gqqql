import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { inventoryDigest, sha256, verifyInventory } from './extract.mjs';
import { loadFixtures } from './helpers.mjs';

it('has assertion suites for every published section with numbered examples', () => {
  const cases = loadFixtures();
  const sections = [...new Set(cases.map(item => item.section.split('.')[0]))];
  const namedSuites = readdirSync(new URL('./', import.meta.url))
    .filter(name => name !== 'coverage.test.mjs' && name.endsWith('.test.mjs'));
  const files = sections.map(section => ['6', '7'].includes(section) ? 'runtime-examples.test.mjs' : section + '.test.mjs');
  expect(namedSuites.sort()).toEqual([...new Set(files)].sort());
});

it('rejects changed inventory metadata even when local content hashes are rewritten', () => {
  const cases = loadFixtures();
  for (const change of [
    items => items.pop(),
    items => items.reverse(),
    items => { items[0].number = items[1].number; },
    items => { items[0].id = items[1].id; },
    items => { items[0].section = 'missing'; },
    items => { items[0].anchor = 'missing'; },
    items => { items[0].kind = 'counterexample'; },
    items => { items[0].language = 'text'; },
    items => { items[0].source = 'missing'; },
    items => { items[0].extra = true; },
    items => { items[0].code += 'changed'; items[0].sha256 = sha256(items[0].code); },
  ]) {
    const changed = structuredClone(cases);
    change(changed);
    expect(() => verifyInventory(changed)).toThrow('Local fixture inventory matches the published edition');
  }
  const reordered = cases.map(item => Object.fromEntries(Object.entries(item).reverse()));
  expect(inventoryDigest(reordered)).toBe(inventoryDigest(cases));
});
