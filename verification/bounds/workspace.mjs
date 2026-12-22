// @ref LLP 0004#generated-bounds
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

export const defaultSeed = 182461952;
export const root = join(import.meta.dirname, '../..');
export const output = join(root, '.scratch/bounds');
export const oracleConfig = 'verification/gaps/vitest.config.mjs';

export function reportDirectory(kind) {
  mkdirSync(output, { recursive: true });
  return mkdtempSync(join(output, kind + '-'));
}

export function pnpm(args, { env, log } = {}) {
  const child = spawnSync('pnpm', args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: log === undefined ? 'inherit' : ['ignore', log, log],
  });
  if (child.error) throw child.error;
  if (child.status !== 0)
    throw new Error('Command failed' + (child.signal ? ' with ' + child.signal : ''));
}

export function vitest(args, env) {
  pnpm(['exec', 'vitest', ...args], { env });
}
