import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(new URL('../../package.json', import.meta.url));
const turbo = require.resolve('turbo/bin/turbo');

test('restoring a cached build removes chunks from another source version', () => {
  const directory = mkdtempSync(join(tmpdir(), 'gqqql-build-cache-'));
  const write = (file, text) => {
    const path = join(directory, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  try {
    const configuration = readFileSync(join(root, 'turbo.json'), 'utf8');
    const { packageManager } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const { clean } = JSON.parse(readFileSync(join(root, 'packages/ast/package.json'), 'utf8')).scripts;
    write('package.json', JSON.stringify({ name: 'cache-fixture', private: true, packageManager }));
    write('pnpm-workspace.yaml', 'packages:\n  - packages/*\n');
    write('pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .: {}\n  packages/fixture: {}\n");
    write('.gitignore', 'node_modules\n.turbo\ndist\n');
    write('turbo.json', configuration);
    for (const file of JSON.parse(configuration).globalDependencies) write(file, readFileSync(join(root, file)));
    write('packages/fixture/package.json', JSON.stringify({
      name: '@gqqql/cache-fixture', version: '0.0.0', type: 'module', scripts: { build: 'node src/build.mjs', clean },
    }));
    write('packages/fixture/tsconfig.json', '{}');
    write('packages/fixture/src/build.mjs', `import * as fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');
const value = fs.readFileSync('src/source.txt', 'utf8');
fs.writeFileSync('dist/chunk-' + value + '.js', 'export const value = ' + JSON.stringify(value));
fs.writeFileSync('dist/index.js', 'export * from "./chunk-' + value + '.js"');
`);
    for (const [index, value] of ['one', 'two', 'one', 'one'].entries()) {
      write('packages/fixture/src/source.txt', value);
      if (index === 3) write('packages/fixture/README.md', 'Documentation does not affect emitted code.\n');
      const runs = join(directory, '.turbo/runs');
      const before = new Set(existsSync(runs) ? readdirSync(runs) : []);
      execFileSync(process.execPath, [turbo, 'run', 'build', '--cache=local:rw', '--env-mode=strict', '--summarize'], {
        cwd: directory, stdio: 'pipe', env: { ...process.env, TURBO_TELEMETRY_DISABLED: '1' },
      });
      assert.deepEqual(readdirSync(join(directory, 'packages/fixture/dist')).sort(), ['chunk-' + value + '.js', 'index.js']);
      if (index >= 2) {
        const [summary] = readdirSync(runs).filter(file => !before.has(file));
        const { tasks } = JSON.parse(readFileSync(join(runs, summary), 'utf8'));
        assert.equal(tasks.find(task => task.task === 'build').cache.status, 'HIT');
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);

test('only CI restores build artifacts and only main pushes save them', () => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.match(scripts['release:build'], /build --fresh && .*pack:audit$/);
  for (const [name, tag] of [['release:publish', 'latest'], ['release:publish:canary', 'canary']]) {
    const source = scripts[name];
    const buildAt = source.search(new RegExp(`release:build ${tag}\\b`));
    const publishAt = source.search(new RegExp(`changeset publish --tag ${tag}\\b`));
    assert.notEqual(buildAt, -1, `${name} runs release:build ${tag}`);
    assert.notEqual(publishAt, -1, `${name} publishes with changeset --tag ${tag}`);
    assert.ok(buildAt < publishAt, `${name} builds before publishing`);
  }
  const release = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');
  assert.equal(release.match(/NPM_CONFIG_PROVENANCE: true/g)?.length, 2);
  assert.doesNotMatch(release, /actions\/cache|\.turbo\/cache/);
  assert.equal(release.match(/uses:\s*actions\/setup-node@/g)?.length, 4);
  assert.equal(release.match(/package-manager-cache: false/g)?.length, 4);
  const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /actions\/cache\/restore@/);
  assert.match(ci, /actions\/cache\/save@[^\n]*\n\s+if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
});

test('workflows pin external actions to commits with release tags', () => {
  const workflows = join(root, '.github/workflows');
  const pins = new Map();
  for (const file of readdirSync(workflows).filter(name => /\.ya?ml$/.test(name))) {
    const source = readFileSync(join(workflows, file), 'utf8');
    for (const [, action] of source.matchAll(/^\s*(?:-\s+)?uses:\s*(.+)$/gm)) {
      if (action.startsWith('./')) continue;
      const pin = /^([\w.-]+\/[\w.-]+)(?:\/[^@ ]+)?@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/.exec(action);
      assert(pin, file + ': ' + action);
      const [, repository, commit, tag] = pin;
      const key = repository + '@' + tag;
      if (pins.has(key)) assert.equal(commit, pins.get(key), key);
      pins.set(key, commit);
    }
  }
});
