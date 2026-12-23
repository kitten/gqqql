import type { Schema } from '@gqqql/schema';
import { describe, expect, test } from 'vitest';
import { createGraphQL } from '../index';
// @ref LLP 0018#before-execution

// NOTE(@kitten): A total T is pinned by runner acceptance at maxOperationCost T and input rejection at T - 1.

type Policies = NonNullable<Schema['fieldPolicies']>;
type Variables = Readonly<Record<string, unknown>>;

interface CostCase {
  readonly name: string;
  readonly sdl: string;
  readonly policies: Policies;
  readonly query: string;
  readonly variables?: Variables;
  readonly total: number;
}

const limitCode = 'OPERATION_LIMIT_EXCEEDED';
const searchBound = 2 ** 40;
const profiles = [false, true] as const;
const apis = new Map(
  profiles.map(fragmentArguments => [
    fragmentArguments,
    createGraphQL({ features: { fragmentArguments } }),
  ]),
);

function schemaFor(fragmentArguments: boolean, sdl: string, policies: Policies): Schema {
  const api = apis.get(fragmentArguments)!;
  return api.schemaFromSDL(api.parseSchema(sdl), { fieldPolicies: policies });
}

async function accepts(
  fragmentArguments: boolean,
  schema: Schema,
  query: string,
  variables: Variables | undefined,
  ceiling: number,
): Promise<boolean> {
  const run = apis.get(fragmentArguments)!.createRunner({
    schema,
    security: {
      limits: {
        maxOperationCost: ceiling,
        maxExpandedSelections: Infinity,
        maxFieldMergeComparisons: Infinity,
        maxDepth: 64,
      },
    },
  });
  const { phase, result } = await run.run({
    query,
    variables: variables as Record<string, unknown>,
  });
  if (phase === 'execution') return true;
  expect({ phase, code: result.errors?.[0]?.extensions?.code }).toEqual({
    phase: 'input',
    code: limitCode,
  });
  return false;
}

async function measure(
  fragmentArguments: boolean,
  entry: Omit<CostCase, 'total'>,
): Promise<number> {
  const schema = schemaFor(fragmentArguments, entry.sdl, entry.policies);
  const check = (ceiling: number) =>
    accepts(fragmentArguments, schema, entry.query, entry.variables, ceiling);
  if (await check(1)) return 1;
  let rejected = 1;
  let accepted = 2;
  while (!(await check(accepted))) {
    rejected = accepted;
    accepted *= 2;
    if (accepted > searchBound) throw new Error('Operation cost exceeds the search bound.');
  }
  while (accepted - rejected > 1) {
    const middle = Math.floor((accepted + rejected) / 2);
    if (await check(middle)) accepted = middle;
    else rejected = middle;
  }
  return accepted;
}

async function expectPinned(fragmentArguments: boolean, entry: CostCase): Promise<void> {
  const schema = schemaFor(fragmentArguments, entry.sdl, entry.policies);
  expect(await accepts(fragmentArguments, schema, entry.query, entry.variables, entry.total)).toBe(
    true,
  );
  // NOTE(@kitten): maxOperationCost is positive, so a total of 1 is pinned by acceptance at 1 alone.
  if (entry.total > 1)
    expect(
      await accepts(fragmentArguments, schema, entry.query, entry.variables, entry.total - 1),
    ).toBe(false);
}

const shopSDL = `
  interface Entry { id: Int value: Int list(n: Int): [Entry] next: Entry }
  type A implements Entry { id: Int value: Int list(n: Int): [Entry] next: Entry a: Int }
  type B implements Entry { id: Int value: Int list(n: Int): [Entry] next: Entry b: Int }
  type C implements Entry { id: Int value: Int list(n: Int): [Entry] next: Entry c: Int }
  union AB = A | B
  type Item { x: Int y: Int z: Int child: Item items(n: Int): [Item] entry: Entry pick: AB tags: [Int] }
  type Query {
    x: Int y: Int z: Int item: Item items(n: Int): [Item] entry: Entry entries(n: Int): [Entry]
    pick: AB picks(n: Int): [AB] plain: [Item]
  }
  type Mutation { x: Int item: Item }
`;

const shopPolicies: Policies = {
  'Query.items': { pagination: { sizeArgument: 'n' } },
  'Item.items': { pagination: { sizeArgument: 'n', defaultSize: 3, maxSize: 5 } },
  'Query.entries': { pagination: { sizeArgument: 'n', maxSize: 10 }, costWeight: 2 },
  'Entry.list': { pagination: { sizeArgument: 'n', defaultSize: 2 } },
  'Query.picks': { pagination: { sizeArgument: 'n' } },
  'Item.y': { costWeight: 4 },
  'Entry.id': { costWeight: 3 },
  'C.id': { costWeight: 7 },
  'B.value': { costWeight: 2 },
  'A.a': { costWeight: 5 },
};

function shop(name: string, query: string, total: number, variables?: Variables): CostCase {
  return { name, sdl: shopSDL, policies: shopPolicies, query, variables, total };
}

const conditional =
  'query($s: Boolean!, $i: Boolean!) { x @skip(if: $s) y @include(if: $i) item @include(if: $i) { x y @skip(if: $s) } }';
const shared =
  'query($n: Int) { items(n: 2) { ...F } other: items(n: $n) { ...F } } ' +
  'fragment F on Item { child { x } items(n: 1) { y } }';

const ordinaryCases: readonly CostCase[] = [
  shop('an unsized object list', '{ plain { x y } }', 7),
  shop('an unsized scalar list', '{ item { tags } }', 3),
  shop('an unsized list under a page', '{ items(n: 3) { tags } }', 9),
  shop('flat scalar fields', '{ x z }', 2),
  shop('nested objects', '{ item { x child { x z } } }', 5),
  shop('costWeight overrides', '{ item { y child { y } } }', 10),
  shop('aliases', '{ a: x b: x item { p: y q: y } }', 11),
  shop(
    'fragment reused at several depths',
    '{ item { ...F child { ...F child { ...F } } } } fragment F on Item { x y }',
    18,
  ),
  shop('duplicate fields merged by response key', '{ item { x } item { y } }', 6),
  shop(
    'nested duplicate fields merged by response key',
    '{ item { child { x } } item { child { y } x } }',
    8,
  ),
  shop('@skip and @include both active', conditional, 3, { s: true, i: true }),
  shop('@skip and @include both inactive', conditional, 1, { s: false, i: false }),
  shop('@skip inactive and @include active', conditional, 8, { s: false, i: true }),
  shop('mutation', 'mutation { x item { y } }', 6),
];

const paginationCases: readonly CostCase[] = [
  // NOTE(@kitten): An empty page still charges its field once, and its subtree zero times.
  shop('page size 0', '{ items(n: 0) { x child { x } } }', 1),
  shop('page size 1', '{ items(n: 1) { x child { x } } }', 4),
  shop('page size 2', '{ items(n: 2) { x child { x } } }', 8),
  shop('default page size', '{ items { x } }', 40),
  shop('page size clamped by maxSize', '{ items(n: 500) { x } }', 200),
  shop(
    'nested pages with default and clamped sizes',
    '{ items(n: 2) { items { x } more: items(n: 9) { y } } }',
    64,
  ),
  shop('variable page size', 'query($n: Int) { items(n: $n) { x } }', 8, { n: 4 }),
  shop('null variable page size uses default', 'query($n: Int) { items(n: $n) { x } }', 40, {
    n: null,
  }),
  shop('omitted variable page size uses default', 'query($n: Int) { items(n: $n) { x } }', 40, {}),
  shop('shared fragment under page sizes 2 and 0', shared, 17, { n: 0 }),
  shop('shared fragment under page sizes 2 and 3', shared, 40, { n: 3 }),
];

const abstractCases: readonly CostCase[] = [
  shop('interface field over three implementations', '{ entry { id value } }', 18),
  shop('union with inline fragments', '{ pick { ... on A { a value } ... on B { b value } } }', 10),
  shop('union __typename only', '{ pick { __typename } }', 3),
  shop(
    'fragment on an interface with type conditions',
    '{ entry { ...E } entries(n: 2) { ...E } } fragment E on Entry { id ... on A { a } ... on C { c id } }',
    62,
  ),
  shop('nested abstract fields', '{ entry { next { next { value } } } }', 49),
  {
    name: 'implementations with different abstract return types for the same selection',
    sdl: `
      interface Node { value: Int }
      interface Special implements Node { value: Int }
      type A implements Node & Special { value: Int }
      type B implements Node { value: Int }
      interface Parent { child: Node }
      type Wide implements Parent { child: Node }
      type Narrow implements Parent { child: Special }
      type Query { parent: Parent }
    `,
    policies: { 'B.value': { costWeight: 3 } },
    query: '{ parent { child { value } } }',
    total: 1 + (1 + 1 + 3) + (1 + 1),
  },
  shop(
    'paginated union list',
    '{ picks(n: 3) { ... on A { next { id } } ... on B { value } } }',
    51,
  ),
];

const nestedCases: readonly CostCase[] = [
  shop(
    'pages inside pages inside an abstract list',
    '{ entries(n: 2) { list(n: 3) { list { value ... on B { b } } } } }',
    670,
  ),
  shop(
    'abstract pages under object pages',
    '{ items(n: 2) { entry { list(n: 4) { ... on A { a } ... on C { id } } } items(n: 2) { entry { id } } } }',
    376,
  ),
  shop('inherited interface pagination default', '{ entry { list { id } } }', 85),
  shop('abstract page clamped by maxSize with costWeight', '{ entries(n: 50) { id } }', 150),
];

interface MergedShape {
  readonly types: readonly string[];
  readonly depth: number;
  readonly markerLeaf?: string;
  readonly listLevel?: number;
  readonly concreteRoot?: boolean;
}

// NOTE(@kitten): Each level spreads the next level and, under every type condition, a marker chain to the last level.
function mergedScopes(shape: MergedShape): {
  readonly sdl: string;
  readonly query: string;
  readonly fragments: string;
} {
  const { types, depth, markerLeaf = 'leaf', listLevel } = shape;
  const fields =
    Array.from({ length: depth }, (_, i) => 'g' + i + ': Node').join(' ') +
    ' leaf: Int other: Int list(n: Int): [Node]';
  const sdl =
    'interface Node { ' +
    fields +
    ' } ' +
    types.map(type => 'type ' + type + ' implements Node { ' + fields + ' }').join(' ') +
    ' type Query { node: Node a: ' +
    types[0] +
    ' }';
  const field = (level: number) => (level === listLevel ? 'list(n: $n)' : 'g' + level);
  const next = (prefix: string, level: number, leaf: string) =>
    level < depth ? '...' + prefix + level : leaf;
  const fragments: string[] = [];
  for (let i = 0; i < depth; i++) {
    const conditions = types
      .map(
        type =>
          ' ... on ' +
          type +
          ' { ' +
          field(i) +
          ' { ' +
          next('M_' + type + '_' + i + '_', i + 1, markerLeaf) +
          ' } }',
      )
      .join('');
    fragments.push(
      'fragment L_' +
        i +
        ' on Node { ' +
        field(i) +
        ' { ' +
        next('L_', i + 1, 'leaf') +
        ' }' +
        conditions +
        ' }',
    );
    for (const type of types) {
      for (let j = i + 1; j < depth; j++) {
        const prefix = 'M_' + type + '_' + i + '_';
        fragments.push(
          'fragment ' +
            prefix +
            j +
            ' on Node { ' +
            field(j) +
            ' { ' +
            next(prefix, j + 1, markerLeaf) +
            ' } }',
        );
      }
    }
  }
  const header = listLevel === undefined ? '' : 'query($n: Int) ';
  const query =
    header +
    '{ node { ...L_0 }' +
    (shape.concreteRoot ? ' a { ...L_0 }' : '') +
    ' } ' +
    fragments.join(' ');
  return { sdl, query, fragments: fragments.join(' ') };
}

function merged(
  name: string,
  shape: MergedShape,
  total: number,
  policies: Policies = {},
  variables?: Variables,
): CostCase {
  const { sdl, query } = mergedScopes(shape);
  return { name, sdl, query, policies, variables, total };
}

// NOTE(@kitten): The same merged scopes below two pages. The later field is walked first.
function pagedTwice(
  name: string,
  shape: MergedShape,
  selection: string,
  total: number,
  policies: Policies,
): CostCase {
  const { sdl, fragments } = mergedScopes(shape);
  return { name, sdl, query: selection + ' ' + fragments, policies, total };
}

const AB = ['A', 'B'] as const;
const ABC = ['A', 'B', 'C'] as const;
const ABCD = ['A', 'B', 'C', 'D'] as const;
const weights: Policies = {
  'Node.g1': { costWeight: 2 },
  'B.g0': { costWeight: 3 },
  'A.leaf': { costWeight: 5 },
};
const paged: Policies = { 'Node.list': { pagination: { sizeArgument: 'n' } } };

// NOTE(@kitten): Abstract fields charge each possible type. K=2 depth 2 is 1 + 2 * (1 + 2 * (1 + 2 * 1)).
const mergedCases: readonly CostCase[] = [
  merged('K=2 depth 2', { types: AB, depth: 2 }, 15),
  merged('K=2 depth 3', { types: AB, depth: 3 }, 31),
  merged('K=3 depth 3', { types: ABC, depth: 3 }, 121),
  merged('K=3 depth 4', { types: ABC, depth: 4 }, 364),
  merged('K=4 depth 3', { types: ABCD, depth: 3 }, 341),
  merged('K=3 depth 3 with costWeights', { types: ABC, depth: 3 }, 240, weights),
  merged('K=3 depth 4 with costWeights', { types: ABC, depth: 4 }, 699, weights),
  merged('K=2 depth 3 page size 0 at level 1', { types: AB, depth: 3, listLevel: 1 }, 7, paged, {
    n: 0,
  }),
  merged('K=2 depth 3 page size 1 at level 1', { types: AB, depth: 3, listLevel: 1 }, 31, paged, {
    n: 1,
  }),
  merged('K=2 depth 3 page size 3 at level 1', { types: AB, depth: 3, listLevel: 1 }, 87, paged, {
    n: 3,
  }),
  merged('K=3 depth 3 page size 3 at level 0', { types: ABC, depth: 3, listLevel: 0 }, 361, paged, {
    n: 3,
  }),
  merged(
    'K=3 depth 4 page size 3 at level 2 with costWeights',
    { types: ABC, depth: 4, listLevel: 2 },
    2049,
    { ...paged, ...weights },
    { n: 3 },
  ),
  merged('K=2 depth 3 marker leaf differs', { types: AB, depth: 3, markerLeaf: 'other' }, 47),
  merged('K=3 depth 3 marker leaf differs', { types: ABC, depth: 3, markerLeaf: 'other' }, 202),
  merged(
    'K=3 depth 4 marker leaf differs with costWeights',
    { types: ABC, depth: 4, markerLeaf: 'other' },
    942,
    weights,
  ),
  merged(
    'K=3 depth 3 marker leaf differs page size 3 at level 1',
    { types: ABC, depth: 3, markerLeaf: 'other', listLevel: 1 },
    598,
    paged,
    { n: 3 },
  ),
  merged(
    'K=3 depth 3 reached under abstract and concrete parents',
    { types: ABC, depth: 3, concreteRoot: true },
    162,
  ),
  merged(
    'K=3 depth 3 two parents marker leaf differs with costWeights',
    { types: ABC, depth: 3, concreteRoot: true, markerLeaf: 'other' },
    428,
    weights,
  ),
  merged(
    'K=2 depth 4 two parents page size 0 at level 2',
    { types: AB, depth: 4, concreteRoot: true, listLevel: 2 },
    23,
    paged,
    { n: 0 },
  ),
];

const pagedTwiceCases: readonly CostCase[] = [
  pagedTwice(
    'K=3 depth 3 zero page walked before a page of 2',
    { types: ABC, depth: 3 },
    '{ node { some: list(n: 2) { ...L_0 } zero: list(n: 0) { ...L_0 } } }',
    730,
    paged,
  ),
  pagedTwice(
    'K=3 depth 3 page of 2 walked before a zero page',
    { types: ABC, depth: 3 },
    '{ node { zero: list(n: 0) { ...L_0 } some: list(n: 2) { ...L_0 } } }',
    730,
    paged,
  ),
  pagedTwice(
    'K=3 depth 3 marker leaf differs zero page first with costWeights',
    { types: ABC, depth: 3, markerLeaf: 'other' },
    '{ node { some: list(n: 3) { ...L_0 } zero: list(n: 0) { ...L_0 } } }',
    2893,
    { ...paged, ...weights },
  ),
  pagedTwice(
    'K=2 depth 4 zero page inside a page first',
    { types: AB, depth: 4 },
    '{ node { some: list(n: 2) { ...L_0 } zero: list(n: 2) { list(n: 0) { ...L_0 } } } }',
    265,
    paged,
  ),
];

const boundCases: readonly CostCase[] = [
  shop(
    'equal fragment inputs under different page sizes',
    '{ items(n: 2) { ...F(n: 3) } other: items(n: 1) { ...F(n: 3) } } ' +
      'fragment F($n: Int) on Item { items(n: $n) { y } }',
    (2 + 1) * (1 + 3 + 3 * 4),
  ),
  pagedTwice(
    'K=3 depth 3 bound zero page walked first',
    { types: ABC, depth: 3 },
    '{ node { ...S(n: 2) ...Z(n: 0) } } fragment S($n: Int) on Node { some: list(n: $n) { ...L_0 } } ' +
      'fragment Z($n: Int) on Node { zero: list(n: $n) { ...L_0 } }',
    730,
    paged,
  ),
  pagedTwice(
    'K=3 depth 3 bound page of 2 walked first',
    { types: ABC, depth: 3 },
    '{ node { ...Z(n: 0) ...S(n: 2) } } fragment S($n: Int) on Node { some: list(n: $n) { ...L_0 } } ' +
      'fragment Z($n: Int) on Node { zero: list(n: $n) { ...L_0 } }',
    730,
    paged,
  ),
  pagedTwice(
    'K=3 depth 3 bound pages of 2 and 3 with costWeights',
    { types: ABC, depth: 3, markerLeaf: 'other' },
    '{ node { ...S(n: 2) ...Z(n: 3) } } fragment S($n: Int) on Node { some: list(n: $n) { ...L_0 } } ' +
      'fragment Z($n: Int) on Node { zero: list(n: $n) { ...L_0 } }',
    4816,
    { ...paged, ...weights },
  ),
];

const groups = {
  ordinary: ordinaryCases,
  pagination: paginationCases,
  abstract: abstractCases,
  nested: nestedCases,
  'type-conditioned merged scopes': mergedCases,
  'merged scopes under two pages': pagedTwiceCases,
} as const;

for (const [group, cases] of Object.entries(groups)) {
  describe(group, () => {
    test.each(
      profiles.flatMap(fragmentArguments =>
        cases.map(entry => [entry.name, fragmentArguments, entry] as const),
      ),
    )('%s (fragment arguments %s)', async (_, fragmentArguments, entry) => {
      const measured = await measure(fragmentArguments, entry);
      expect(measured).toBe(entry.total);
      await expectPinned(fragmentArguments, entry);
    });
  });
}

describe('merged scopes under fragment bindings', () => {
  test.each(boundCases.map(entry => [entry.name, entry] as const))('%s', async (_, entry) => {
    expect(await measure(true, entry)).toBe(entry.total);
    await expectPinned(true, entry);
  });
});

test('charges unknown list layers once and applies a declared outer size', async () => {
  const schema = schemaFor(
    false,
    'type Query { matrix(n: Int): [[Cell]] } type Cell { values: [Int] }',
    {
      'Query.matrix': {
        pagination: { sizeArgument: 'n', defaultSize: Infinity, maxSize: Infinity },
      },
    },
  );
  for (const [query, total] of [
    ['{ matrix { values } }', 5],
    ['{ matrix(n: 2) { values } }', 8],
  ] as const) {
    expect(await accepts(false, schema, query, undefined, total)).toBe(true);
    expect(await accepts(false, schema, query, undefined, total - 1)).toBe(false);
  }
});

test('keeps the largest safe ceiling inclusive and rejects overflowing sums and products', async () => {
  const max = Number.MAX_SAFE_INTEGER;
  const schema = schemaFor(false, 'type Query { x: Int values: [Int] grid: [[Int]] }', {
    'Query.values': { costMultiplier: max },
    'Query.grid': { costMultiplier: max, costWeight: 2 },
  });
  expect(await accepts(false, schema, '{ values }', undefined, max)).toBe(true);
  expect(await accepts(false, schema, '{ values x }', undefined, max)).toBe(false);
  expect(await accepts(false, schema, '{ grid }', undefined, max)).toBe(false);
});

test('costs introspection and ordinary fields together without annotations', async () => {
  const schema = schemaFor(false, 'type Query { tags: [String] }', {});
  const query = '{ tags __schema { types { name } } }';
  expect(await accepts(false, schema, query, undefined, 6)).toBe(true);
  expect(await accepts(false, schema, query, undefined, 5)).toBe(false);
});

const catalog = `
  type Query {
    feed(first: Int, last: Int): Feed
    popular(n: Int = 3): [Item]
    filtered(n: Int): [Item]
    recent(n: Int): Feed
    totals: [[Int]]
  }
  type Feed { edges: [Edge] count: Int }
  type Edge { node: Item }
  type Item { id: ID tags: [String] }
`;
const prices: Policies = {
  'Query.feed': {
    costWeight: 2,
    costMultiplier: ['first', 'last'],
  },
  'Query.popular': { costMultiplier: ['n'] },
  'Query.filtered': { costMultiplier: ['n'] },
  'Query.recent': { pagination: { sizeArgument: 'n', maxSize: 5 } },
  'Query.totals': { costMultiplier: 6 },
  'Item.tags': { costMultiplier: 3 },
};

test.each([
  ['{ totals }', 6],
  ['{ feed(first: 2) { edges { node { id tags } } } }', 2 * (2 + 2 + 1 + 1 + 3)],
  ['{ feed(last: 500) { edges { node { id } } } }', 500 * 6],
  ['{ feed(first: 8, last: 2) { count } }', 8 * 3],
  ['{ feed(first: 0) { count } }', 3],
  ['{ feed { count } }', 3],
  ['{ feed(last: null) { count } }', 3],
  ['{ popular { id } }', 6],
  ['{ popular(n: null) { id } }', 3],
  ['{ filtered { tags } }', 5],
  ['{ totals popular { tags } }', 18],
  ['{ popular(n: 0) { id } }', 1],
  ['{ recent(n: 9) { edges { node { id } } } }', 5 * 5],
  ['query($n: Int = 2) { popular(n:$n) { id } }', 4],
  ['query($n: Int) { popular(n:$n) { id } }', 6],
  ['{ popular(n:2) { id } popular(n:2) { tags } }', 2 * (1 + 1 + 3)],
  ['{ popular(n:2) { ...F } more: popular(n:3) { ...F } } fragment F on Item { tags }', 5 * 4],
] as const)('prices explicit multipliers in %s', async (query, total) => {
  await expectPinned(false, { name: query, sdl: catalog, policies: prices, query, total });
});

test('uses the concrete defaults and size argument choices on abstract branches', async () => {
  await expectPinned(false, {
    name: 'concrete sizes',
    sdl: `
      interface Group { items(first: Int, last: Int): [Int] }
      type A implements Group { items(first: Int = 2, last: Int): [Int] }
      type B implements Group { items(first: Int = 3, last: Int): [Int] }
      type C implements Group { items(first: Int = 3, last: Int): [Int] }
      type Query { group: Group }
    `,
    policies: {
      'Group.items': { costMultiplier: ['first'] },
      'C.items': { costMultiplier: ['last'] },
    },
    query: '{ group { items(last: 7) } }',
    total: 1 + 2 + 3 + 7,
  });
});

test('binds cost arguments through nested fragment scopes', async () => {
  await expectPinned(true, {
    name: 'cost bindings',
    sdl: catalog,
    policies: prices,
    query: `query($size:Int) { ...F(n:$size) }
      fragment F($n:Int) on Query { ...G(n:$n) }
      fragment G($n:Int) on Query { popular(n:$n) { tags } }`,
    variables: { size: 5 },
    total: 20,
  });
});

const lists = `
  type Query {
    tags(limit: Int = 500): [String!]!
    rows(first: Int): [[Row!]]!
    feed(last: Int): Feed
    results: [Result]
  }
  type Feed { records: [Row] }
  type Row { tags: [String] }
  interface Result { values: [Int] }
  type A implements Result { values: [Int] }
  type B implements Result { values: [Int!]! }
`;

test.each([
  ['{ tags }', 2],
  ['{ tags(limit: -1) }', 2],
  ['{ rows(first: 1) { tags } }', 5],
  ['{ rows(first: 500) { tags } }', 5],
  ['{ feed(last: 500) { records { tags } } }', 5],
  ['{ results { values } }', 2 + 2 * 2],
  ['{ tags tags other: tags hidden: tags @skip(if: true) }', 4],
  ['{ rows { ...F } more: rows { ...F } } fragment F on Row { tags }', 10],
] as const)('charges one unit per unknown list wrapper in %s', async (query, total) => {
  await expectPinned(false, { name: query, sdl: lists, policies: {}, query, total });
});

test('adds list units independently of field weights and replaces them with explicit sizes', async () => {
  const policies = {
    'Query.tags': { costWeight: 5 },
    'Query.rows': { costMultiplier: ['first'] },
    'Row.tags': { costMultiplier: 3 },
  };
  for (const [query, total] of [
    ['{ tags }', 5 + 1],
    ['{ rows { tags } }', 1 + 2 + 3],
    ['{ rows(first: 0) { tags } }', 1],
    ['{ rows(first: 2) { tags } }', 2 * (1 + 1 + 3)],
  ] as const) {
    await expectPinned(false, { name: query, sdl: lists, policies, query, total });
  }
});

test.each([false, true])(
  'checks each warm mutation before the first write in a mixed batch (trusted %s)',
  async trusted => {
    const api = apis.get(false)!;
    const schema = schemaFor(
      false,
      'type Query { x:Int } type Mutation { write:Int log:[[Int]] }',
      {},
    );
    const query = `mutation Write($extra:Boolean! = false) {
    write ...Log @include(if:$extra)
  } fragment Log on Mutation { log }`;
    const writes: number[] = [];
    const runner = api.createRunner({
      schema,
      batching: { maxOperations: 4, maxConcurrency: 2 },
      trustedDocuments: trusted ? new Map([['write', query]]) : undefined,
      security: { limits: { maxOperationCost: 3 } },
      plainResolvers: { 'Mutation.write': () => writes.push(1), 'Mutation.log': () => [[]] },
    });
    const input = trusted ? { documentId: 'write' } : { query };
    for (let i = 0; i < 6; i++) expect((await runner.run(input)).phase).toBe('execution');
    writes.length = 0;
    const rejected = { ...input, variables: { extra: true } };
    const outcomes = await runner.run([
      rejected,
      input,
      rejected,
      { ...input, variables: { extra: false } },
    ]);
    expect(outcomes.map(outcome => outcome.phase)).toEqual([
      'input',
      'execution',
      'input',
      'execution',
    ]);
    for (const i of [0, 2]) {
      expect(outcomes[i].result).toEqual({
        errors: [
          {
            message: 'GraphQL operation exceeds maxOperationCost.',
            extensions: { code: limitCode },
          },
        ],
      });
    }
    expect(writes).toHaveLength(2);
  },
);

test('isolates warm introspection costs by selected operation and runner', async () => {
  const api = apis.get(false)!;
  const schema = schemaFor(false, 'type Query {tags:[String]}', {});
  const query = 'query Simple { tags } query Schema { tags __schema { types { name } } }';
  const cache = new Map();
  for (const maxOperationCost of [6, 5, 6]) {
    const runner = api.createRunner({
      schema,
      parseCache: cache,
      security: { limits: { maxOperationCost } },
    });
    for (let i = 0; i < 6; i++) {
      expect((await runner.run({ query, operationName: 'Simple' })).phase).toBe('execution');
      const result = await runner.run({ query, operationName: 'Schema' });
      expect(result.phase).toBe(maxOperationCost === 6 ? 'execution' : 'input');
      if (maxOperationCost === 5)
        expect(result.result.errors?.[0].extensions?.code).toBe(limitCode);
    }
  }
});

test.each([false, true])(
  'rechecks root sizing and child inclusion on a warm recipe (pagination %s)',
  async pagination => {
    const api = apis.get(false)!;
    const schema = schemaFor(
      false,
      `
    type Query { rows(first: Int = 2, last: Int, ids:[ID]): [[Row]] }
    type Row { id:Int tags:[Int] }
  `,
      {
        'Query.rows': {
          costWeight: 2,
          bulkIds: { argument: 'ids', maxIds: 1 },
          ...(pagination
            ? { pagination: { sizeArgument: 'first', maxSize: 4, defaultSize: 1 } }
            : { costMultiplier: ['first', 'last'] }),
        },
      },
    );
    const query =
      'query($first:Int, $last:Int, $show:Boolean! = false, $ids:[ID]){ rows(first:$first,last:$last,ids:$ids){id tags @include(if:$show)} }';
    const calls: unknown[] = [];
    const runner = api.createRunner({
      schema,
      trustedDocuments: new Map([['rows', query]]),
      plainResolvers: {
        'Query.rows': (_, args) => {
          calls.push(args.first);
          return [];
        },
      },
      security: { limits: { maxOperationCost: 16 } },
    });
    const run = async (variables: Record<string, unknown>, code?: string) => {
      const count = calls.length;
      const { phase, result } = await runner.run({ documentId: 'rows', variables });
      expect(phase).toBe(code ? 'input' : 'execution');
      expect(result.errors?.[0]?.extensions?.code).toBe(code);
      expect(calls.length).toBe(count + (code ? 0 : 1));
    };
    await run({ first: 0 });
    await run({});
    await run({ first: 4 });
    await run({ first: 5 }, pagination ? undefined : limitCode);
    expect(calls.at(-1)).toBe(4);
    await run({ first: 0, show: true });
    await run({ first: 2, show: true });
    await run({ first: 3, show: true }, limitCode);
    await run({ first: 1, last: 4, show: true }, pagination ? undefined : limitCode);
    await run({ first: null, show: true });
    expect(calls.at(-1)).toBe(pagination ? 1 : null);
    await run({ first: -1 }, 'INPUT_LIMIT_EXCEEDED');
    await run({ first: 0, ids: ['a', 'b'] }, 'INPUT_LIMIT_EXCEEDED');
    await run({ first: 4 });
  },
);

test.each([false, true])(
  'keeps nested size checks live even below zero pages (fragment bindings %s)',
  async fragmentArguments => {
    const api = apis.get(fragmentArguments)!;
    const schema = schemaFor(
      fragmentArguments,
      `
    type Query { rows(first:Int):[Row] }
    type Row { items(n:Int):[Int] }
  `,
      {
        'Query.rows': { pagination: { sizeArgument: 'first' } },
        'Row.items': { costMultiplier: ['n'] },
      },
    );
    const query = fragmentArguments
      ? 'query($p:Int,$n:Int){rows(first:$p){...F(size:$n)}} fragment F($size:Int) on Row {items(n:$size)}'
      : 'query($p:Int,$n:Int){rows(first:$p){items(n:$n)}}';
    let calls = 0;
    const runner = api.createRunner({
      schema,
      security: { limits: { maxOperationCost: 6 } },
      plainResolvers: {
        'Query.rows': () => {
          calls++;
          return [];
        },
      },
    });
    for (let i = 0; i < 6; i++)
      expect((await runner.run({ query, variables: { p: 2, n: 2 } })).phase).toBe('execution');
    for (const [p, n, code] of [
      [2, 3, limitCode],
      [0, -1, 'INPUT_LIMIT_EXCEEDED'],
      [1, -1, 'INPUT_LIMIT_EXCEEDED'],
    ] as const) {
      expect(await runner.run({ query, variables: { p, n } })).toMatchObject({
        phase: 'input',
        result: { errors: [{ extensions: { code } }] },
      });
    }
    expect(calls).toBe(6);
  },
);
