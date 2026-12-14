import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { stageFixture } from '../../bench/compat/fixture.mjs';

it.each([false, true])('stages standalone probes and the HTTP driver with their local imports (shim=%s)', shim => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const destination = mkdtempSync(join(tmpdir(), 'gqqql-fixture-test-'));
  try {
    stageFixture(root, destination, shim);
    for (const entry of ['probe.mjs', 'bench/scoreboard-http.mjs']) expect(existsSync(join(destination, entry))).toBe(true);
    expect(existsSync(join(destination, 'probe-types.mts'))).toBe(shim);
    function check(directory) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) check(path);
        else if (/\.(?:mjs|ts|mts)$/.test(entry.name)) {
          for (const [, specifier] of readFileSync(path, 'utf8').matchAll(/(?:from\s*|import\s*(?:\(\s*)?)['"]([^'"]+)['"]/g)) {
            if (specifier.startsWith('.')) expect(existsSync(resolve(dirname(path), specifier)), `${path}: ${specifier}`).toBe(true);
          }
        }
      }
    }
    check(destination);
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});
