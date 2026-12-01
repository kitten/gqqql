import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

test('the LLP gate checks directory spelling, references and explicit rejected-trial sections', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-llp-fixture-'));
  try {
    const docs = join(scratch, 'llp');
    const scripts = join(scratch, 'scripts');
    const modules = join(scratch, 'node_modules');
    for (const directory of [docs, scripts, modules]) mkdirSync(directory);
    for (const file of ['check-llp-refs.mjs', 'check-documentation.mjs']) {
      copyFileSync(join(root, 'scripts', file), join(scripts, file));
    }
    symlinkSync(join(root, 'node_modules/typescript'), join(modules, 'typescript'), 'dir');
    const active = join(docs, '0001-fixture.guide.md');
    const content = '# LLP 0001: Fixture\n\n**Status:** Active\n';
    writeFileSync(active, content);
    function verify() {
      const result = spawnSync(process.execPath, [join(scripts, 'check-llp-refs.mjs')], { encoding: 'utf8' });
      if (result.error) throw result.error;
      return result;
    }
    expect(verify().status).toBe(0);

    const plural = 'llp' + 's';
    mkdirSync(join(scratch, plural));
    writeFileSync(join(scratch, 'README.md'), `[Old](./${plural}/rejected/)\n[Old](../${plural})\n${plural.toUpperCase()}/rejected/\n`);
    writeFileSync(active, content + '\n## Rejected experiments\n## Alternatives considered\n## Superseded designs\n## Rejected: resolver plans\n');
    writeFileSync(join(docs, '0002-fixture.guide.md'), '# LLP 0002: Fixture\n\n**Status:** Rejected\n');
    writeFileSync(join(scratch, 'fixture.ts'), '/* oxlint-disable */\n');
    const result = verify();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(plural + ': use the llp directory name');
    expect(result.stderr).toContain('README.md:1: use the llp directory name');
    expect(result.stderr).toContain('README.md:2: use the llp directory name');
    expect(result.stderr).toContain('README.md:3: use the llp directory name');
    expect(result.stderr).toContain('move "Rejected experiments" to llp/rejected/');
    expect(result.stderr).toContain('move "Alternatives considered" to llp/rejected/');
    expect(result.stderr).toContain('move "Superseded designs" to llp/rejected/');
    expect(result.stderr).toContain('move "Rejected: resolver plans" to llp/rejected/');
    expect(result.stderr).toContain('only active LLPs belong in the numbered directory');
    expect(result.stderr).toContain('fixture.ts:1: use an LLP reference');
  } finally {
    rmSync(scratch, { recursive: true });
  }
});
