// @ref LLP 0003#dependency-graph
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cases = [
  ['public schema barrel', "import { schemaFromConfig } from '@gqqql/schema';", false],
  ['SDL parser', "import { parseSchema } from '@gqqql/schema-parser';", false],
  ['type parser', "import { typeRef as parse } from '@gqqql/schema/internal';", false],
  ['star re-export hiding type parser', "export * from '@gqqql/schema/internal';", false],
  ['namespace hiding type parser', "import * as schema from '@gqqql/schema/internal';", false],
  ['dynamic schema namespace', "const schema = import('@gqqql/schema/internal');", false],
  ['native named imports', "import { Kind } from '@gqqql/ast'; import { schemaFromConfig } from '@gqqql/schema/internal';", true],
];
for (const [name, source, valid] of cases) test('builder graph boundary: ' + name, () => {
  const directory = mkdtempSync(join(tmpdir(), 'gqqql-builder-graph-'));
  try {
    mkdirSync(join(directory, 'scripts'));
    mkdirSync(join(directory, 'packages/builder/src'), { recursive: true });
    copyFileSync(join(root, 'scripts/check-graph.mjs'), join(directory, 'scripts/check-graph.mjs'));
    copyFileSync(join(root, 'package.json'), join(directory, 'package.json'));
    const manifest = join(directory, 'packages/builder/package.json');
    const dependencies = { '@gqqql/ast': 'workspace:*', '@gqqql/schema': 'workspace:*' };
    writeFileSync(manifest, JSON.stringify({ name: '@gqqql/builder', dependencies }));
    for (const entry of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'builder') continue;
      mkdirSync(join(directory, 'packages', entry.name));
      copyFileSync(join(root, 'packages', entry.name, 'package.json'), join(directory, 'packages', entry.name, 'package.json'));
      symlinkSync(join(root, 'packages', entry.name, 'src'), join(directory, 'packages', entry.name, 'src'));
    }
    for (const name of ['node_modules', 'bench', 'verification']) symlinkSync(join(root, name), join(directory, name));
    writeFileSync(join(directory, 'packages/builder/src/index.ts'), source);
    const run = () => execFileSync(process.execPath, [join(directory, 'scripts/check-graph.mjs')], { stdio: 'pipe' });
    if (!valid) return assert.throws(run, error => /builder must/.test(error.stderr.toString()));
    run();
    mkdirSync(join(directory, 'packages/builder/src/__tests__'));
    writeFileSync(join(directory, 'packages/builder/src/__tests__/index.test.ts'), "import '@gqqql/printer';");
    dependencies['@gqqql/printer'] = 'workspace:*';
    const devDependencies = { '@gqqql/ast': 'workspace:*', '@gqqql/visitor': 'workspace:*' };
    const optionalDependencies = { '@gqqql/schema': 'workspace:*', '@gqqql/errors': 'workspace:*' };
    const peerDependencies = { '@gqqql/values': 'workspace:*', '@gqqql/ast': 'workspace:*' };
    writeFileSync(manifest, JSON.stringify({
      name: '@gqqql/builder', dependencies, devDependencies, optionalDependencies, peerDependencies,
    }));
    assert.throws(run, error => ['ast', 'schema'].every(name =>
      error.stderr.includes('duplicate workspace dependency @gqqql/' + name)) &&
      ['printer', 'visitor', 'errors', 'values'].every(name =>
        error.stderr.includes('unused workspace dependency @gqqql/' + name)));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
