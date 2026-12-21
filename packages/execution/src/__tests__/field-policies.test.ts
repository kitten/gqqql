import { resolveFeatures } from '@gqqql/ast/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { schemaFromSDL, type Schema } from '@gqqql/schema';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, test } from 'vitest';
import { execute } from '../index';
import { operationCost, validatedDocument, type ExecutionIntegrationOptions } from '../integration';
// @ref LLP 0018#before-execution

type Policies = NonNullable<Schema['fieldPolicies']>;

const types = ['A', 'B', 'C'] as const;
const levels = 3;
const fields =
  Array.from({ length: levels }, (_, i) => 'g' + i + ': Node').join(' ') +
  ' leaf: Int other: Int list(n: Int): [Node] count(ids: [ID]): Int';
// NOTE(@kitten): `D` has no type condition, so its scopes stay unmerged and are shared with other paths.
const sdl =
  'interface Node { ' +
  fields +
  ' } ' +
  [...types, 'D'].map(type => 'type ' + type + ' implements Node { ' + fields + ' }').join(' ') +
  ' type Query { node: Node }';

// NOTE(@kitten): Each level merges the next level with a marker chain per type condition. A marker chain ends at `tail`.
function chains(tail: (type: string, level: number) => string): string {
  const next = (prefix: string, level: number, leaf: string) =>
    level < levels ? '{ ...' + prefix + level + ' }' : '{ ' + leaf + ' }';
  const fragments: string[] = [];
  for (let i = 0; i < levels; i++) {
    fragments.push(
      'fragment L' +
        i +
        ' on Node { g' +
        i +
        ' ' +
        next('L', i + 1, 'leaf') +
        types
          .map(
            type =>
              ' ... on ' +
              type +
              ' { g' +
              i +
              ' ' +
              next('M' + type + i + '_', i + 1, tail(type, i)) +
              ' }',
          )
          .join('') +
        ' }',
    );
    for (const type of types) {
      for (let j = i + 1; j < levels; j++) {
        fragments.push(
          'fragment M' +
            type +
            i +
            '_' +
            j +
            ' on Node { g' +
            j +
            ' ' +
            next('M' + type + i + '_', j + 1, tail(type, i)) +
            ' }',
        );
      }
    }
  }
  return fragments.join(' ');
}

const plainTail = () => 'leaf';
const otherTail = (type: string) => (type === 'B' ? 'other' : 'leaf');
const paged: Policies = { 'Node.list': { pagination: { sizeArgument: 'n' } } };
const weighted: Policies = {
  ...paged,
  'Node.g1': { costWeight: 2 },
  'B.g0': { costWeight: 3 },
  'A.leaf': { costWeight: 5 },
};

interface Walk {
  readonly name: string;
  readonly options: Readonly<Record<PropertyKey, unknown>>;
}

const walks: readonly Walk[] = [
  { name: 'unvalidated', options: { validate: false } },
  { name: 'validated by the runner', options: { validate: true, [validatedDocument]: true } },
];

function run(schema: Schema, source: string, ceiling: number, walk: Walk, bound = false) {
  const document = bound ? parseWithFragmentArguments(source) : parse(source);
  return execute({
    schema,
    document,
    root: { node: null },
    [operationCost]: ceiling,
    ...walk.options,
  } as ExecutionIntegrationOptions);
}

function accepted(
  schema: Schema,
  source: string,
  ceiling: number,
  walk: Walk,
  bound = false,
): boolean {
  const result = run(schema, source, ceiling, walk, bound);
  if ('data' in result && !result.errors) return true;
  expect(result).toMatchObject({ errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] });
  return false;
}

function total(schema: Schema, source: string, walk: Walk, bound = false): number {
  let low = 0;
  let high = 1;
  while (!accepted(schema, source, high, walk, bound)) high *= 2;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (accepted(schema, source, middle, walk, bound)) high = middle;
    else low = middle;
  }
  return high;
}

const cases: readonly (readonly [string, string, Policies])[] = [
  ['merged chains', '{ node { ...L0 } } ' + chains(plainTail), weighted],
  [
    'merged chains with a differing marker leaf',
    '{ node { ...L0 } } ' + chains(otherTail),
    weighted,
  ],
  [
    'a zero page walked before a page of 3',
    '{ node { some: list(n: 3) { ...L0 } zero: list(n: 0) { ...L0 } } } ' + chains(otherTail),
    weighted,
  ],
  [
    'a page of 3 walked before a zero page',
    '{ node { zero: list(n: 0) { ...L0 } some: list(n: 3) { ...L0 } } } ' + chains(otherTail),
    weighted,
  ],
  [
    'a zero page inside a page of 2',
    '{ node { some: list(n: 2) { ...L0 } zero: list(n: 2) { list(n: 0) { ...L0 } } } } ' +
      chains(otherTail),
    weighted,
  ],
];

test.each(walks)('charges concrete defaults under inherited pagination ($name)', walk => {
  const schema = schemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      interface Node { list(n: Int): [Int] }
      type A implements Node { list(n: Int = 2): [Int] }
      type B implements Node { list(n: Int = 3): [Int] }
    `),
    { fieldPolicies: paged },
  );
  expect(total(schema, '{ node { list } }', walk)).toBe(1 + 2 + 3);
});

test.each(walks)('separates a narrowed return from equivalent siblings ($name)', walk => {
  const schema = schemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      interface Node { child: Node leaf: Int }
      type A implements Node { child: Node leaf: Int }
      type B implements Node { child: Node leaf: Int }
      type C implements Node { child: C leaf: Int }
    `),
  );
  expect(total(schema, '{ node { child { leaf } } }', walk)).toBe(1 + 2 * (1 + 3) + (1 + 1));
});

test('distinguishes a zero list page from a zero connection size on an unvalidated union', () => {
  const schema = schemaFromSDL(
    parseSchema(`
      type Query { node: Node }
      union Node = A | B
      type A { children(n: Int): [Child] }
      type B { children(n: Int): Child }
      type Child { leaf: Int }
    `),
    {
      fieldPolicies: {
        'A.children': { costMultiplier: ['n'] },
        'B.children': { costMultiplier: ['n'] },
      },
    },
  );
  expect(total(schema, '{ node { children(n: 0) { leaf } } }', walks[0])).toBe(1 + 1 + (1 + 1));
});

describe('validated policy walks match the merged-scope totals', () => {
  test.each(cases)('%s', (_, source, policies) => {
    const schema = schemaFromSDL(parseSchema(sdl), { fieldPolicies: policies });
    const totals = walks.map(walk => total(schema, source, walk));
    expect(new Set(totals).size).toBe(1);
  });

  test('with fragment bindings', () => {
    const schema = profileSchemaFromSDL(
      parseSchema(sdl),
      resolveFeatures({ fragmentArguments: true }),
      weighted,
    );
    const source =
      '{ node { ...S(n: 2) ...Z(n: 0) } } fragment S($n: Int) on Node { some: list(n: $n) { ...L0 } } ' +
      'fragment Z($n: Int) on Node { zero: list(n: $n) { ...L0 } } ' +
      chains(otherTail);
    const totals = walks.map(walk => total(schema, source, walk, true));
    expect(new Set(totals).size).toBe(1);
  });
});

describe('validated policy walks check inputs reached only through merged scopes', () => {
  const policies: Policies = { ...paged, 'C.count': { bulkIds: { argument: 'ids', maxIds: 2 } } };
  const schema = schemaFromSDL(parseSchema(sdl), { fieldPolicies: policies });
  // NOTE(@kitten): Only the marker chain under `... on C` at the first level selects the oversized list.
  const tail = (type: string, level: number) =>
    type === 'C' && level === 0 ? 'count(ids: [1, 2, 3])' : 'leaf';
  const sources = [
    ['without a page', '{ node { ...L0 } } ' + chains(tail)],
    [
      'below a zero page',
      '{ node { some: list(n: 2) { ...L0 } zero: list(n: 0) { ...L0 } } } ' + chains(tail),
    ],
  ] as const;
  test.each(
    walks.flatMap(walk =>
      sources.map(([name, source]) => [walk.name, name, walk, source] as const),
    ),
  )('%s %s', (_, __, walk, source) => {
    for (const ceiling of [Infinity, 1e9]) {
      expect(run(schema, source, ceiling, walk)).toMatchObject({
        errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }],
      });
    }
  });
});

test('charges distinct nested keys and list layers before the first mutation write', () => {
  const schema = schemaFromSDL(
    parseSchema(`
      type Query { ok: Boolean }
      type Mutation { save: Page }
      type Page { rows: [[Item!]!]! }
      type Item { value: Int }
    `),
  );
  let writes = 0;
  const plainResolvers = {
    'Mutation.save': () => {
      writes++;
      return null;
    },
  };
  for (const selection of [
    'value other: value',
    'value value other: value',
    'value ... on Item { other: value }',
    'value other: value @include(if: true)',
  ]) {
    const document = parse('mutation { save { rows { ' + selection + ' } } }');
    const attempt = (ceiling: number) =>
      execute({
        schema,
        document,
        plainResolvers,
        validate: true,
        [validatedDocument]: true,
        [operationCost]: ceiling,
      } as ExecutionIntegrationOptions);
    writes = 0;
    expect(attempt(5)).toMatchObject({
      errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
    });
    expect(writes).toBe(0);
    expect(attempt(6)).toEqual({ data: { save: null } });
    expect(writes).toBe(1);
  }
});
