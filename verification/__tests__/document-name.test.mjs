// @ref LLP 0008#validation-api
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const rule = 'gqqql/bounded-document-name';

test('limits name interpolation checks to built-in registrations in the two owning modules', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-name-'));
  try {
    const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'));
    const file = join(scratch, '.oxlintrc.json');
    writeFileSync(file, JSON.stringify({
      categories: { correctness: 'off' },
      jsPlugins: [{ name: 'gqqql', specifier: join(root, 'scripts/lint/gqqql.mjs') }],
      overrides: config.overrides.filter(item => item.rules[rule]).map(item => ({
        files: item.files,
        rules: { [rule]: item.rules[rule] },
      })),
    }));
    const src = join(scratch, 'packages/validation/src');
    mkdirSync(src, { recursive: true });
    const rules = [
      'import { on as register } from "./rules";',
      'import { documentName as excerpt } from "./context";',
      'register([], ctx => { const c = ctx; return item => {',
      '  const ref = item;',
      '  c.report("Unknown " + ref.name + ".", item.name);',
      '  ctx.report(`Unknown ${item.typeCondition!}`);',
      '  c.report("Unknown " + excerpt(item.name) + " on " + parent.name, item.name);',
      '  c.report("Unknown " + schema.get(item.name).name);',
      '  { const excerpt = x => x; ctx.report("Bad " + excerpt(item.name)); }',
      '  { const ctx = user; ctx.report("Host " + item.name); }',
      '  { const item = schema; ctx.report("Schema " + item.name); }',
      '  items.forEach(item => ctx.report("Other " + item.name));',
      '  throw new Error("Keep " + item.name);',
      '}; });',
      'function custom(register) { register([], ctx => item => ctx.report("Host " + item.name)); }',
      'unknown([], ctx => item => ctx.report("Unknown " + item.name));',
    ].join('\n');
    writeFileSync(join(src, 'references.ts'), rules);
    writeFileSync(join(src, 'values.ts'), rules);
    writeFileSync(join(src, 'structure.ts'), [
      'import { on, documentName } from "./context";',
      'on([], context => node => context.report("Missing " + node.name));',
      'on([], context => node => context.report("Missing " + documentName(node.name)));',
      'on([], context => node => context.report("Defined " + node.operation, node.name));',
      'on([], context => node => context.report("Missing " + node["name"]));',
    ].join('\n'));
    const result = spawnSync('pnpm', ['exec', 'oxlint', '-c', file, '--format', 'json', src], {
      cwd: root, encoding: 'utf8',
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(1);
    const { diagnostics } = JSON.parse(result.stdout);
    expect(diagnostics.map(issue => {
      expect(issue.code).toBe('gqqql(bounded-document-name)');
      return issue.filename.split(/[/\\]/).at(-1) + ':' + issue.labels[0].span.line;
    }).sort()).toEqual([
      'references.ts:5', 'references.ts:6', 'references.ts:9', 'structure.ts:2', 'structure.ts:5',
    ]);
  } finally {
    rmSync(scratch, { recursive: true });
  }
});
