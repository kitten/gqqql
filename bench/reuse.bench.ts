import { createFetchHandler } from '@gqqql/runtime/fetch';
import { createGraphQL } from '@gqqql/runtime';
import * as shim from '@gqqql/graphql-js';
import { bench, describe, expect } from 'vitest';
import { matrixOptions } from './execution-preflight.js';

const api = createGraphQL({ features: { fragmentArguments: true, incrementalDelivery: true } });
const schema = api.schemaFromSDL(`
  scalar Token
  type Query { rows: [Row!]! echo(n: Int!): Int! }
  type Row { a: Int! b: Int! }
`);
const root = { rows: Array.from({ length: 40 }, (_, a) => ({ a, b: a + 1 })) };
const expected = { data: root };
const source = 'query A { rows { a b } }';
const bundle = source + ' query B { other: rows { a b } }';
const failed = source + ' query B($v:Boolean!) { other: rows @include(if:$v) { a b } }';
const other = { data: { other: root.rows } };
const standard = createGraphQL();
const query = { query: '{ rows { a } rows { b } }' };
const document = api.parse(source);
const plainResolvers = { 'Query.echo': (_: unknown, args: Record<string, unknown>) => args.n };
const scalars = new Map([['Token', { coerceInput: () => 1 }]]);
const aliases = Array.from({ length: 14 }, (_, i) => 'f' + i + ':echo(n:' + i + ')');
const aliasDocument = api.parse('{' + aliases.join(' ') + '}');
const echoed = { data: Object.fromEntries(aliases.map((_, i) => ['f' + i, i])) };
type Workload = [string, () => unknown, unknown, boolean, unknown];
const groups = new Map<string, Workload[]>();
let group = 'fresh documents';
function add(name: string, run: () => unknown, result: unknown = expected, asyncMode = false, second = result) {
  let cases = groups.get(group);
  if (!cases) groups.set(group, (cases = []));
  cases.push([name, run, result, asyncMode, second]);
}

add('fresh parse and execute', () => api.execute({ schema, root, document: api.parse(source) }));
for (const grammar of [standard, api]) {
  const name = grammar === standard ? 'standard' : 'fragment';
  add(name + ' grammar parse plus first and second execution', () => {
    const request = { schema, root, document: grammar.parse(source) };
    return [api.execute(request), api.execute(request)];
  }, [expected, expected]);
}
group = 'repeated documents';
for (const [name, text] of [
  ['standard grammar', source],
  ['fragment grammar', source],
  ['fragment projection', 'query A { rows { ...F } } fragment F on Row { a b }'],
  ['literal inclusion', 'query A { rows { a b @include(if:true) } }'],
  ['sibling bindings', source + ' query B { ...F(n:1) } fragment F($n:Int!) on Query { echo(n:$n) }'],
  ['sibling delivery', source + ' query B { ... @defer { echo(n:1) } }'],
  ['alternating operations', bundle],
  ['ineligible sibling', failed],
] as const) {
  const parsed = (name === 'standard grammar' ? standard : api).parse(text);
  const alternating = name === 'alternating operations' || name === 'ineligible sibling';
  let odd = false;
  const variables = { v: true };
  add(name, () => api.execute({
    schema, root, document: parsed, variables,
    operationName: alternating ? ((odd = !odd) ? 'B' : 'A') : 'A',
  }), alternating ? other : expected, false, expected);
}
const dynamic = api.parse(failed);
add('repeated ineligible operation', () => api.execute({
  schema, root, document: dynamic, variables: { v: true }, operationName: 'B',
}), other);
const blocked = api.parse(failed);
for (let i = 0; i < 4; i++) {
  expect(api.execute({ schema, root, document: blocked, variables: { v: true }, operationName: 'B' })).toEqual(other);
}
add('eligible after failed admission', () => api.execute({ schema, root, document: blocked, operationName: 'A' }));
let named = false;
add('sole selector', () => api.execute({
  schema, root, document, operationName: (named = !named) ? 'A' : undefined,
}));
const structural = { ...document };
add('validated structural root', () => api.execute({ schema, root, document: structural, validate: true }));
const conditional = api.parse('query($v:Boolean!) { echo(n:1) extra:echo(n:2) @include(if:$v) }');
let show = false;
add('mixed inclusion', () => api.execute({
  schema, document: conditional, variables: { v: (show = !show) }, plainResolvers,
}), { data: { echo: 1, extra: 2 } }, false, { data: { echo: 1 } });
group = 'alias coercion';
for (const hooks of [undefined, scalars]) {
  add(hooks ? 'unrelated scalar' : 'no scalar', () => api.execute({
    schema, document: aliasDocument, scalars: hooks, plainResolvers,
  }), echoed);
}
group = 'runner admission';
for (const name of ['FIFO', 'host cache', 'implicit visitor', 'interrupted visitor']) {
  let visits = 0;
  let merges: object[] | undefined = [];
  const runner = api.createRunner({
    schema, root,
    resolvers: { 'Query.rows': (_, __, ___, field) => {
      merges?.push(field.mergedNodes!);
      return root.rows;
    } },
    parseCache: name === 'host cache' ? new Map() : undefined,
    additionalRules: name === 'implicit visitor' ? [() => { visits++; return { enter() {} }; }]
      : name === 'interrupted visitor' ? [() => { visits++; return { enter: () => 1 as const }; }] : undefined,
    security: {
      limits: { maxNestedListExpansion: Infinity, maxResponseNodes: Infinity },
      introspection: { maxNestedListExpansion: Infinity },
    },
  });
  const run = async () => (await runner.run(query)).result;
  for (let i = 0; i < 6; i++) expect(await run()).toEqual(expected);
  if (name === 'implicit visitor') expect(visits).toBe(1);
  if (name === 'interrupted visitor') expect(visits).toBe(6);
  expect(merges[5]).toHaveLength(2);
  expect(merges[5]).not.toBe(merges[0]);
  if (name === 'interrupted visitor') expect(merges[5]).not.toBe(merges[4]);
  else expect(merges[5]).toBe(merges[4]);
  merges = undefined;
  add(name, run, expected, true);
}
group = 'staged delivery';
for (const queryMs of [undefined, 5000]) {
  const runner = api.createRunner({
    schema, plainResolvers, security: {
      deadlines: { queryMs },
      limits: { maxNestedListExpansion: Infinity, maxResponseNodes: Infinity },
      introspection: { maxNestedListExpansion: Infinity },
    },
  });
  const body = JSON.stringify({ query: '{echo(n:1) ... @defer {other:echo(n:2)}}' });
  const handle = createFetchHandler(runner);
  const run = async () => (await handle(new Request('http://localhost/graphql', {
    method: 'POST', headers: { accept: 'text/event-stream', 'content-type': 'application/json' }, body,
  }))).text();
  add(queryMs ? 'timed SSE' : 'untimed SSE', run,
    'data: {"data":{"echo":1},"pending":[{"id":"0","path":[]}],"hasNext":true}\n\n' +
    'data: {"hasNext":false,"incremental":[{"id":"0","data":{"other":2}}],"completed":[{"id":"0"}]}\n\n', true);
}
group = 'shim fallback';
const compat = shim.buildSchema('scalar Token type Query { echo(n:Int!):Int! token(value:Token):Int }');
compat.getQueryType()!.getFields().echo.resolve = (_, args) => args.n;
const parsed = shim.parse('{' + aliases.join(' ') + '}');
for (const fieldResolver of [undefined, () => 42]) {
  add(fieldResolver ? 'unused fallback' : 'schema resolver', () => shim.executeSync({
    schema: compat, document: parsed, fieldResolver,
  }), echoed);
}
group = 'validation modes';
for (const options of [undefined, { hideSuggestions: false }, { allowEmptySelectionSets: true }]) {
  add('validation ' + (options ? Object.keys(options)[0] : 'default'),
    () => shim.validate(compat, parsed, undefined, options), []);
}
group = 'literal validation';
const token = compat.getType('Token') as shim.GraphQLScalarType;
for (const count of [0, 1, 65]) {
  const fields = Array.from({ length: 128 }, (_, i) => 't' + i + ':token' + (i < count ? '(value:' + i + ')' : ''));
  const doc = shim.parse('{' + fields.join(' ') + '}');
  const seen: string[] = [];
  token.parseLiteral = node => { seen.push(shim.print(node)); return 1; };
  for (let i = 0; i < 2; i++) {
    seen.length = 0;
    expect(shim.validate(compat, doc)).toEqual([]);
    expect(seen).toEqual(Array.from({ length: count }, (_, index) => String(index)));
  }
  token.parseLiteral = () => 1;
  add('live literals ' + count, () => shim.validate(compat, doc), []);
}
for (const [label, cases] of groups) {
  for (const [name, run, result, asyncMode, second] of cases) {
    for (let i = 0; i < 6; i++) {
      const value = run();
      expect(value instanceof Promise, name).toBe(asyncMode);
      expect(JSON.stringify(await value), name).toBe(JSON.stringify(i % 2 ? second : result));
    }
  }
  describe(label, () => {
    for (const [name, run, , asyncMode] of cases) {
      bench(name, asyncMode ? async () => { await run(); } : () => { run(); }, matrixOptions);
    }
  });
}
