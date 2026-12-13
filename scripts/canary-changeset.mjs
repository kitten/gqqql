// @ref LLP 0001#release-workflows
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const packages = new URL('../packages/', import.meta.url);
const names = readdirSync(packages, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => JSON.parse(readFileSync(new URL(`${entry.name}/package.json`, packages), 'utf8')))
  .filter(manifest => !manifest.private && manifest.name.startsWith('@gqqql/'))
  .map(manifest => manifest.name)
  .sort();
if (names.length !== 12) throw new Error('Expected all 12 publishable @gqqql packages.');
writeFileSync(new URL('../.changeset/canary-snapshot.md', import.meta.url),
  ['---', ...names.map(name => `"${name}": patch`), '---', '', 'Canary snapshot.', ''].join('\n'),
  { flag: 'wx' });
