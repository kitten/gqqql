// @ref LLP 0001#packed-package-boundary
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPackedVersions, assertRelativeTargets } from './pack-audit-checks.mjs';

const [channel, ...extra] = process.argv.slice(2);
if (extra.length || (channel !== undefined && channel !== 'latest' && channel !== 'canary')) {
  console.error('Usage: node pack-audit.mjs [latest|canary]');
  process.exit(1);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'gqqql-pack-audit-'));
const testArtifact = /(?:^|\/)(?:__tests__|verification\/helpers|bench)\/|\.(?:test(?:-d)?|bench)[.-]/;
let packageCount = 0;
let entryCount = 0;
try {
  const packages = readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join(root, 'packages', entry.name))
    .map(path => ({ path, original: JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) }));
  const versions = new Map(packages.map(({ original }) => [original.name, original.version]));
  for (const { path, original } of packages) {
    execFileSync('pnpm', ['--dir', path, 'pack', '--pack-destination', directory, '--json'], { stdio: 'pipe' });
    const archive = join(directory, readdirSync(directory).find(name => name.endsWith('.tgz')));
    const files = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' }).trim().split('\n');
    const contents = name => execFileSync('tar', ['-xOf', archive, name], { encoding: 'utf8' });
    const present = new Set(files);
    assert(files.every(name => /^package\/(?:package\.json|README\.md|LICENSE\.md|dist\/.*)$/.test(name)), original.name + ': unexpected packed file');
    for (const name of files) {
      assert(!testArtifact.test(name), original.name + ': packed test or benchmark: ' + name);
      if (name.endsWith('.map')) {
        const { sources } = JSON.parse(contents(name));
        assert(!sources.some(source => testArtifact.test(source)), original.name + ': test or benchmark in ' + name);
      }
    }
    const packed = JSON.parse(contents('package/package.json'));
    assert.equal(packed.name, original.name);
    assertPackedVersions(original, packed, versions, channel);
    assert.equal(packed.license, 'MIT');
    assert(contents('package/LICENSE.md').includes('MIT'));
    assert(contents('package/README.md').trim());
    assert.deepEqual(packed.files, ['dist/', 'README.md', 'LICENSE.md']);
    const target = value => {
      assert(value.startsWith('./dist/'), original.name + ': target outside dist: ' + value);
      assert(present.has('package/' + value.slice(2)), original.name + ': missing target: ' + value);
    };
    for (const key of ['main', 'module', 'types']) target(packed[key]);
    assert.deepEqual(packed.exports, original.exports);
    for (const conditions of Object.values(packed.exports)) {
      for (const mode of ['import', 'require']) {
        target(conditions[mode].types);
        target(conditions[mode].default);
      }
      entryCount++;
    }
    for (const name of files.filter(name => /\.(?:[cm]?js|d\.[cm]?ts)$/.test(name))) {
      const source = contents(name);
      assertRelativeTargets(original.name, name, source, present);
    }
    rmSync(archive);
    packageCount++;
  }
  assert.equal(packageCount, 13);
  console.log(`Pack audit passed: ${packageCount} packages, ${entryCount} exports; targets, relative chunks, rewritten workspace ranges, MIT notices, file allowlists and test/benchmark exclusions.`);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
