import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it.each([
  ['pack-audit.mjs', ['lates'], 'Usage: node pack-audit.mjs [latest|canary]'],
  ['pack-audit.mjs', ['latest', 'canary'], 'Usage: node pack-audit.mjs [latest|canary]'],
  ['kit.mjs', ['--trused'], 'Usage: node kit.mjs [--trusted]'],
  ['kit.mjs', ['--trusted', 'extra'], 'Usage: node kit.mjs [--trusted]'],
  ['specs.mjs', ['--trused'], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', ['Breadth', 'extra'], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', [''], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', ['--checker'], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', ['--checker=not-a-real-checker'], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', ['--checker', 'not-a-real-checker'], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', ['--checker', 'not-a-real-checker', 'Breadth'], 'Usage: node specs.mjs [model-filter]'],
  ['specs.mjs', ['Breadth', '--checker', 'not-a-real-checker'], 'Usage: node specs.mjs [model-filter]'],
])('rejects invalid %s arguments %j before verification starts', (file, args, usage) => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../' + file, import.meta.url)), ...args], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr.trim()).toBe(usage);
  expect(result.stdout).toBe('');
});

it.each(['--original', '--delivery-protocol-before'])('rejects removed mutation mode %s', flag => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../bench/differential/mutate.mjs', import.meta.url)), 'HEAD', flag], { encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('usage: node mutate.mjs [revision] [--surfaces|--delivery-protocol]');
  expect(result.stdout).toBe('');
});
