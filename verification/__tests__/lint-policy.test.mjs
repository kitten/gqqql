import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { lintFixtures } from '../helpers/lint.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const config = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'));
const customRules = Object.assign({}, ...config.overrides.map(override => override.rules));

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
  const sources = Object.fromEntries([...files].map(file => [file, read(file)]));
  const diagnostics = lintFixtures(sources, { ignorePatterns: config.ignorePatterns, overrides: replay });
  const matches = new Map();
  for (const { code, filename, message } of diagnostics) {
    const rule = code.replace('(', '/').replace(/\)$/, '');
    const key = JSON.stringify([rule, filename, JSON.parse(message).site]);
    matches.set(key, (matches.get(key) ?? 0) + 1);
  }
  return [...expected].filter(key => matches.get(key) !== 1);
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
    allowed: 'const programs = new WeakMap(); function findOperationRecipe(document, host) { const cache = host ?? programs; cache.set(document, 1); cache.set(document, 2); }',
    forbidden: 'const programs = new WeakMap(); function findOperationRecipe(document, host) { const cache = host ?? programs; cache.set(document, 1); cache.set(document, 3); }',
  },
  {
    rule: 'no-unlisted-document-cache', file: 'packages/execution/src/engine.ts',
    allowed: 'class SignalScopes { add() { const index = this.byBoundary ??= new Map(); let scopes = index.get(k); if (!scopes) index.set(k, scopes = new Set()); } }',
    forbidden: 'class Other { add() { const index = this.byBoundary ??= new Map(); let scopes = index.get(k); if (!scopes) index.set(k, scopes = new Set()); } }',
  },
  {
    rule: 'no-null-proto-in-hot-path', file: 'packages/execution/src/engine.ts',
    allowed: `class Engine {
      completeObjectArray(object) {
        if (typeof object === "string") { const data = { ...empty, __proto__: null }; }
        else { const data = { ...empty, __proto__: null }; }
      }
    }`,
    forbidden: `class Engine {
      completeObject() { const data = { ...empty, __proto__: null }; }
      completeObjectArray(object) {
        const data = { ...empty, __proto__: null };
        for (; i < length; i++) { const data = { ...empty, __proto__: null }; }
        for (; i < length; i++) {
          try { const data = { ...empty, __proto__: null }; } catch {}
        }
      }
    }`,
    count: 4,
  },
  {
    rule: 'no-null-proto-in-hot-path', file: 'packages/execution/src/projector.ts',
    allowed: 'function responseRecord(wide) { return wide ? { __proto__: null } : { ...empty, __proto__: null }; }',
    forbidden: 'function project(wide) { const data = wide ? { __proto__: null } : { ...empty, __proto__: null }; }',
    count: 2,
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
    rule: 'no-unlisted-document-cache', file: 'packages/execution/src/field-policies.ts',
    allowed: 'function wrapPolicyCoercion(coercion, rootApplied: Map<object, object>) {\n'
      + '  return { ...coercion, arguments(field) { return rootApplied.get(field); } };\n'
      + '}\n'
      + 'function prepareFieldPolicies(coercion, items: object[]) {\n'
      + '  const rootApplied = new Map<object, object>();\n'
      + '  const seen = new Set<object>();\n'
      + '  const kept = items.filter(item => !seen.has(item) && (seen.add(item), true));\n'
      + '  let walkApplied: Map<object, object> | undefined;\n'
      + '  function checkField(field: object) { walkApplied ??= new Map(); return walkApplied.get(field); }\n'
      + '  for (const item of kept) checkField(item);\n'
      + '  return wrapPolicyCoercion(coercion, rootApplied);\n'
      + '}',
    forbidden: 'function prepareFieldPolicies(coercion) {\n'
      + '  const walkCache = new Map<object, object>();\n'
      + '  let applied: WeakMap<object, object> | undefined;\n'
      + '  function check(field: object) { applied ??= new WeakMap(); return applied.get(field); }\n'
      + '  return { ...coercion, arguments(field: object) { return walkCache.get(field) ?? check(field); } };\n'
      + '}\n'
      + 'let globalHandler: (() => number) | undefined;\n'
      + 'function register(target: { onEvent?: () => boolean }) {\n'
      + '  const names = new Set<string>();\n'
      + '  const seen = new WeakSet<object>();\n'
      + '  globalHandler = () => names.size;\n'
      + '  target.onEvent = () => seen.has(target);\n'
      + '}',
    count: 4,
  },
  {
    rule: 'no-collection-scan-in-loop', file: 'packages/execution/src/engine.ts',
    allowed: 'class Engine {\n'
      + '  drain(wave: Map<string, Map<string, object>>, map: Map<string, number>, obj: Record<string, number>, arr: number[]) {\n'
      + '    for (const k of map.keys()) use(k);\n'
      + '    const keys = Object.keys(obj);\n'
      + '    const first = map.values().next().value;\n'
      + '    for (let i = 0; i < arr.length; i++) arr.splice(i, 1);\n'
      + '    while (this.waveCount) {\n'
      + '      for (const types of wave.values()) {\n'
      + '        for (const record of types.values()) this.resolveRecord(record);\n'
      + '      }\n'
      + '    }\n'
      + '    return [keys, first];\n'
      + '  }\n'
      + '}',
    forbidden: 'class Engine {\n'
      + '  private activeSet = new Set<string>();\n'
      + '  bad(queue: number[], map: Map<string, number>, obj: Record<string, number>) {\n'
      + '    const seen = new Set<string>();\n'
      + '    while (this.overflowQueue?.size) {\n'
      + '      const overflow = this.overflowQueue;\n'
      + '      for (const depth of overflow.keys()) use(depth);\n'
      + '      for (const value of map.values()) use(value);\n'
      + '      for (const entry of map.entries()) use(entry);\n'
      + '      for (const name of seen) use(name);\n'
      + '      for (const name of this.activeSet) use(name);\n'
      + '      const first = map.values().next().value;\n'
      + '      queue.shift();\n'
      + '      queue.unshift(1);\n'
      + '      queue.splice(0, 1);\n'
      + '      Object.keys(obj);\n'
      + '      Object.values(obj);\n'
      + '    }\n'
      + '  }\n'
      + '}',
    count: 11,
  },
  {
    rule: 'safe-engine-error', file: 'packages/execution/src/engine.ts',
    allowed: 'class Engine {\n'
      + '  run(position, field, cause: unknown, args: { error: ErrorRecord }) {\n'
      + '    this.fail(position, field, cause);\n'
      + '    this.fail(position, field, markSafeError(new Error("safe")));\n'
      + '    this.fail(position, field, "Cannot return null for non-nullable field " + field.name + ".");\n'
      + '    this.failRecord(position, field, args.error);\n'
      + '    this.failRecord(position, field, { message: "GraphQL operation exceeds maxPendingIncremental.", extensions: { code: "OPERATION_LIMIT_EXCEEDED" } });\n'
      + '  }\n'
      + '}',
    forbidden: 'class Engine {\n'
      + '  run(position, field, cause: unknown, args: { error: ErrorRecord }, stream: { error: ErrorRecord }, record: ErrorRecord) {\n'
      + '    this.fail(position, field, "GraphQL operation exceeds maxPendingIncremental.", { code: "OPERATION_LIMIT_EXCEEDED" });\n'
      + '    this.fail(position, field, `Static template limit error.`);\n'
      + '    this.fail(position, field, args.error, args.error.extensions);\n'
      + '    this.fail(position, field, stream.error);\n'
      + '    this.fail(position, field, record);\n'
      + '    this.fail(position, field, cause, { code: "OPERATION_LIMIT_EXCEEDED" });\n'
      + '    const ext = { code: "OPERATION_LIMIT_EXCEEDED" };\n'
      + '    this.fail(position, field, cause, ext);\n'
      + '  }\n'
      + '}',
    count: 7,
  },
  {
    rule: 'no-unlisted-possible-types-loop', file: 'packages/graphql-js/src/execution.ts',
    allowed: 'function resolveByPredicate(types) {\n'
      + '  return (value, context, info, abstract) => {\n'
      + '    const possible = types ?? info.schema.getPossibleTypes(abstract);\n'
      + '    for (let i = 0; i < possible.length; i++) use(possible[i]);\n'
      + '  };\n'
      + '}\n'
      + 'class ExecutionAdapter { bindAbstractResolvers(schema, type) {\n'
      + '  const possible = schema.getPossibleTypes(type);\n'
      + '  for (const object of possible) use(object);\n'
      + '} }\n'
      + 'function check(native, schema, name, concrete) {\n'
      + '  hasPossibleType(native.possibleTypes.get(name), concrete);\n'
      + '  return possibleTypes(schema, name).length > 0;\n'
      + '}',
    forbidden: 'function operationRouting(native, schema, type, abstract) {\n'
      + '  for (const possible of native.possibleTypes.get(type.name) ?? []) expand(possible);\n'
      + '  for (const member of possibleTypes(schema, type.name)) expand(member);\n'
      + '  const list = schema.getPossibleTypes(abstract);\n'
      + '  for (let i = 0; i < list.length; i++) expand(list[i]);\n'
      + '  let j = 0;\n'
      + '  while (j < list.length) expand(list[j++]);\n'
      + '  possibleTypes(schema, type.name).map(item => item.name);\n'
      + '}',
    count: 5,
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
    rule: 'no-descriptor-probe', file: 'packages/graphql-js/src/value.ts',
    allowed: 'function argumentNamedType(argument: object) {\n'
      + 'let type = Object.getOwnPropertyDescriptor(argument, "type")?.value;\n'
      + 'type = Object.getOwnPropertyDescriptor(type, "ofType")?.value; return type; }\n'
      + 'function stableInputField(fields: object, key: string) { return Object.getOwnPropertyDescriptor(fields, key)?.value; }',
    forbidden: 'function argumentNamedType(argument: object) {\n'
      + 'const type = Object.getOwnPropertyDescriptor(argument, "other")?.value; return type; }\n'
      + 'function stableInputField(fields: object) { return Object.getOwnPropertyDescriptor(fields, "other"); }',
    count: 2,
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
      + 'const emptyResponse = {}; class Engine { constructor() { const data = { ...emptyResponse, __proto__: null }; } }',
    forbidden: 'const releasedTarget = Object.create(null);\nconst scheduler = Object.create(null);\n'
      + 'const queue = { "__proto__": null, ready: false };\n'
      + 'const unlisted = { ...seed, __proto__: null };\n'
      + 'class Engine { completeObjectArray() { const data = Object.setPrototypeOf({}, null); return data; }\n'
      + 'completeObject() { const data = { __proto__: null, ...seed }; return data; } }\n'
      + 'Reflect.setPrototypeOf(queue, null);',
    count: 7,
  },
  ...['Run the project release script on every change.', 'Use the operator account to publish.'].map(line => ({
    rule: 'no-policy-comments', file: 'packages/validation/src/merge.ts',
    allowed: '// @ref LLP 0008\n// This walk groups response names.\nexport const merge = 1;',
    forbidden: `// @ref LLP 0008\n// ${line}\n// A later paragraph.\nexport const merge = 1;`,
    count: 2,
  })),
  {
    rule: 'no-policy-comments', file: 'packages/execution/src/index.ts',
    allowed: [
      '// @ref LLP 0009#field-plans',
      '/** Collects fields for a selection. */',
      '/** @internal */',
      'export function collect() {}',
    ].join('\n'),
    forbidden: [
      '// @ref LLP 0009#field-plans',
      '// Keep legacy admission rules in this file.',
      '// NOTE(@kitten): A historical workaround because callers should do this.',
      '/** @ref LLP 0009#field-plans */',
      'export const empty = [];',
      '/** Callers must validate the document. */',
      'export type Request = string;',
    ].join('\n'),
    count: 4,
  },
  {
    rule: 'no-legacy-fragment-option', file: 'packages/ast/src/features.ts',
    allowed: 'const fragmentArguments = true;',
    forbidden: 'const experimentalFragmentArguments = true;\n'
      + 'const options = { "experimentalFragmentArguments": true };\n'
      + 'options["experimentalFragmentArguments"];',
    count: 3,
  },
  {
    rule: 'no-unsafe-regex', file: 'packages/runtime/src/security.ts',
    allowed: [
      "const headerToken = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;",
      'const simpleDomain = /^(?:[a-z0-9-]+\\.)*[a-z][a-z0-9-]*$/i;',
      'const sha256Id = /^sha256:[0-9a-f]{64}$/;',
      "const sha = new RegExp('^sha256:[0-9a-f]{64}$');",
      'const preflight = /^(?:sec-|proxy-)/i;',
      'const media = /\\s*;\\s*([!#$%&\'*+.^_`|~0-9a-z-]+)\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([!#$%&\'*+.^_`|~0-9a-z-]+))/iy;',
      'const separated = /^(?:[a-z]+x,)*$/;',
      'const anchored = /^(?:(?:a|aa)b)*$/;',
      'const once = /^(?:(?:a|aa),)*$/;',
    ].join('\n'),
    forbidden: [
      '/(a+)+$/;',
      '/(a|ab)+/;',
      '/^(\\s*:\\s*)*\\s*$/;',
      '/^(\\s*,\\s*)*\\s*$/;',
      '/^(?:a{1,2})+$/;',
      '/^(?:a?a?,)*$/;',
      '/^(?:a?b?a?,)*$/;',
      '/^(?:(?:a|aa)b?)*$/;',
      '/^(?:(?:a|aa)a)*$/;',
      '/^(?:(?:a|aa)(?:a|aa),)*$/;',
      '/^(?:a?(?:a|aa),)*$/;',
      'new RegExp(input);',
    ].join('\n'),
    count: 12,
  },
];

test.each(cases)('lint policy $rule accepts its boundary and rejects the recurring pattern', ({ rule, file, allowed, forbidden, count = 1 }) => {
  const id = rule.includes('/') ? rule : 'gqqql/' + rule;
  const lint = source => lintFixtures({ [file]: source }, { rules: { [id]: customRules[id] } });
  expect(lint(allowed)).toEqual([]);
  expect(lint(forbidden).map(issue => issue.code)).toEqual(Array(count).fill(id.replace('/', '(') + ')'));
});

// @ref LLP 0001#documentation-checks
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
    writeFileSync(active, content + '## Documentation checks\n'
      + 'Use 150 ms windows, a 95% interval and an 8 MiB cap. Report ops/s.\n');
    function verify() {
      const result = spawnSync(process.execPath, [join(scripts, 'check-llp-refs.mjs')], { encoding: 'utf8' });
      if (result.error) throw result.error;
      return result;
    }
    const guide = join(scratch, 'AGENTS.md');
    const published = 'https://github.com/kitten/gqqql/blob/main/';
    const method = readFileSync(join(root, 'llp/0002-using-llp.guide.md'), 'utf8');
    const example = /```md\n([\s\S]*?)```/.exec(method)[1];
    const closing = join(docs, '0042-closing.guide.md');
    writeFileSync(closing, example.replace('NNNN', '0042'));
    writeFileSync(join(scratch, 'close.ts'), '// @' + 'ref LLP 0042#closing\n');
    const consumer = join(scratch, 'packages/example/README.md');
    mkdirSync(join(scratch, 'packages/example'), { recursive: true });
    writeFileSync(consumer, [
      `[Closing](${published}llp/0042-closing.guide.md#closing)`,
      `[Source](${published}close.ts)`,
      '[Other revision](https://github.com/kitten/gqqql/blob/archive/old.md)',
    ].join('\n'));
    writeFileSync(guide, [
      '## Entry point',
      '[Cross-file](llp/0001-fixture.guide.md#check-this-1)',
      '[Details](llp/0001-fixture.guide.md#check-this "Overview")',
      "[Local title](#entry-point 'Overview')",
      '[File title](llp/0001-fixture.guide.md (Overview))',
      '## [Linked heading](#entry-point "Overview (part 1)")',
      '[Check heading](#linked-heading)',
      '[Local](#entry-point)',
      '[Wrapped', 'label](llp/0001-fixture.guide.md#check-this)',
      '[External](https://example.invalid/#unchecked)',
      '`[Ignored](#missing)`',
      '~~~md', '## Hidden', '[Ignored](missing.md)', '~~~',
    ].join('\n'));
    writeFileSync(active, readFileSync(active, 'utf8') + [
      '## Check `this`', '## Check this', '[Entry](../AGENTS.md#entry-point)',
      '[Local](#check-this)', '[Encoded](#check%2Dthis-1)',
      '[Entry](<../AGENTS.md#entry-point> "Title with #fragment")',
    ].join('\n'));
    expect(verify().status).toBe(0);
    writeFileSync(closing, example.replace('NNNN', '0042').replace('## Closing', '## Shutdown') + `[Source](${published}close.ts)\n`);
    writeFileSync(consumer, readFileSync(consumer, 'utf8').replace('close.ts', 'removed.ts')
      + `\n[Directory](${published}llp/)\n`);
    writeFileSync(guide, [
      '[Bad heading](llp/0001-fixture.guide.md#missing "Overview")',
      "[Bad file](llp/missing.md 'Overview')",
      '[Bad encoding](#bad%zz)',
      '[Bad local](#hidden)', '```md', '## Hidden', '```',
    ].join('\n'));

    const plural = 'llp' + 's';
    mkdirSync(join(scratch, plural));
    writeFileSync(join(scratch, 'README.md'), `[Old](./${plural}/rejected/)\n[Old](../${plural})\n${plural.toUpperCase()}/rejected/\n`);
    writeFileSync(join(scratch, 'results.md'), '12,345 ops/s\n4 ns/op\n7% slower\n');
    writeFileSync(active, content + '[Missing](#absent)\n1.3× faster\n## Rejected experiments\n## Alternatives considered\n## Superseded designs\n## Rejected: resolver plans\n');
    writeFileSync(join(docs, '0002-fixture.guide.md'), '# LLP 0002: Fixture\n\n**Status:** Rejected\n');
    writeFileSync(join(scratch, 'fixture.ts'), '/* oxlint-disable */\n');
    const result = verify();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('close.ts:1: anchor #closing not found in LLP 0042');
    expect(result.stderr).toContain('packages/example/README.md:1: missing Markdown heading #closing in llp/0042-closing.guide.md');
    expect(result.stderr).toContain('packages/example/README.md:2: link target is not an existing in-repository artifact');
    expect(result.stderr).toContain('packages/example/README.md:4: link target is not an existing in-repository artifact');
    expect(result.stderr).toMatch(/llp\/0042-closing\.guide\.md:\d+: LLP references an external URL/);
    expect(result.stderr).toContain('scripts/check-llp-refs.mjs:2: anchor #documentation-checks not found in LLP 0001');
    expect(result.stderr).toContain('AGENTS.md:1: missing Markdown heading #missing in llp/0001-fixture.guide.md');
    expect(result.stderr).toContain('AGENTS.md:2: link target is not an existing in-repository artifact');
    expect(result.stderr).not.toContain('Overview');
    expect(result.stderr).toContain('AGENTS.md:3: invalid link encoding');
    expect(result.stderr).toContain('AGENTS.md:4: missing Markdown heading #hidden');
    expect(result.stderr).toContain('llp/0001-fixture.guide.md:4: missing Markdown heading #absent');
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
