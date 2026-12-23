import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const packages = readdirSync(new URL('../packages/', import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => JSON.parse(readFileSync(new URL(`../packages/${entry.name}/package.json`, import.meta.url), 'utf8')).name);
const fresh = process.argv[2] === '--fresh';
const selected = process.argv.slice(fresh ? 3 : 2);
if (selected.some(name => !packages.includes(name))) {
  console.error('Usage: node scripts/build.mjs [--fresh] [library-package ...]');
  process.exit(1);
}
const filters = selected.length ? selected : ['./packages/*'];
const result = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build',
  ...filters.map(name => `--filter=${name}`), fresh ? '--cache=local:w' : '--cache=local:rw', '--env-mode=strict', '--concurrency=4'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    GQQQL_TOOLCHAIN_ID: JSON.stringify({ platform: process.platform, arch: process.arch,
      versions: process.versions, packageManager: process.env.npm_config_user_agent ?? '' }),
  },
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
