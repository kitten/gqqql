// @ref LLP 0008#field-merge-scope-visitation
import { deliveryProperties } from './incremental.mjs';
import { viewProperties } from './resolver-views.mjs';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { print } from '@gqqql/printer';
import { parseValue } from '@gqqql/query-parser';
import { createGraphQL } from '@gqqql/runtime';
import { specifiedRules, validate } from '@gqqql/validation';
import { matrix } from '../harness/property.mjs';

export function operationLimitProperties(suite) {
  literalProperties(suite);
  referenceProperties(suite);
  mergeProperties(suite);
  policyProperties(suite);
  shapeProperties(suite);
  deliveryProperties(suite);
  viewProperties(suite);
}

// @ref LLP 0008#custom-scalar-literals
function literalProperties({ api, property }) {
  const schema = api.schemaFromSDL('scalar Token type Query { read(x: Token): Int }');
  const forms = [
    text => JSON.stringify(text),
    text => '"""' + text + '\n  tail"""',
    text => '{ row: [' + JSON.stringify(text) + ', 1, false], more: {} }',
    text => '[{ tag: A, val: ' + JSON.stringify(text) + ' }, [], {}]',
    text => '{ a' + 'x'.repeat(text.length) + ': [1] }',
  ];
  function bounded(text) {
    if (text.length <= 1024) return text;
    return text.slice(0, 1024).replace(/[\uD800-\uDBFF]$/, '') + '... (truncated)';
  }
  property({
    name: 'operation scalar diagnostic',
    states: ['literal', 'default', 'hook', 'message'],
    examples: forms.flatMap((_, i) =>
      [0, 1021, 1022, 1023, 1024].map(n => [i, n, n % 2 === 0, i % 2 === 0, '😀']),
    ),
    arbitrary: fc.tuple(
      fc.nat(forms.length - 1),
      fc.nat(1100),
      fc.boolean(),
      fc.boolean(),
      fc.constantFrom('😀', 'a', '\t', '\\'),
    ),
    axes: ([form, n, asDefault, throws, suffix]) => ({
      form,
      band: n < 1020 ? 'short' : n <= 1024 ? 'edge' : 'long',
      asDefault,
      throws,
      suffix,
    }),
    draws: 24,
    predicate([i, n, asDefault, throws, suffix], observe) {
      const text = 'x'.repeat(n) + suffix;
      const literal = forms[i](text);
      const source = asDefault
        ? 'query ($v:Token = ' + literal + ') { read(x:$v) }'
        : '{ read(x:' + literal + ') }';
      const error = new Error(text);
      let calls = 0;
      const scalars = new Map([
        [
          'Token',
          {
            coerceLiteral() {
              calls++;
              if (throws) throw error;
            },
          },
        ],
      ]);
      const issues = validate(schema, api.parse(source), { scalars });
      observe(asDefault ? 'default' : 'literal', issues.length);
      assert.equal(issues.length, 1);
      observe('hook', calls);
      assert.equal(calls, 1);
      assert.equal(issues[0].cause, throws ? error : undefined);
      const why = throws ? ', but encountered error "' + bounded(text) + '"; found' : ', found';
      const expected =
        'Expected value of type "Token"' + why + ': ' + bounded(print(parseValue(literal))) + '.';
      observe('message', issues[0].message.length);
      assert.equal(issues[0].message, expected);
    },
  });
}

// @ref LLP 0008#empty-reference-inputs-at-document-exit
function referenceProperties({ api, property }) {
  const schema = api.schemaFromSDL('type Query { read(x:Int, y:[Int]): Int }');
  property({
    name: 'operation reference closure',
    states: ['uncapped', 'capped'],
    examples: [
      [[0, 1], 2, 1],
      [[1, 0, 2, 0], 4, 8],
      [[2, 2], 1, 12],
    ],
    arbitrary: fc.tuple(
      fc.array(fc.nat(2), { minLength: 1, maxLength: 7 }),
      fc.integer({ min: 1, max: 5 }),
      fc.nat(16),
    ),
    draws: 24,
    predicate([spread, count, cap], observe) {
      const entries = [['x'], ['y'], ['y', 'x']];
      const operations = [];
      const expected = [];
      for (let i = 0; i < count; ++i) {
        const roots = i % 2 ? [...spread].reverse() : spread;
        operations.push(
          'query Op' + i + '($v:Boolean) { ' + roots.map(id => '...F' + id).join(' ') + ' }',
        );
        for (const id of new Set(roots))
          for (const arg of entries[id]) expected.push('Query.read(' + arg + ':)');
      }
      const fragments = entries.map(
        (args, k) =>
          'fragment F' +
          k +
          ' on Query { f' +
          k +
          ':read(' +
          args.map(key => key + ':$v').join(' ') +
          ') }',
      );
      const doc = api.parse([...operations, ...fragments].join(' '));
      const rules = [specifiedRules.allVariableUsagesAreAllowed];
      for (const maxErrors of [Infinity, cap]) {
        const errors = validate(schema, doc, { rules, maxErrors });
        const actual = errors.map(e => e.coordinate);
        observe(maxErrors === cap ? 'capped' : 'uncapped', actual);
        assert.deepEqual(actual, expected.slice(0, maxErrors));
        for (const error of errors) assert.match(error.message, /Variable \$v is not compatible/);
      }
    },
  });
}

// @ref LLP 0008#fragment-argument-scopes
function mergeProperties({ property }) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const schema = api.schemaFromSDL(`
    input Input { x: Int, list: [Int!] }
    type Query { child: Query, read(arg: Input): Int }
  `);
  const cases = matrix({
    conflict: [false, true],
    reverse: [false, true],
    depth: [0, 2],
    forward: [false, true],
  });
  property({
    name: 'operation merged bindings',
    states: ['standard', 'configured', 'conflict', 'compatible'],
    examples: cases.examples.map(row => [row, 1]),
    arbitrary: fc.tuple(cases.arbitrary, fc.integer({ min: -1000, max: 1000 })),
    axes: ([{ conflict, reverse, depth, forward }]) => ({ conflict, reverse, depth, forward }),
    draws: 24,
    predicate([{ conflict, reverse, depth, forward }, n], observe) {
      const numbers = [n, n + 1];
      const first = '{ x:0 list:[' + numbers.join(' ') + '] }';
      const second = '{ list:[' + (conflict ? numbers.reverse() : numbers).join(' ') + '] x:0 }';
      const spread = forward ? 'Forward' : 'Read';
      const parts = ['...Read(v:' + first + ')', '...Other'];
      if (reverse) parts.reverse();
      const nested = text => 'child { '.repeat(depth) + text + ' }'.repeat(depth);
      const source = [
        '{ ' + parts.map(nested).join(' ') + ' }',
        'fragment Other on Query { ...' + spread + '(v:' + second + ') }',
        ...(forward ? ['fragment Forward($v:Input) on Query { ...Read(v:$v) }'] : []),
        'fragment Read($v:Input) on Query { output: read(arg:$v) }',
      ].join(' ');
      const document = api.parse(source);
      for (const rules of [undefined, [specifiedRules.fieldSelectionMerging]]) {
        const messages = validate(schema, document, { rules }).map(error => error.message);
        observe(rules ? 'configured' : 'standard', messages);
        observe(conflict || forward ? 'conflict' : 'compatible', n);
        assert.deepEqual(
          messages,
          conflict || forward
            ? ['Spreads of fragment Read conflict because they have different arguments.']
            : [],
        );
      }
    },
  });
}

// @ref LLP 0018#before-execution
function policyProperties({ api, property }) {
  const grouped = api.schemaFromSDL(
    `
    type Query { scope: Scope }
    interface Scope { page(first:Int, last:Int): [[Item]] }
    type A implements Scope { page(first:Int = 2, last:Int): [[Item]] }
    type B implements Scope { page(first:Int = 2, last:Int): [[Item]] }
    type C implements Scope { page(first:Int = 3, last:Int): [[Item]] }
    type D implements Scope { page(first:Int, last:Int): [[Item]] }
    type Item { id: ID, more: [Int] }
  `,
    {
      fieldPolicies: {
        'Scope.page': { costMultiplier: ['first', 'last'] },
        'C.page': { costWeight: 2, costMultiplier: ['first'] },
        'D.page': { costMultiplier: 2 },
      },
    },
  );
  const sizes = [undefined, null, 0, 1, 3, 4];
  property({
    name: 'operation abstract cost',
    states: ['below', 'at', 'started', 'preflight'],
    examples: sizes.flatMap(n => [false, true].map(show => [n, show, n ?? 1, 'B'])),
    arbitrary: fc.tuple(
      fc.constantFrom(...sizes),
      fc.boolean(),
      fc.nat(8),
      fc.constantFrom('A', 'B', 'C', 'D'),
    ),
    axes: ([first, show, last, type]) => ({
      first: first === undefined ? 'omitted' : first === null ? 'null' : first === 0 ? '0' : 'pos',
      show,
      last: last === 0 ? '0' : last <= 3 ? 'small' : 'wide',
      type,
    }),
    draws: 20,
    async predicate([first, show, last, type], observe) {
      const query = `query Read($first:Int,$last:Int,$show:Boolean!){
        scope {
          page(first:$first,last:$last) { id }
          ...More
        }
      }
      fragment More on Scope { page(first:$first,last:$last){ id more @include(if:$show) } }`;
      const child = show ? 3 : 1;
      const ab = Math.max(first === undefined ? 2 : (first ?? 0), last);
      const c = first === undefined ? 3 : first;
      const peers = 2 * (Math.max(1, ab) + ab * (1 + child));
      const weighted = c === null ? 2 + 2 + child : 2 * Math.max(1, c) + c * (1 + child);
      const fixed = 2 * (1 + child);
      const total = 1 + peers + weighted + fixed;
      for (const maxOperationCost of [total - 1, total]) {
        const calls = [];
        const runner = api.createRunner({
          schema: grouped,
          security: { limits: { maxOperationCost } },
          plainResolvers: {
            'Query.scope': () => {
              calls.push('scope');
              return { __typename: type };
            },
            [type + '.page']: (_, args) => {
              calls.push([args.first, args.last]);
              return [];
            },
          },
        });
        const variables = { last, show, ...(first !== undefined && { first }) };
        for (let i = 0; i < 2; i++) {
          calls.length = 0;
          const { phase, result } = await runner.run({ query, variables });
          if (maxOperationCost < total) {
            observe('below', phase);
            assert.equal(phase, 'input');
            assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
            observe('preflight', calls.slice());
            assert.deepEqual(calls, []);
          } else {
            observe('at', phase);
            assert.equal(phase, 'execution');
            assert.equal(result.errors, undefined);
            const size = first !== undefined ? first : { A: 2, B: 2, C: 3 }[type];
            observe('started', calls.slice());
            assert.deepEqual(calls, ['scope', [size, last]]);
            assert.deepEqual(result.data.scope.page, []);
          }
        }
      }
    },
  });

  const schema = api.schemaFromSDL(
    `
    type Query { ok: Int }
    type Mutation { save: Int rows: [Item] }
    type Item { load(ids:[ID], n:Int): [Int] }
  `,
    {
      fieldPolicies: {
        'Item.load': {
          bulkIds: { argument: 'ids', maxIds: 3 },
          pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 4 },
        },
      },
    },
  );
  const routes = matrix({ ids: [0, 3, 4], n: [-1, 0, 7], cost: [true, false] });
  property({
    name: 'operation nested admission',
    states: ['rejected', 'prewrite', 'arguments', 'completed'],
    examples: routes.examples,
    arbitrary: fc.record({
      ids: fc.nat(6),
      n: fc.option(fc.integer({ min: -2, max: 6 })),
      cost: fc.boolean(),
    }),
    axes: ({ ids, n, cost }) => ({
      ids: ids === 0 ? '0' : ids <= 3 ? 'ok' : 'over',
      n: n == null ? 'null' : n < 0 ? 'neg' : n <= 4 ? 'ok' : 'cap',
      cost,
    }),
    draws: 16,
    async predicate({ ids, n, cost }, observe) {
      const calls = [];
      const runner = api.createRunner({
        schema,
        security: { limits: { maxOperationCost: cost ? 100 : Infinity } },
        resolvers: {
          'Mutation.save': () => {
            calls.push('write');
            return 1;
          },
          'Mutation.rows': () => {
            calls.push('read');
            return [{}];
          },
          'Item.load': (_, args) => {
            calls.push([args.ids, args.n]);
            return [args.n];
          },
        },
      });
      const query =
        'mutation Run($ids:[ID],$n:Int,$include:Boolean!){save rows { load(ids:$ids,n:$n) @include(if:$include) }}';
      for (const include of [true, false, true]) {
        calls.length = 0;
        const list = Array.from({ length: ids }, (_, i) => i);
        const { phase, result } = await runner.run({ query, variables: { ids: list, n, include } });
        if (include && (ids > 3 || n < 0)) {
          observe('rejected', phase);
          assert.equal(phase, 'input');
          assert.equal(result.errors[0].extensions.code, 'INPUT_LIMIT_EXCEEDED');
          observe('prewrite', calls.slice());
          assert.deepEqual(calls, []);
        } else {
          const size = Math.min(4, n ?? 2);
          observe('arguments', calls.slice());
          assert.deepEqual(calls, [
            'write',
            'read',
            ...(include ? [[list.map(String), size]] : []),
          ]);
          observe('completed', phase);
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          assert.deepEqual({ ...result.data.rows[0] }, include ? { load: [size] } : {});
        }
      }
    },
  });

  // @ref LLP 0017#fragment-argument-semantics
  const scoped = createGraphQL({ features: { fragmentArguments: true } });
  const catalog = scoped.schemaFromSDL('type Query { list(n:Int):[Item] } type Item { id:Int }', {
    fieldPolicies: { 'Query.list': { costMultiplier: ['n'] } },
  });
  const query = `query Read($n:Int!,$show:Boolean!){ ...F(size:$n,show:$show) }
    fragment F($size:Int!,$show:Boolean!) on Query { ...G(page:$size,visible:$show) }
    fragment G($page:Int!,$visible:Boolean!) on Query { list(n:$page) { id @include(if:$visible) } }`;
  property({
    name: 'operation fragment cost',
    states: ['below', 'accepted', 'binding'],
    examples: [
      [1, true],
      [4, false],
      [4, true],
    ],
    arbitrary: fc.tuple(fc.integer({ min: 1, max: 12 }), fc.boolean()),
    draws: 16,
    async predicate([size, show], observe) {
      const calls = [];
      const total = size * (show ? 2 : 1);
      const runner = scoped.createRunner({
        schema: catalog,
        trustedDocuments: new Map([['read', query]]),
        security: { limits: { maxOperationCost: total } },
        plainResolvers: {
          'Query.list': (_, args) => {
            calls.push(args.n);
            return [];
          },
        },
      });
      for (const n of [size, size + 1, 0, size]) {
        calls.length = 0;
        const { phase, result } = await runner.run({ documentId: 'read', variables: { n, show } });
        if (n > size) {
          observe('below', phase);
          assert.equal(phase, 'input');
          assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
          assert.deepEqual(calls, []);
        } else {
          observe('accepted', phase);
          assert.equal(phase, 'execution');
          observe('binding', calls.slice());
          assert.deepEqual(calls, [n]);
        }
      }
    },
  });
}

// @ref LLP 0008#field-merge-scope-visitation
function shapeProperties({ api, property }) {
  const schema = api.schemaFromSDL(`
    type Query { node: Node }
    interface Node { sub: Sub }
    type A implements Node { sub: Sub }
    type B implements Node { sub: Sub }
    type Sub { text: String other: String number: Int required: String! link: Sub }
  `);
  const shapes = matrix({
    left: ['A', 'Node'],
    right: ['B', 'A'],
    field: ['text', 'other', 'number', 'required'],
    nested: [false, true],
  });
  property({
    name: 'operation response shapes',
    states: ['shape', 'alias', 'valid'],
    examples: shapes.examples.map(row => [row, 0]),
    arbitrary: fc.tuple(shapes.arbitrary, fc.nat(3)),
    axes: ([{ left, right, field, nested }, depth]) => ({ left, right, field, nested, depth }),
    draws: 20,
    predicate([{ left, right, field, nested }, depth], observe) {
      const child = name => 'link { '.repeat(depth) + 'same: ' + name + ' }'.repeat(depth);
      const target = name => 'sub { ' + child(name) + ' }';
      const second = nested ? '...F' : '... on ' + right + ' { ' + target(field) + ' }';
      const source =
        '{ node { ... on ' +
        left +
        ' { ' +
        target('text') +
        ' } ' +
        second +
        ' } }' +
        (nested ? ' fragment F on ' + right + ' { ' + target(field) + ' }' : '');
      const errors = api.validate(schema, api.parse(source));
      const shape = field === 'number' || field === 'required';
      const alias = field === 'other' && !(left === 'A' && right === 'B');
      observe(
        shape ? 'shape' : alias ? 'alias' : 'valid',
        errors.map(e => e.message),
      );
      assert.equal(errors.length, shape || alias ? 1 : 0);
      if (shape || alias) assert.match(errors[0].message, /conflict/);
    },
  });
}
