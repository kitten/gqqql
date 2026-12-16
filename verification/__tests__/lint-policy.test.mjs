import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, matchesGlob, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'));
const customRules = Object.assign({}, ...config.overrides.map(override => override.rules));
const plugin = { name: 'gqqql', specifier: join(root, 'scripts/lint/gqqql.mjs') };

function runLint(directory, rules, files) {
  const lintConfig = join(directory, '.oxlintrc.json');
  writeFileSync(lintConfig, JSON.stringify({
    categories: { correctness: 'off' },
    jsPlugins: [plugin],
    ...rules,
  }));
  const result = spawnSync('pnpm', ['exec', 'oxlint', '-c', lintConfig, '--format', 'json', ...files], {
    cwd: root, encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (![0, 1].includes(result.status) || !result.stdout) throw new Error(result.stderr || result.stdout);
  return { status: result.status, diagnostics: JSON.parse(result.stdout).diagnostics };
}

test('lint overrides cover the files whose exceptions they declare', () => {
  for (const { files, rules } of config.overrides) {
    for (const rule of Object.values(rules)) {
      if (!Array.isArray(rule)) continue;
      for (const file of Object.keys(rule[1] ?? {})) {
        if (file.startsWith('packages/')) expect(files.some(glob => matchesGlob(file, glob)), file).toBe(true);
      }
    }
  }
});

function audit(overrides, read = file => readFileSync(join(root, file))) {
  const files = new Set();
  const expected = new Set();
  const replay = overrides.map(({ files: globs, rules }) => {
    const cleared = {};
    for (const [rule, option] of Object.entries(rules)) {
      if (!rule.startsWith('gqqql/') || !Array.isArray(option)) continue;
      expect(option[0]).toBe('error');
      cleared[rule] = ['error', {}, true];
      for (const [file, approvals] of Object.entries(option[1])) {
        files.add(file);
        for (const site of Object.keys(approvals)) {
          const key = JSON.stringify([rule, file, site]);
          if (expected.has(key)) throw new Error('Duplicate approval ' + key);
          expected.add(key);
        }
      }
    }
    return { files: globs, rules: cleared };
  });
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-lint-audit-'));
  try {
    for (const file of files) {
      const target = join(scratch, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, read(file));
    }
    const { diagnostics } = runLint(scratch, { ignorePatterns: config.ignorePatterns, overrides: replay }, [join(scratch, 'packages')]);
    const matches = new Map();
    for (const { code, filename, message } of diagnostics) {
      const rule = code.replace('(', '/').replace(/\)$/, '');
      const file = relative(scratch, resolve(root, filename)).replaceAll('\\', '/');
      const key = JSON.stringify([rule, file, JSON.parse(message).site]);
      matches.set(key, (matches.get(key) ?? 0) + 1);
    }
    return [...expected].filter(key => matches.get(key) !== 1);
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

test('each approved exception matches exactly one live site with the approval maps cleared', () => {
  expect(audit(config.overrides)).toEqual([]);
});

test('the audit rejects stale and ambiguous sites independently', () => {
  const file = 'packages/execution/src/operation-recipe.ts';
  const rule = 'gqqql/no-unlisted-document-cache';
  const overrides = [{ files: [file], rules: { [rule]: ['error', { [file]: {
    'findOperationRecipe/programs.set/1': '@ref LLP 0009#operation-recipes',
    'findOperationRecipe/programs.set/2': '@ref LLP 0009#operation-recipes',
  } }] } }];
  const keys = audit(overrides, () =>
    'const programs = new WeakMap(); function findOperationRecipe(document) { programs.set(document, 1); programs.set(document, 1); }');
  expect(keys.map(key => JSON.parse(key)[2])).toEqual(['findOperationRecipe/programs.set/1', 'findOperationRecipe/programs.set/2']);
});

const cases = [
  {
    rule: 'oxc/no-accumulating-spread', file: 'packages/execution/src/index.ts',
    allowed: 'const result = []; for (const item of xs) result.push(item); const copy = [...result];',
    forbidden: 'let result = []; for (const item of xs) result = [...result, item];\n'
      + 'xs.reduce((items, item) => [...items, item], []);',
    count: 2,
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/execution/src/operation-recipe.ts',
    allowed: 'const programs = new WeakMap(); function findOperationRecipe(document) { programs.set(document, 1); programs.set(document, 2); }',
    forbidden: 'const programs = new WeakMap(); function findOperationRecipe(document) { programs.set(document, 1); programs.set(document, 3); }',
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/execution/src/engine.ts',
    allowed: 'class SignalScopes { add() { const index = this.byBoundary ??= new Map(); let scopes = index.get(k); if (!scopes) index.set(k, scopes = new Set()); } }',
    forbidden: 'class Other { add() { const index = this.byBoundary ??= new Map(); let scopes = index.get(k); if (!scopes) index.set(k, scopes = new Set()); } }',
  },
  {
    rule: 'no-null-proto-in-hot-path', file: 'packages/execution/src/engine.ts',
    allowed: 'class Engine { completeObjectArray(object) { if (typeof object === "string") { const data = { ...empty, __proto__: null }; } else { const data = { ...empty, __proto__: null }; } } }',
    forbidden: 'class Engine { completeObjectArray(object) { const data = { ...empty, __proto__: null }; } }',
  },
  {
    rule: 'no-defensive-input-copy', file: 'packages/graphql-js/src/value.ts',
    allowed: 'import { createValueMap as map } from "@gqqql/values/internal"; function project(input) { const copy = Object.assign(map(), input); }\n'
      + 'function local(map) { return Object.assign(map(), input); }',
    forbidden: 'import { createValueMap as map } from "@gqqql/values/internal"; function other(input) { const copy = Object.assign(map(), input); }',
  },
  {
    rule: 'no-unlisted-proxy', file: 'packages/graphql-js/src/execution.ts',
    allowed: 'class LazyResolverInfo { constructor() { return new Proxy(this, {}); } }\n'
      + 'function local(Proxy) { return Proxy; }',
    forbidden: 'class Other { constructor() { return new Proxy(this, {}); } }\n'
      + 'const alias = Proxy; globalThis["Proxy"].revocable({}, {});',
    count: 3,
  },
  {
    rule: 'no-unlisted-freeze', file: 'packages/runtime/src/document.ts',
    allowed: 'function freezeTree(node: object) { Object.freeze(node); }',
    forbidden: 'Object.freeze(root); globalThis.Object["freeze"](input);',
    count: 2,
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/values/src/scalars.ts',
    allowed: 'function project(value: Value) { const slots = new Map<Value, number>(); return slots.get(value); }',
    forbidden: 'function hooks() { const literals = new WeakMap<Value, unknown>(); return v => literals.get(v); }\n'
      + 'const results = new Map(seed); const byCaller = new WeakMap();',
    count: 3,
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/runtime/src/runner.ts',
    allowed: 'function createRunner() { return createParseFIFO(parse); }\n'
      + 'function local() { return new Map(seed); }\n'
      + 'function execute(doc: Document) { const records = new WeakMap<Document, number>(); records.set(doc, 1); }\n'
      + 'function createLocal() { const scratch = new WeakMap<Document, number>(); return scratch.size; }',
    forbidden: 'const plans = new WeakMap<Document, number>();\n'
      + 'class Executor { documents = new Map(); save(doc: object) { this.documents.set(doc, 1); } }\n'
      + 'const partitions = new Map(seed);\n'
      + 'function remember(schema: Schema, doc: Document) {\n'
      + '  const documents = partitions.get(schema) ?? new WeakMap(); documents.set(doc, 1);\n'
      + '}\n'
      + 'let cache; function publish() { cache ??= new Map(); }\n'
      + 'const memo = new Map<string, object>([]);\n'
      + 'function createHandler() { const extra: Map<string, Document> = new Map(); return () => extra.size; }\n'
      + 'function createExecutor() { const plans = new Map<string, object>(); return () => plans.size; }\n'
      + 'function createRunner(flag: boolean) { if (flag) { const parseCache = new Map<string, Document>(); return () => parseCache.size; } }\n'
      + 'class Store { constructor() { this.memo = new Map(); } }\n'
      + 'const parsed = {}; parsed[text] ??= {};\n'
      + 'document[PLAN] ??= {};',
    count: 13,
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/runtime/src/document.ts',
    allowed: 'class CachedDocument { #validatedSchema?: WeakMap<Schema, true | Completion>; #source: string; #policy: object; #bytes: number;\n'
      + 'static createParseFIFO() { const documents = new Map<string, CachedDocument>(); return () => documents.size; } }',
    forbidden: 'class CachedDocument { #plan?: object; static createOther() { const documents = new Map(); return () => documents.size; } }',
    count: 2,
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/runtime/src/websocket.ts',
    allowed: 'function createWebSocketRunner() { return createParseFIFO(parse); }',
    forbidden: 'function createWebSocketRunner() { const documents = Object.create(null); return () => documents[key]; }',
  },
  {
    rule: 'no-descriptor-probe', file: 'packages/execution/src/index.ts',
    allowed: 'const value = Reflect.get(parent, key);',
    forbidden: 'const value = Reflect["getOwnPropertyDescriptor"](parent, key);\n'
      + 'globalThis.Object.getOwnPropertyDescriptor(parent, key);\n'
      + 'const { getOwnPropertyDescriptor: probe } = Object;\n'
      + 'parent.__lookupGetter__("kind");',
    count: 4,
  },
  {
    rule: 'no-descriptor-probe', file: 'packages/graphql-js/src/execution.ts',
    allowed: 'class ExecutionAdapter { adaptArguments(argument: object) {\n'
      + 'const type = Object.getOwnPropertyDescriptor(argument, "type")?.value;\n'
      + 'const nullable = Object.getOwnPropertyDescriptor(type, "ofType")?.value; return nullable; } }',
    forbidden: 'class ExecutionAdapter { adaptArguments(argument: object) {\n'
      + 'const type = Object.getOwnPropertyDescriptor(argument, "other")?.value; return type; } }',
  },
  {
    rule: 'no-defensive-input-copy', file: 'packages/graphql-js/src/execution.ts',
    allowed: 'function validatedArgs(args: object) { return { ...args }; }\n'
      + 'function dispatch(args: object) { return resolve(args); }\n'
      + 'function capture() { return Array.from(arguments); }\n'
      + 'const appended = [...inputs, extra];\n'
      + 'const output = structuredClone(result);',
    forbidden: 'function dispatch(args: object) { return { ...args }; }\n'
      + 'structuredClone(variableValues);\nObject.assign({}, input);\nArray.from(variables);\n'
      + 'Object.assign(Object.create(null), argumentValues);\n'
      + 'Object.fromEntries(Object.entries(args));\nJSON.parse(JSON.stringify(args));\n'
      + 'inputs.slice();\nfunction validatedArgs(variables: object) { return { ...variables }; }',
    count: 9,
  },
  {
    rule: 'single-thenable-helper', file: 'packages/execution/src/resolver-values.ts',
    allowed: 'function pending(value: PromiseLike<unknown>) { return typeof value.then === "function"; }',
    forbidden: 'function dispatch(value: PromiseLike<unknown>) { return typeof value["then"] === "function"; }\n'
      + 'const then = value.then; typeof then === "function";\n'
      + 'const present = "then" in value;',
    count: 3,
  },
  {
    rule: 'no-null-proto-in-hot-path', file: 'packages/execution/src/engine.ts',
    allowed: 'const releasedTarget = {};\nconst scheduler = { ready: false };\n'
      + 'const emptyResponse = {}; class Engine { completeObject() { const data = { ...emptyResponse, __proto__: null }; return data; } }',
    forbidden: 'const releasedTarget = Object.create(null);\nconst scheduler = Object.create(null);\n'
      + 'const queue = { "__proto__": null, ready: false };\n'
      + 'const unlisted = { ...seed, __proto__: null };\n'
      + 'class Engine { completeObjectArray() { const data = Object.setPrototypeOf({}, null); return data; }\n'
      + 'completeObject() { const data = { __proto__: null, ...seed }; return data; } }\n'
      + 'Reflect.setPrototypeOf(queue, null);',
    count: 7,
  },
  {
    rule: 'no-policy-comments', file: 'packages/execution/src/index.ts',
    allowed: [
      '// @ref LLP 0009#field-plans',
      '/** Collects fields for a selection. */',
      '/** @internal */',
      'export function collect() {}',
    ].join('\n'),
    forbidden: [
      '// NOTE(@kitten): A historical workaround because callers should do this.',
      '/** @ref LLP 0009#field-plans */',
      'export const empty = [];',
      '/** Callers must validate the document. */',
      'export type Request = string;',
    ].join('\n'),
    count: 3,
  },
  {
    rule: 'no-legacy-fragment-option', file: 'packages/ast/src/features.ts',
    allowed: 'const fragmentArguments = true;',
    forbidden: 'const experimentalFragmentArguments = true;\n'
      + 'const options = { "experimentalFragmentArguments": true };\n'
      + 'options["experimentalFragmentArguments"];',
    count: 3,
  },
];

test.each(cases)('lint policy $rule accepts its boundary and rejects the recurring pattern', ({ rule, file, allowed, forbidden, count = 1 }) => {
  const scratch = mkdtempSync(join(tmpdir(), 'gqqql-lint-fixture-'));
  try {
    const fixture = join(scratch, file);
    mkdirSync(dirname(fixture), { recursive: true });
    const id = rule.includes('/') ? rule : 'gqqql/' + rule;
    function lint(source) {
      writeFileSync(fixture, source);
      const result = runLint(scratch, { rules: { [id]: customRules[id] } }, [fixture]);
      return { status: result.status, diagnostics: result.diagnostics.map(issue => issue.code) };
    }
    expect(lint(allowed)).toEqual({ status: 0, diagnostics: [] });
    expect(lint(forbidden)).toEqual({ status: 1, diagnostics: Array(count).fill(id.replace('/', '(') + ')') });
  } finally {
    rmSync(scratch, { recursive: true });
  }
});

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
    writeFileSync(active, content + 'Use 150 ms windows, a 95% interval and an 8 MiB cap. Report ops/s.\n');
    function verify() {
      const result = spawnSync(process.execPath, [join(scripts, 'check-llp-refs.mjs')], { encoding: 'utf8' });
      if (result.error) throw result.error;
      return result;
    }
    expect(verify().status).toBe(0);

    const plural = 'llp' + 's';
    mkdirSync(join(scratch, plural));
    writeFileSync(join(scratch, 'README.md'), `[Old](./${plural}/rejected/)\n[Old](../${plural})\n${plural.toUpperCase()}/rejected/\n`);
    writeFileSync(join(scratch, 'results.md'), '12,345 ops/s\n4 ns/op\n7% slower\n');
    writeFileSync(active, content + '1.3× faster\n## Rejected experiments\n## Alternatives considered\n## Superseded designs\n## Rejected: resolver plans\n');
    writeFileSync(join(docs, '0002-fixture.guide.md'), '# LLP 0002: Fixture\n\n**Status:** Rejected\n');
    writeFileSync(join(scratch, 'fixture.ts'), '/* oxlint-disable */\n');
    const result = verify();
    expect(result.status).toBe(1);
    expect(result.stderr.match(/keep benchmark results outside documentation/g)).toHaveLength(4);
    expect(result.stderr).toContain(plural + ': use the llp directory name');
    expect(result.stderr).toContain('README.md:1: use the llp directory name');
    expect(result.stderr).toContain('README.md:2: use the llp directory name');
    expect(result.stderr).toContain('README.md:3: use the llp directory name');
    expect(result.stderr).toContain('remove historical section "Rejected experiments" from active LLPs');
    expect(result.stderr).toContain('remove historical section "Alternatives considered" from active LLPs');
    expect(result.stderr).toContain('remove historical section "Superseded designs" from active LLPs');
    expect(result.stderr).toContain('remove historical section "Rejected: resolver plans" from active LLPs');
    expect(result.stderr).toContain('only active LLPs belong in the numbered directory');
    expect(result.stderr).toContain('fixture.ts:1: use an LLP reference');
  } finally {
    rmSync(scratch, { recursive: true });
  }
});
