import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { inventory, sha256 } from './extract.mjs';

const manifest = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
let fixtures;

function loadFixtures() {
  if (fixtures) return fixtures;
  const local = new URL('./fixtures.local.json', import.meta.url);
  let contents;
  try {
    contents = readFileSync(local, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('Generate local spec examples first. See verification/spec-examples/README.md.', { cause: error });
  }
  const cases = JSON.parse(contents);
  assert.deepEqual(inventory(cases), manifest, 'Local fixture inventory matches the published edition');
  for (const item of cases) {
    assert.equal(sha256(item.code), item.sha256, `Spec example ${item.number} content hash`);
  }
  return fixtures = cases;
}

export function specCases(section, assertions, exceptions = {}) {
  const cases = loadFixtures().filter(item => item.section.split('.')[0] === section);
  assert.ok(cases.length, `Unknown section ${section}`);
  const expected = cases.map(item => String(item.number)).sort();
  const declared = [...Object.keys(assertions), ...Object.keys(exceptions)].sort();
  assert.deepEqual(declared, expected, `Spec §${section} example coverage (assertion or documented exception)`);
  describe(`Spec §${section}`, () => {
    for (const item of cases) {
      const name = `§${item.section} ${item.kind} ${item.number} (#${item.id})`;
      const check = assertions[item.number];
      if (Object.hasOwn(exceptions, item.number)) {
        const reason = exceptions[item.number];
        assert.ok(typeof reason === 'string' && reason.trim(), `Missing reason for ${name}`);
        it.skip(`${name} — ${reason}`, () => {});
      } else {
        assert.equal(typeof check, 'function', `Missing assertion for ${name}`);
        it(name, () => check(item));
      }
    }
  });
}

export function specFixture(number) {
  const item = loadFixtures().at(number - 1);
  assert.equal(item?.number, number, 'Unknown spec example number');
  return item.code;
}
