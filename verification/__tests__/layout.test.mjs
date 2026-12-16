import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { fix } from '../../scripts/fix.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'));
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const rules = Object.assign({}, ...config.overrides.map(override => override.rules));
const file = 'packages/example/src/index.ts';
const fixtures = [];

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'gqqql-layout-'));
  fixtures.push(dir);
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(join(root, 'scripts/fix.mjs'), join(dir, 'scripts/fix.mjs'));
  symlinkSync(join(root, 'scripts/lint'), join(dir, 'scripts/lint'), 'dir');
  for (const name of ['.oxlintrc.json', '.oxfmtrc.json']) copyFileSync(join(root, name), join(dir, name));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    scripts: { format: scripts.format, 'format:check': scripts['format:check'], fix: scripts.fix },
  }));
  return {
    dir,
    read: path => readFileSync(join(dir, path), 'utf8'),
    write(path, contents) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), contents);
    },
    pnpm(args, status = 0, input) {
      const result = spawnSync('pnpm', args, { cwd: dir, input, encoding: 'utf8' });
      if (result.error) throw result.error;
      expect(result.status, result.stderr + result.stdout).toBe(status);
      return result.stdout;
    },
  };
}

afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function assertFix(rule, before, after, count) {
  const { write, read, pnpm } = fixture();
  const args = ['exec', 'oxlint', '--format', 'json', file];
  write('.oxlintrc.json', JSON.stringify({
    categories: { correctness: 'off' }, jsPlugins: config.jsPlugins, rules: { [rule]: rules[rule] },
  }));
  write(file, before);
  const diagnostics = JSON.parse(pnpm(args, 1)).diagnostics;
  expect(diagnostics.map(issue => issue.code), JSON.stringify(diagnostics)).toEqual(Array(count).fill(rule.replace('/', '(') + ')'));
  for (let pass = 0; pass < 2; pass++) {
    expect(JSON.parse(pnpm([...args, '--fix'])).diagnostics).toEqual([]);
    expect(read(file)).toBe(after);
  }
}

test('multi-line curly handles next-line bodies and loops spanning several lines', () => {
  assertFix('eslint/curly',
    'if (x) returnValue();\nif (y)\n  f();\nif (z) for (;;) {\n  f();\n}\n',
    'if (x) returnValue();\nif (y)\n  {f();}\nif (z) {for (;;) {\n  f();\n}}\n', 2);
});

test.each(['\n', '\r\n'])('paragraphs preserve %j and skip unrelated boundaries', newline => {
  const marked = [
    'async function groups() {',
    '  if (a) return;',
    '  if (b) { throw e; }|',
    '  const n = f();',
    '  if (c) return;|',
    '  let x;',
    '  f();',
    '}',
    '',
    'function short() {',
    '  if (x) return;',
    '  const a = 1;',
    '  f(); g(); h();',
    '}',
    '',
    'async function loops() {',
    '  for (const x of xs) {',
    '    if (x) continue;|',
    '    const a = 1;',
    '    if (y) { break; }|',
    '    var b;',
    '    f(); g();',
    '  }|',
    '  while (x) {',
    '    f();',
    '  }|',
    '  for await (const x of xs) {',
    '    f();',
    '  }|',
    '  for (const k in obj) {',
    '    f();',
    '  }|',
    '  do {',
    '    f();',
    '  } while (x);|',
    '  end();',
    '}',
    '',
    'function adjacent() {',
    '  for (let i = 0;',
    '       i < n; i++) { f(); }|',
    '  while (y) g();',
    '}',
    '',
    'function skipped() {',
    '  if (x) return; // trailing',
    '  const a = 1;',
    '  if (x) return;',
    '  // leading',
    '  const b = 2;',
    '  if (x) return; const c = 3;',
    '  if (x) return;',
    '',
    '  const d = 4;',
    '  if (x) { f(); return; }',
    '  const e = 5;',
    '  if (x) return; else f();',
    '  const h = 6;',
    '  while (x) { f(); }',
    '  f();',
    '  while (x)',
    '    f();',
    '  g();',
    '  while (x) {',
    '    f();',
    '  }',
    '  label: while (x) {',
    '    g();',
    '  }',
    '  h();',
    '}',
    ...['', 'class X { static {', 'switch (x) { case 1:'].flatMap(start => [
      start, 'while (a) {', '  f();', '}', 'for (;;) g();', start.startsWith('class') ? '}}' : start ? '}' : '',
    ]),
    '',
  ].join(newline);
  assertFix('gqqql/structured-paragraphs', marked.replaceAll('|', ''), marked.replaceAll('|', newline), 10);
});

test.each(['\n', '\r\n'])('separates top-level functions and keeps overloads and notes attached with %j', newline => {
  const marked = [
    'function first() {} // trailing|',
    '/** Resolve a value. */',
    'export function read(value: string): string;',
    'export function read(value: number): number;',
    'export function read(value: unknown) { return value; }|',
    '// @ref LLP 0001#tooling-rules',
    '/** Produce values. */',
    'export async function* values() {}|',
    'async function lookup() {} /* trailing */|',
    'function* items() {}',
    '',
    'function outer() {',
    '  function nested() {}',
    '  function adjacent() {}',
    '}',
    'const value = 1;',
    'declare function check(): void;|',
    'export default async function* () {}',
    '',
  ].join(newline);
  assertFix('gqqql/structured-paragraphs', marked.replaceAll('|', ''), marked.replaceAll('|', newline), 5);
});

test('formatter and fix select package sources and keep lint fixes scoped to library code', () => {
  const { read, write, pnpm, dir } = fixture();
  const library = [file, 'packages/other/src/nested/helper.ts', 'packages/example/src/__tests__/policy.ts'];
  const tests = ['packages/example/src/__tests__/unit.test.ts', 'packages/example/src/unit.test-d.ts'];
  const outside = [
    'bench/test.ts', 'verification/test.ts', 'packages/example/tla/model.ts', 'vitest.config.ts',
    'packages/example/src/unrelated.js', 'packages/example/src/data.json', 'README.md',
  ];
  const input = 'function f(){if(a)return;const b="b";eval(b);g();g();g()}\n';
  const formatted = "function f() {\n  if (a) return;\n  const b = 'b';\n  eval(b);\n  g();\n  g();\n  g();\n}\n";
  for (const path of [...library, ...tests, ...outside]) write(path, path.endsWith('.json') ? '{"x":2}' : input);
  const snapshot = paths => paths.map(read);
  const sentinels = snapshot(outside);
  const all = [...library, ...tests];
  expect(pnpm(['exec', 'oxfmt', '--stdin-filepath', file], 0, input)).toBe(formatted);
  for (const path of outside.slice(0, 4)) {
    expect(pnpm(['exec', 'oxfmt', '--stdin-filepath', path], 0, input)).toBe(input);
  }
  for (const command of [['exec', 'oxfmt'], ['run', 'format']]) {
    for (const path of all) write(path, input);
    pnpm(['run', 'format:check'], 1);
    expect(snapshot(all)).toEqual(all.map(() => input));
    pnpm(command);
    pnpm(['run', 'format:check']);
    expect(snapshot(all)).toEqual(all.map(() => formatted));
    expect(snapshot(outside)).toEqual(sentinels);
  }
  for (let pass = 0; pass < 2; pass++) {
    pnpm(['run', 'fix']);
    expect(snapshot(library)).toEqual(library.map(() => formatted.replace('return;', 'return;\n')));
    expect(snapshot(tests)).toEqual(tests.map(() => formatted));
    expect(snapshot(outside)).toEqual(sentinels);
    expect(readdirSync(dir).filter(name => name.startsWith('.oxlint-layout-'))).toEqual([]);
  }
}, 30000);

function report(code) {
  const diagnostics = code ? [{ code, severity: 'error' }] : [];
  return { status: diagnostics.length, stdout: JSON.stringify({ number_of_files: 1, diagnostics }) };
}

test.each([
  ['clean', ['a'], true],
  ['multiple passes', ['b', 'c', 'c'], true],
  ['no progress', ['a'], false],
  ['cycle', ['b', 'a'], false],
  ['pass limit', ['b', 'c', 'd', 'e', 'f'], false],
])('fix runner handles %s', (name, states, clean) => {
  const { dir, write } = fixture();
  const path = 'packages/example/src/__tests__/unit.test.ts';
  write(path, 'a');
  const calls = [];
  let passes = 0;
  const run = () => fix(dir, (command, args) => {
    expect(command).toBe('pnpm');
    if (args[0] === 'run') {
      calls.push(args[1]);
      return { status: 0 };
    }
    const selected = JSON.parse(readFileSync(args[args.indexOf('-c') + 1], 'utf8'));
    expect(selected.ignorePatterns).toEqual(config.ignorePatterns);
    expect(selected.jsPlugins).toEqual(config.jsPlugins);
    expect(selected.categories).toEqual({ correctness: 'off' });
    expect(selected.overrides.flatMap(o => Object.keys(o.rules)).sort())
      .toEqual(['eslint/curly', 'gqqql/structured-paragraphs']);
    expect(args).not.toContain('--type-aware');
    if (args.includes('--fix')) {
      calls.push('fix');
      write(path, states[passes++]);
      return report();
    }
    calls.push('lint');
    return report(clean && passes === states.length ? null : 'eslint(curly)');
  });
  if (clean) run();
  else expect(run).toThrow(name);
  expect(calls).toEqual(states.flatMap(() => ['format', 'fix', 'format', 'format:check', 'lint']));
  expect(readdirSync(dir).filter(name => name.startsWith('.oxlint-layout-'))).toEqual([]);
});

test.each([
  ['parse error', report('parse')],
  ['unrelated rule', report('eslint(no-eval)')],
  ['bad JSON', { status: 1, stdout: 'invalid configuration' }],
  ['bad shape', { status: 0, stdout: '{}' }],
  ['plugin failure', { status: 2 }],
  ['signal', { status: null }],
  ['spawn failure', { error: new Error('spawn failed') }],
])('fix stops immediately and cleans up after %s', (_, failure) => {
  const { dir, write } = fixture();
  write(file, 'f();');
  let calls = 0;
  expect(() => fix(dir, () => ++calls === 1 ? { status: 0 } : failure)).toThrow();
  expect(calls).toBe(2);
  expect(readdirSync(dir).filter(name => name.startsWith('.oxlint-layout-'))).toEqual([]);
});
