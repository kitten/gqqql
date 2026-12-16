// @ref LLP 0005#unnecessary-work
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
const scan = 'no-repeated-linear-scan';
const membership = 'prefer-indexed-type-membership';
const file = 'packages/execution/src/engine.ts';

function lint(code, exceptions = {}, audit = false, path = file) {
  const directory = mkdtempSync(join(tmpdir(), 'gqqql-scans-'));
  try {
    const config = join(directory, '.oxlintrc.json');
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, code);
    writeFileSync(config, JSON.stringify({
      categories: { correctness: 'off' },
      jsPlugins: [{ name: 'gqqql', specifier: join(root, 'scripts/lint/gqqql.mjs') }],
      rules: {
        ['gqqql/' + scan]: ['error', { [path]: exceptions }, audit],
        ['gqqql/' + membership]: ['error', {}, audit],
      },
    }));
    const result = spawnSync('pnpm', ['exec', 'oxlint', '-c', config, '--format', 'json', target],
      { cwd: root, encoding: 'utf8' });
    if (result.error) throw result.error;
    const { diagnostics } = JSON.parse(result.stdout);
    expect(result.status, result.stderr).toBe(diagnostics.length ? 1 : 0);
    return diagnostics.sort((a, b) => a.labels[0].span.offset - b.labels[0].span.offset);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

test('replays the six removed searches and checks their replacements', () => {
  const source = `
    import { possibleTypes as types, type Schema as Native } from '@gqqql/schema/internal';
    import type { GraphQLResult as Result } from '@gqqql/execution';
    function validate(batch) {
      for (const type of batch.implementers) for (const name of target.interfaces) {
        if (!type.interfaces.includes(name)) report();
        if (!verified.has(name)) report();
      }
    }
    function sameNamedValues(left, right) {
      for (let i = 0; i < left.length; i++) {
        const item = left[i];
        right[i].name === item.name ? right[i] : right.find(candidate => candidate.name === item.name);
        (index ??= makeIndex(right)).get(item.name);
      }
    }
    function maskResult(errors, original?: Result) {
      const prior = original?.errors;
      for (const error of errors) {
        original.errors?.includes(error);
        prior && (prior.length < 16 ? prior.includes(error) : (ids ??= new Set(prior)).has(error));
      }
    }
    function overlaps(schema) {
      const candidates = types(schema, target);
      types(schema, parent).some(type => candidates.includes(type));
      typesOverlap(schema, parent, target);
    }
    class Engine {
      check(object) {
        this.plan.schema.possibleTypes.get(name)?.includes(object);
        hasPossibleType(this.plan.schema.possibleTypes.get(name), object);
      }
    }
    function appliesTo(schema: Native, type) {
      schema.possibleTypes.get(name)?.includes(type);
      hasPossibleType(schema.possibleTypes.get(name), type);
    }
  `;
  const issues = lint(source);
  expect(issues.map(issue => issue.code)).toEqual(
    [scan, scan, scan, membership, membership, membership].map(name => 'gqqql(' + name + ')'));
  expect(issues.map(issue => source.slice(issue.labels[0].span.offset,
    issue.labels[0].span.offset + issue.labels[0].span.length))).toEqual([
    'type.interfaces.includes(name)', 'right.find(candidate => candidate.name === item.name)',
    'original.errors?.includes(error)', 'candidates.includes(type)',
    'this.plan.schema.possibleTypes.get(name)?.includes(object)', 'schema.possibleTypes.get(name)?.includes(type)',
  ]);
});

test('matches all iteration forms and ignores local children and deferred callbacks', () => {
  const repeated = [
    'for (const x of rows) list.includes(x);',
    'for (const key in rows) list.indexOf(key);',
    'for (let i = 0; i < rows.length; i++) list.lastIndexOf(rows[i]);',
    'while (queue.length) { const item = queue.pop(); list.findLast(x => x === item); }',
    'do { const item = queue.pop(); list.findLastIndex(x => x === item); } while (queue.length);',
    ...['map', 'flatMap', 'some', 'filter', 'every', 'find', 'forEach', 'reduce', 'reduceRight']
      .map(method => 'rows.' + method + '((item) => list.some(x => x === item));'),
    'for (const item of rows) list.every(x => x !== item);',
    'for (const item of rows) directives.findIndex(x => x.name === item.name);',
    'for (const item of rows) tuple?.includes(item);',
  ];
  const issues = lint([
    'function scan(rows, list: readonly string[], queue, schema, tuple: readonly [string, string]) {',
    'const directives = schema.getDirectives();',
    ...repeated,
    'rows.map(item => item.children.find(child => child.key === item.key));',
    'rows.map(item => list.some(item => item.active));',
    'rows.map(item => list.find(item => item.name === item.key));',
    'rows.map(item => later(() => list.includes(item)));',
    'rows.map(item => { const own = [item]; return own.includes(item); });',
    'for (const item of rows) list.indexOf(item, cursor++);',
    'for (const item of rows) { const contains = list.includes; contains.call(list, item); }',
    'for (const item of rows) { index ??= new Set(list); index.has(item); }',
    '}',
  ].join('\n'));
  expect(issues.map(issue => issue.labels[0].span.line)).toEqual(repeated.map((_, i) => i + 3));
});

test('tracks list evidence by binding and ignores unrelated APIs and changed receivers', () => {
  const issues = lint(`
    import { possibleTypes as possible } from '@gqqql/schema';
    import { possibleTypes as unrelated } from './other';
    import { specifiedDirectives as builtins } from './builtins';
    function check(rows, schema, text: string, unknown, list: Array<string>, possible) {
      const local = { find() {}, includes() {} };
      let changing: string[] = [];
      for (const row of rows) {
        'text'.includes(row);
        text.indexOf(row);
        \`text\`.includes(row);
        local.find(x => x === row);
        local.includes(row);
        unknown.interfaces.includes(row);
        unknown.includes(row);
        changing = row.values;
        changing.includes(row);
        possible(schema, key).includes(row);
        unrelated(schema, key).includes(row);
        schema.possibleTypes.get(key)?.includes(row);
        schema.getPossibleTypes(key).includes(row);
        { const list = 'text'; list.includes(row); }
        builtins.includes(row);
        list.includes(row);
      }
    }
    function visit(schema, type) {
      possible(schema, key).indexOf(type);
      possible(schema, key).some(item => item === type);
    }
  `, {}, true);
  expect(issues.map(issue => JSON.parse(issue.message).site)).toEqual([
    'check/builtins.includes', 'check/list.includes', 'visit/possible(schema,key).indexOf', 'visit/possible(schema,key).some',
  ]);
});

test('accepts only a dominating literal length bound on the same list with no intervening mutation', () => {
  const issues = lint(`
    import type { GraphQLResult } from '@gqqql/execution';
    function mask(original: GraphQLResult, list: string[], other: string[], errors, limit) {
      const prior = original?.errors;
      for (const error of errors) {
        if (list.length <= 32) list.includes(error);
        if (prior.length < 16) prior.includes(error);
        if (list.length <= 33) list.includes(error);
        if (list.length <= limit) list.includes(error);
        if (other.length <= 32) list.includes(error);
        if (list.length <= 32) { list.push(error); list.includes(error); }
        if (list.length <= 32) { mutate(list); list.includes(error); }
        if (list.length <= 32) { list.length = 40; list.includes(error); }
        if (list.length <= 32) {} else list.includes(error);
        prior.includes(error);
        if (list.length <= 32) list.includes((mutate(list), error));
      }
      if (list.length <= 32) for (const error of errors) list.includes(error);
      if (list.length <= 32) for (const error of errors) {
        list.includes(error);
        list.push(error);
      }
    }
  `);
  expect(issues.map(issue => issue.labels[0].span.line)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 20]);
});

test('reports a growing accumulator once with the loop and append lines', () => {
  const issues = lint(`function merge(added) {
    const items = [];
    for (const item of added) {
      if (!items.includes(item)) {
        items.push(item);
      }
    }
  }`);
  expect(issues).toHaveLength(1);
  expect(issues[0].message).toContain('merge/items.includes');
  expect(issues[0].message).toContain('iteration on line 3 grows on line 5');
});

test('separates registration and branch keys and rejects ambiguous exemptions', () => {
  const body = `
    function validate(pending, factories: Rule[]) {
      for (const rule of pending) if (factories.includes(rule)) continue;
      for (const rule of pending) if (proof.standard || !factories.includes(rule)) add(rule);
    }
    const checks = {
      ...family(['typeName'], (schema, report, batch) => {
        for (const item of batch.declarations) schema.errors.some(x => x.id === item.id);
      }),
    };
    const field = on([Kind.Field], context => node => {
      for (const arg of node.args) context.fields.find(x => x.name === arg.name);
    });
    function ambiguous(list: string[], rows) {
      for (const x of rows) {
        list.includes(x);
        list.includes(x);
      }
    }
  `;
  const first = 'validate/factories.includes/if(factories.includes(rule))';
  const second = 'validate/factories.includes/if(proof.standard||!factories.includes(rule))';
  expect(lint(body, {}, true).map(issue => JSON.parse(issue.message).site)).toEqual([
    first, second, "checks/family(['typeName'])/schema.errors.some", 'field/on([Kind.Field])/context.fields.find', null, null,
  ]);
  const reference = '@ref LLP 0005#unnecessary-work';
  const remaining = lint(body, { [first]: reference, 'ambiguous/list.includes': reference, '<anonymous>/list.includes': reference });
  expect(remaining).toHaveLength(5);
  expect(remaining[0].message).toContain(second);
});

test('limits the schema model fallback to the overlap helper', () => {
  const issues = lint(`
    export function possibleTypes(schema, name) { return schema.possibleTypes.get(name); }
    function typesOverlap(schema, left) {
      const right = possibleTypes(schema, name);
      return left.some(type => right.includes(type));
    }
    function bypass(schema, type) {
      return possibleTypes(schema, name).includes(type);
    }
  `, {}, true, 'packages/schema/src/model.ts');
  expect(issues.map(issue => JSON.parse(issue.message).site)).toEqual(['bypass/possibleTypes(schema,name).includes']);
});
