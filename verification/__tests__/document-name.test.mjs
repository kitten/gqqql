// @ref LLP 0008#validation-api
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { lintFixtures } from '../helpers/lint.mjs';

const rule = 'gqqql/bounded-document-name';

test('limits name interpolation checks to built-in registrations in the two owning modules', () => {
  const config = JSON.parse(readFileSync(new URL('../../.oxlintrc.json', import.meta.url), 'utf8'));
  const overrides = config.overrides.filter(item => item.rules[rule]).map(item => ({
    files: item.files, rules: { [rule]: item.rules[rule] },
  }));
  const references = [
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
  const structure = [
    'import { on, documentName } from "./context";',
    'on([], context => node => context.report("Missing " + node.name));',
    'on([], context => node => context.report("Missing " + documentName(node.name)));',
    'on([], context => node => context.report("Defined " + node.operation, node.name));',
    'on([], context => node => context.report("Missing " + node["name"]));',
  ].join('\n');
  const diagnostics = lintFixtures({
    'packages/validation/src/references.ts': references,
    'packages/validation/src/values.ts': references,
    'packages/validation/src/structure.ts': structure,
  }, { overrides });
  expect(diagnostics.map(issue => {
    expect(issue.code).toBe('gqqql(bounded-document-name)');
    return issue.filename.split('/').at(-1) + ':' + issue.labels[0].span.line;
  }).sort()).toEqual([
    'references.ts:5', 'references.ts:6', 'references.ts:9', 'structure.ts:2', 'structure.ts:5',
  ]);
});
