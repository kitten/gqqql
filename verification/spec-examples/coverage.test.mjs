import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('has one assertion suite per published section with numbered examples', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
  const sections = [...new Set(cases.map(item => item.section.split('.')[0]))];
  const namedSuites = readdirSync(new URL('./', import.meta.url))
    .filter(name => name !== 'coverage.test.mjs' && name.endsWith('.test.mjs'));
  expect(namedSuites.sort()).toEqual(sections.map(section => section + '.test.mjs').sort());
});
