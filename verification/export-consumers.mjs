// @ref LLP 0001#packed-package-boundary
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const directory = mkdtempSync(join(tmpdir(), 'gqqql-export-consumers-'));
try {
  mkdirSync(join(directory, 'node_modules/@gqqql'), { recursive: true });
  const entries = [];
  const readmes = [root];
  let packages = 0;
  for (const item of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const path = join(root, 'packages', item.name);
    readmes.push(path);
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    symlinkSync(path, join(directory, 'node_modules', manifest.name));
    for (const entry of Object.keys(manifest.exports)) {
      assert(!entry.includes('*'), 'Enumerate concrete consumer imports for wildcard exports');
      entries.push(manifest.name + (entry === '.' ? '' : entry.slice(1)));
    }
    packages++;
  }
  for (const mode of ['mts', 'cts']) {
    writeFileSync(join(directory, 'consumer.' + mode), entries.map((entry, i) =>
      `import * as entry${i} from ${JSON.stringify(entry)}; void entry${i};`).join('\n'));
  }
  let examples = 0;
  for (const path of readmes) {
    const markdown = readFileSync(join(path, 'README.md'), 'utf8');
    const start = examples;
    for (const [, code] of markdown.matchAll(/^```(?:ts|typescript)\r?\n([\s\S]*?)^```/gm)) {
      if (/^import\s/m.test(code)) writeFileSync(join(directory, 'example-' + ++examples + '.mts'), code);
    }
    assert(examples > start, path + ': expected an importable README example');
  }
  writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    noEmit: true, strict: true, skipLibCheck: false, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext',
    types: ['node'], typeRoots: [join(root, 'node_modules/@types')],
  }, include: ['*.mts', '*.cts'] }));
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', join(directory, 'tsconfig.json')], { stdio: 'pipe' });
  writeFileSync(join(directory, 'consumer.mjs'), entries.map(entry => `await import(${JSON.stringify(entry)});`).join('\n'));
  writeFileSync(join(directory, 'consumer.cjs'), entries.map(entry => `require(${JSON.stringify(entry)});`).join('\n'));
  for (const file of ['consumer.mjs', 'consumer.cjs']) execFileSync(process.execPath, [join(directory, file)], { stdio: 'pipe' });
  assert.equal(packages, 13);
  assert.equal(entries.length, 43);
  console.log(`All-export consumers passed: ${packages} packages, ${entries.length} export paths, ${entries.length * 2} runtime imports, ${examples} README examples and 2 strict NodeNext consumers covering both formats without source conditions.`);
} catch (error) {
  if (error.stdout) process.stderr.write(error.stdout);
  if (error.stderr) process.stderr.write(error.stderr);
  throw error;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
