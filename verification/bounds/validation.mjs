// @ref LLP 0018#validation
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Kind } from '@gqqql/ast';
import { isSyntaxError } from '@gqqql/errors';
import { createGraphQL } from '@gqqql/runtime';
import { matrix } from '../harness/property.mjs';

export function validationProperties({ api, schema, property }) {
  const roots = matrix({
    kind: ['query', 'mutation'],
    spread: ['inline', 'named', 'missing'],
    delta: [-1, 0, 1],
  });
  property({
    name: 'validation fragment root keys',
    states: ['cold', 'warm', 'inline', 'named', 'missing', 'limited', 'resolved'],
    examples: roots.examples.map(row => [row, 3]),
    arbitrary: fc.tuple(roots.arbitrary, fc.integer({ min: 3, max: 10 })),
    axes: ([{ kind, spread, delta }, limit]) => ({
      kind,
      spread,
      delta,
      band: limit <= 4 ? 'small' : 'wide',
    }),
    async predicate([{ kind, spread, delta }, limit], observe) {
      const type = kind === 'query' ? 'Query' : 'Mutation';
      const key = 'max' + type + 'RootKeys';
      const count = limit + delta;
      const aliases = Array.from({ length: count }, (_, i) => (i === 1 ? 'one' : 'k' + i));
      const fields = aliases
        .slice(1)
        .map(alias => alias + ':one')
        .join(' ');
      const body = '{ one ... { ' + fields + ' } }';
      const nested = spread === 'named' ? '...F ...F' : '... on ' + type + ' ' + body;
      const before = spread === 'missing' ? '...Missing ' : '';
      const query =
        kind +
        ' Q($skip: Boolean!) { ' +
        before +
        'k0:one ... @skip(if: $skip) { ' +
        nested +
        ' } }' +
        (spread === 'named' ? ' fragment F on ' + type + ' ' + body : '');
      let calls = 0;
      const runner = api.createRunner({
        schema,
        security: { limits: { [key]: limit } },
        plainResolvers: { [type + '.one']: () => ++calls },
      });
      for (const [i, skip] of [true, false, true].entries()) {
        calls = 0;
        const { phase, result } = await runner.run({ query, variables: { skip } });
        observe(i ? 'warm' : 'cold', { skip, phase, calls });
        observe(spread, result.errors);
        if (count > limit) {
          observe('limited', phase);
          assert.equal(phase, 'validation');
          assert.equal(result.data, undefined);
          assert.equal(calls, 0);
          assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
          assert.ok(result.errors[0].message.includes(key));
        } else if (spread === 'missing') {
          assert.equal(phase, 'validation');
          assert.equal(result.data, undefined);
          assert.equal(calls, 0);
          assert.deepEqual(result.errors, [{ message: 'Unknown fragment Missing.' }]);
        } else {
          observe('resolved', result.data);
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          const active = skip ? ['k0'] : aliases;
          assert.equal(calls, active.length);
          assert.deepEqual(
            { ...result.data },
            Object.fromEntries(active.map((name, i) => [name, i + 1])),
          );
        }
      }
    },
  });

  // @ref LLP 0008#design-notes
  const rules = matrix({
    cache: ['fifo', 'host', 'off'],
    outcome: ['pass', 'reject', 'cutoff', 'throw'],
  });
  property({
    name: 'validation rule proofs',
    states: ['cold', 'warm', 'pass', 'reject', 'cutoff', 'throw', 'visits', 'dispatch'],
    examples: rules.examples.map(row => [row, 1]),
    arbitrary: fc.tuple(rules.arbitrary, fc.nat(100)),
    axes: ([{ cache, outcome }]) => ({ cache, outcome }),
    async predicate([{ cache, outcome }, suffix], observe) {
      const visits = [];
      const stopped = new Error('interrupted walk');
      const alias = 'n' + suffix;
      const query = '{ ' + alias + ':one }';
      const sibling = () => ({
        enter(node) {
          if (node.kind === Kind.Field) visits.push('sibling');
        },
      });
      const rule = context => ({
        enter(node) {
          if (node.kind !== Kind.Field) return;
          visits.push(node.alias);
          if (outcome === 'throw') throw stopped;
          if (outcome !== 'pass') context.report('Denied ' + node.alias);
        },
      });
      let calls = 0;
      const runner = api.createRunner({
        schema,
        parseCache: cache === 'off' ? false : cache === 'host' ? new Map() : undefined,
        security: { limits: { maxValidationErrors: outcome === 'cutoff' ? 1 : 2 } },
        additionalRules: [sibling, rule],
        plainResolvers: { 'Query.one': () => ++calls },
      });
      for (const step of ['cold', 'warm']) {
        visits.length = 0;
        calls = 0;
        observe(step, cache);
        if (outcome === 'throw') {
          await assert.rejects(runner.run({ query }), error => error === stopped);
          observe('throw', stopped.message);
        } else {
          const { phase, result } = await runner.run({ query });
          observe(outcome, phase);
          if (outcome === 'pass') {
            assert.equal(phase, 'execution');
            assert.equal(result.errors, undefined);
            assert.deepEqual({ ...result.data }, { [alias]: 1 });
          } else {
            assert.equal(phase, 'validation');
            assert.equal(result.data, undefined);
            assert.deepEqual(result.errors, [{ message: 'Denied ' + alias }]);
          }
        }
        const complete =
          step === 'warm' && cache !== 'off' && (outcome === 'pass' || outcome === 'reject');
        observe('visits', [...visits]);
        assert.deepEqual(
          visits,
          !complete ? ['sibling', alias] : outcome === 'pass' ? [] : [alias],
        );
        observe('dispatch', calls);
        assert.equal(calls, Number(outcome === 'pass'));
      }
    },
  });

  // @ref LLP 0018#reuse-proof
  const policies = matrix({ change: ['source', 'tokens', 'roots', 'identity'] });
  property({
    name: 'validation host cache',
    states: ['source', 'tokens', 'roots', 'identity', 'cold', 'warm', 'cache writes'],
    examples: policies.examples.map(row => [row, 2]),
    arbitrary: fc.tuple(policies.arbitrary, fc.integer({ min: 2, max: 8 })),
    async predicate([{ change }, n], observe) {
      const aliases = Array.from({ length: n }, (_, i) => 'k' + i);
      const fields = aliases.map(name => name + ':one');
      const query = '{' + fields.join(' ') + '}';
      const maxTokens = n * 3 + 2;
      let entry;
      const writes = [];
      const parseCache = {
        get: () => entry,
        set(_, document) {
          writes.push(document);
          entry = document;
        },
      };
      let calls = 0;
      const make = (tokens, roots) =>
        api.createRunner({
          schema,
          parseCache,
          security: { limits: { maxTokens: tokens, maxQueryRootKeys: roots } },
          plainResolvers: { 'Query.one': () => ++calls },
        });
      const first = make(maxTokens, n);
      const initial = await first.run({ query });
      observe(change, initial.phase);
      assert.equal(initial.phase, 'execution');
      assert.equal(calls, n);
      assert.equal(writes.length, 1);
      const next =
        change === 'source'
          ? first
          : make(maxTokens - Number(change === 'tokens'), n - Number(change === 'roots'));
      const source = change === 'source' ? '{one}' : query;
      const limit = change === 'tokens' || change === 'roots';
      for (const step of ['cold', 'warm']) {
        calls = 0;
        const { phase, result } = await next.run({ query: source });
        observe(step, { phase, calls });
        if (limit) {
          assert.equal(result.data, undefined);
          assert.equal(calls, 0);
          assert.equal(phase, change === 'tokens' ? 'parse' : 'validation');
          assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
          assert.ok(
            result.errors[0].message.includes(
              change === 'tokens' ? 'maxTokens' : 'maxQueryRootKeys',
            ),
          );
        } else {
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          assert.equal(calls, change === 'source' ? 1 : n);
          assert.deepEqual(Object.keys(result.data), change === 'source' ? ['one'] : aliases);
        }
        observe('cache writes', writes.length);
        assert.equal(writes.length, change === 'tokens' ? 1 : 2);
        if (writes.length === 2) assert.notEqual(writes[0], writes[1]);
      }
    },
  });

  // @ref LLP 0017#profile-boundaries
  // @ref LLP 0017#fragment-argument-semantics
  const profiles = matrix({
    fragmentArguments: [false, true],
    incrementalDelivery: [false, true],
    oneOf: [false, true],
  });
  const enabled = createGraphQL({ features: { fragmentArguments: true } });
  property({
    name: 'validation feature profiles',
    states: ['oneOf', 'stream', 'disabled grammar', 'imported root', 'cold', 'warm'],
    examples: profiles.examples.map(row => [row, 7]),
    arbitrary: fc.tuple(profiles.arbitrary, fc.integer({ min: 2, max: 100 })),
    axes: ([{ fragmentArguments, incrementalDelivery, oneOf }]) => ({
      fragmentArguments,
      incrementalDelivery,
      oneOf,
    }),
    async predicate([features, n], observe) {
      const runtime = createGraphQL({ features });
      const sdl = 'type Query { f(n: Int): Int xs: [Int] }';
      const marked = runtime.parseSchema(sdl + ' input Choice @oneOf { x: Int y: Int }');
      observe('oneOf', features.oneOf);
      if (!features.oneOf) assert.throws(() => runtime.schemaFromSDL(marked), /@oneOf.*disabled/);
      const bound = runtime.schemaFromSDL(features.oneOf ? marked : sdl);
      const stream = runtime.validate(bound, runtime.parse('{ xs @stream(initialCount: 0) }'));
      observe('stream', stream);
      if (features.incrementalDelivery) assert.deepEqual(stream, []);
      else assert.deepEqual(stream, [{ message: 'Unknown directive @stream.' }]);
      const query =
        'query Q($n: Int!) { outer:f(n:$n) ...F(n:' +
        n +
        ') } fragment F($n: Int!) on Query { inner:f(n:$n) }';
      const document = enabled.parse(query);
      if (!features.fragmentArguments) {
        assert.throws(() => runtime.parse(query), isSyntaxError);
        observe('disabled grammar', true);
      }
      for (const root of [document, { ...document }]) {
        const errors = runtime.validate(bound, root);
        observe('imported root', errors);
        assert.deepEqual(
          errors,
          features.fragmentArguments ? [] : [{ message: 'Fragment arguments are disabled.' }],
        );
      }
      const values = [];
      const runner = runtime.createRunner({
        schema: bound,
        resolvers: {
          'Query.f': (_, { n }) => {
            values.push(n);
            return n;
          },
        },
      });
      for (const current of [0, 1]) {
        values.length = 0;
        const { phase, result } = await runner.run({ query, variables: { n: current } });
        observe(current ? 'warm' : 'cold', { phase, values: [...values] });
        if (features.fragmentArguments) {
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          assert.deepEqual(values, [current, n]);
          assert.deepEqual({ ...result.data }, { outer: current, inner: n });
        } else {
          assert.equal(phase, 'parse');
          assert.equal(result.data, undefined);
          assert.deepEqual(values, []);
          assert.deepEqual(result.errors?.[0]?.locations, [
            { line: 1, column: query.indexOf('...F(') + 5 },
          ]);
        }
      }
    },
  });

  inputProperties(api, property);
}

// @ref LLP 0009#operation-recipes
function inputProperties(api, property) {
  const schema = api.schemaFromSDL(
    `
    enum Tone { RED BLUE }
    input Choice @oneOf { id: ID n: Int }
    input Packet { choice: Choice! rows: [[Int!]!]! = [[7]] }
    type Query { read(p: Packet! tone: Tone = RED id: ID! quoted: ID!): Int page(n: Int): [Int] }
  `,
    {
      fieldPolicies: {
        'Query.page': { pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 5 } },
      },
    },
  );
  const query =
    'query Q($p: Packet!, $tone: Tone, $id: ID! = -0, $quoted: ID! = "-0") { read(p:$p tone:$tone id:$id quoted:$quoted) }';
  function cases(n) {
    const choice = { id: n };
    const p = { choice };
    const expected = { choice: { id: String(n) }, rows: [[7]] };
    return {
      defaults: [
        { p: { choice: { n } } },
        { p: { choice: { n }, rows: [[7]] }, tone: 'RED', id: '0' },
      ],
      omitted: [{ p }, { p: expected, tone: 'RED', id: '0' }],
      undefinedValues: [
        { p, tone: undefined, id: undefined },
        { p: expected, tone: 'RED', id: '0' },
      ],
      nullTone: [
        { p, tone: null, id: n },
        { p: expected, tone: null, id: String(n) },
      ],
      singleton: [
        { p: { choice, rows: n }, tone: 'BLUE', id: '-0' },
        { p: { ...expected, rows: [[n]] }, tone: 'BLUE', id: '-0' },
      ],
      nested: [
        { p: { choice: { n }, rows: [1, [n, 3]] } },
        { p: { choice: { n }, rows: [[1], [n, 3]] }, tone: 'RED', id: '0' },
      ],
      missing: [{}, null, ['p']],
      nullPacket: [{ p: null }, null, ['p']],
      nullID: [{ p, id: null }, null, ['id']],
      invalidID: [{ p, id: true }, null, ['id']],
      invalidEnum: [{ p, tone: 'red' }, null, ['tone']],
      emptyChoice: [{ p: { choice: {} } }, null, ['p', 'choice']],
      nullChoice: [{ p: { choice: { n: null } } }, null, ['p', 'choice']],
      multipleChoices: [{ p: { choice: { id: n, n } } }, null, ['p', 'choice']],
      invalidChoice: [{ p: { choice: { id: false } } }, null, ['p', 'choice', 'id']],
      nullItem: [{ p: { choice, rows: [n, [1, null]] } }, null, ['p', 'rows', 1, 1]],
      overflow: [{ p: { choice, rows: [[n], [2147483648]] } }, null, ['p', 'rows', 1, 0]],
      underflow: [{ p: { choice, rows: -2147483649 } }, null, ['p', 'rows', 0, 0]],
    };
  }
  const names = Object.keys(cases(0));
  property({
    name: 'validation variable coercion',
    states: ['cold', 'warm', 'coerced', 'input path'],
    examples: names.map((name, i) => [name, i % 2 ? -2147483648 : 2147483647]),
    arbitrary: fc.tuple(fc.constantFrom(...names), fc.integer()),
    async predicate([name, n], observe) {
      const calls = [];
      const runner = api.createRunner({
        schema,
        resolvers: {
          'Query.read': (_, args) => {
            const { p } = args;
            calls.push({ ...args, p: { ...p, choice: { ...p.choice } } });
            return 1;
          },
        },
      });
      const sample = cases(n)[name];
      const other = cases(n === 0 ? 1 : 0).defaults;
      for (const [i, [variables, expected, path]] of [sample, other, sample].entries()) {
        calls.length = 0;
        const { phase, result } = await runner.run({ query, variables });
        observe(i ? 'warm' : 'cold', phase);
        if (path) {
          observe('input path', result.errors?.[0]?.extensions?.inputPath);
          assert.equal(phase, 'input');
          assert.equal(result.data, undefined);
          assert.deepEqual(calls, []);
          assert.equal(result.errors?.length, 1);
          assert.deepEqual(result.errors[0].extensions?.inputPath, path);
        } else {
          observe('coerced', [...calls]);
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          assert.deepEqual(calls, [{ ...expected, quoted: '-0' }]);
          assert.deepEqual({ ...result.data }, { read: 1 });
        }
      }
    },
  });

  // @ref LLP 0018#before-execution
  const pages = [undefined, null, -1, 0, 1, 2, 4, 5, 6];
  const costs = matrix({ size: pages, ceiling: [1, 2, 4, 5] });
  property({
    name: 'validation dynamic policy',
    states: ['cold', 'warm', 'negative', 'over budget', 'page size'],
    examples: costs.examples,
    arbitrary: fc.record({
      size: fc.integer({ min: -5, max: 12 }),
      ceiling: fc.integer({ min: 1, max: 6 }),
    }),
    axes: ({ size, ceiling }) => ({
      band:
        size == null
          ? String(size)
          : size < 0
            ? 'neg'
            : size === 0
              ? 'zero'
              : size <= 2
                ? 'default'
                : size <= 5
                  ? 'mid'
                  : 'cap',
      ceiling,
    }),
    async predicate({ size, ceiling }, observe) {
      const calls = [];
      const runner = api.createRunner({
        schema,
        security: { limits: { maxOperationCost: ceiling } },
        resolvers: {
          'Query.page': (_, { n }) => {
            calls.push(n);
            return [n];
          },
        },
      });
      const query = 'query Page($n: Int) { page(n:$n) }';
      for (const [i, n] of [size, 1, size].entries()) {
        calls.length = 0;
        const variables = n === undefined ? {} : { n };
        const { phase, result } = await runner.run({ query, variables });
        const effective = Math.min(n ?? 2, 5);
        observe(i ? 'warm' : 'cold', { n, phase });
        if (effective < 0 || Math.max(1, effective) > ceiling) {
          const negative = effective < 0;
          observe(negative ? 'negative' : 'over budget', result.errors);
          assert.equal(phase, 'input');
          assert.equal(result.data, undefined);
          assert.deepEqual(calls, []);
          assert.equal(
            result.errors?.[0]?.extensions?.code,
            negative ? 'INPUT_LIMIT_EXCEEDED' : 'OPERATION_LIMIT_EXCEEDED',
          );
          assert.match(result.errors[0].message, negative ? /non-negative/ : /maxOperationCost/);
        } else {
          observe('page size', [...calls]);
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          assert.deepEqual(calls, [effective]);
          assert.deepEqual({ ...result.data }, { page: [effective] });
        }
      }
    },
  });
}
