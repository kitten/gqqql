// @ref LLP 0001#tooling-rules
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));

export function lintFixtures(sources, config) {
  const directory = mkdtempSync(join(tmpdir(), 'gqqql-lint-'));
  try {
    const file = join(directory, '.oxlintrc.json');
    writeFileSync(file, JSON.stringify({
      categories: { correctness: 'off' },
      jsPlugins: [{ name: 'gqqql', specifier: join(root, 'scripts/lint/gqqql.mjs') }],
      ...config,
    }));
    for (const [path, source] of Object.entries(sources)) {
      const target = join(directory, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    const result = spawnSync('pnpm', ['exec', 'oxlint', '-c', file, '--format', 'json', join(directory, 'packages')], {
      cwd: root, encoding: 'utf8',
    });
    if (result.error) throw result.error;
    if (!result.stdout) throw new Error(result.stderr);
    const { diagnostics, number_of_files } = JSON.parse(result.stdout);
    if (number_of_files !== Object.keys(sources).length || result.status !== Number(diagnostics.length > 0)) {
      throw new Error(result.stderr + result.stdout);
    }
    return diagnostics.map(issue => ({
      ...issue, filename: relative(directory, resolve(root, issue.filename)).replaceAll('\\', '/'),
    }));
  } finally {
    rmSync(directory, { recursive: true });
  }
}
