// @ref LLP 0001#tooling-rules
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { globSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const layout = new Set(['eslint/curly', 'gqqql/structured-paragraphs']);
const codes = new Set([...layout].map(rule => rule.replace('/', '(') + ')'));

function layoutConfig(root) {
  const { ignorePatterns, jsPlugins, overrides } = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'));
  const selected = overrides.map(({ files, rules }) => ({
    files,
    rules: Object.fromEntries(Object.entries(rules).filter(([rule]) => layout.has(rule))),
  })).filter(({ rules }) => Object.keys(rules).length);
  for (const rule of layout) {
    if (!selected.some(({ rules }) => Object.hasOwn(rules, rule))) throw new Error('Missing ' + rule);
  }
  return { categories: { correctness: 'off' }, ignorePatterns, jsPlugins, overrides: selected };
}

function fingerprint(root) {
  const hash = createHash('sha256');
  for (const file of globSync('packages/*/src/**/*.ts', { cwd: root }).sort()) {
    const contents = readFileSync(join(root, file));
    hash.update(JSON.stringify([file, contents.length])).update(contents);
  }
  return hash.digest('hex');
}

function invoke(spawn, args, cwd, json) {
  const result = spawn('pnpm', args, {
    cwd, encoding: 'utf8', stdio: json ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (json && (result.status === 0 || result.status === 1)) {
    let report;
    try {
      report = JSON.parse(result.stdout);
    } catch (cause) {
      throw new Error('Invalid Oxlint output: ' + result.stdout, { cause });
    }
    const diagnostics = report?.diagnostics;
    if (report?.number_of_files > 0 && Array.isArray(diagnostics)
        && result.status === Number(diagnostics.length > 0)
        && diagnostics.every(issue => codes.has(issue?.code) && issue.severity === 'error')) {
      return diagnostics;
    }
    throw new Error('Unexpected Oxlint result: ' + result.stdout);
  }
  if (result.status !== 0) throw new Error('Failed to run pnpm ' + args.join(' '));
}

export function fix(root, spawn = spawnSync) {
  const config = join(root, '.oxlint-layout-' + randomUUID() + '.json');
  const lint = ['exec', 'oxlint', '-c', config, '--disable-nested-config', '--format', 'json', 'packages'];
  const seen = new Set();
  writeFileSync(config, JSON.stringify(layoutConfig(root)), { flag: 'wx' });
  try {
    let before = fingerprint(root);
    for (let pass = 1; pass <= 5; pass++) {
      seen.add(before);
      invoke(spawn, ['run', 'format'], root);
      invoke(spawn, [...lint, '--fix'], root, true);
      invoke(spawn, ['run', 'format'], root);
      invoke(spawn, ['run', 'format:check'], root);
      const remaining = invoke(spawn, lint, root, true);
      const after = fingerprint(root);
      if (!remaining.length) return;
      const reason = before === after ? 'no progress' : seen.has(after) ? 'cycle' : pass === 5 ? 'pass limit' : null;
      if (reason) throw new Error('Layout fixes stopped (' + reason + '): ' + JSON.stringify(remaining));
      before = after;
    }
  } finally {
    rmSync(config, { force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) fix(process.cwd());
