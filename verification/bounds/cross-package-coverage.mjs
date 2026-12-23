// @ref LLP 0004#generated-bounds
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { vi } from 'vitest';
import { createBuilder } from '@gqqql/builder';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse, parseType } from '@gqqql/query-parser';
import { createGraphQL, graphqlTransportWs } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { BatchRequestError } from '@gqqql/runtime/runner';
import { extendSchema, schemaFromSDL, validateSchema } from '@gqqql/schema';
import {
  bindSchemaProfile,
  schemaValidationRequired,
  selectDirectives,
  withIncrementalDirectives,
  withoutIncrementalDirectives,
} from '@gqqql/schema/internal';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import {
  singletonListVariableUsages,
  specifiedRules,
  strictVariableUsages,
  validate,
} from '@gqqql/validation';
import { compileInputCoercion, compileVariableCoercion } from '@gqqql/values';
import { CachedDocument } from '../../packages/runtime/src/document';
import { resolveSecurity } from '../../packages/runtime/src/security';
import { matrix } from '../harness/property.mjs';

function wire(value) {
  return JSON.parse(JSON.stringify(value));
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate, turns = 40) {
  for (let i = 0; i < turns; i++) {
    if (predicate()) return;
    await turn();
  }
}

export function crossPackageCoverageProperties({ property }) {
  const argDefs10 = Array.from({ length: 10 }, (_, i) => `a${i}: Int = ${i}`).join(', ');
  const argDefs36 = Array.from({ length: 36 }, (_, i) => `k${i}: Int`).join(', ');
  const varDefs10 = Array.from({ length: 10 }, (_, i) => `v${i}: Int${i === 0 ? '! = 5' : i === 1 ? ' = null' : i === 2 ? ' = 7' : ''}`).join(', ');
  const inputRuntime = createGraphQL();
  const inputLayoutSchema = inputRuntime.schemaFromSDL(`
    type Query {
      small(s: String, b: Boolean, nums: [Int!], tags: [String], req: Int = 9): String
      smallVars(a: Int! = 5, b: String = "def", c: Boolean = null): String
      med(${argDefs10}): Int
      medVars(${varDefs10}): Int
      wide(${argDefs36}): Int
    }
  `);

  const layoutCases = matrix({
    order: ['prefix', 'sparse', 'indexed'],
    listMode: ['valid', 'null-in-nullable', 'null-in-nonnull', 'bad-literal'],
    varState: ['present', 'omitted', 'null'],
  });
  property({
    name: 'cross package input argument layouts',
    states: ['packed', 'medium', 'wide', 'var-fast', 'scalar-list'],
    examples: layoutCases.examples.map(row => ({ ...row, n: 3 })),
    arbitrary: fc.record({
      order: fc.constantFrom('prefix', 'sparse', 'indexed'),
      listMode: fc.constantFrom('valid', 'null-in-nullable', 'null-in-nonnull', 'bad-literal'),
      varState: fc.constantFrom('present', 'omitted', 'null'),
      n: fc.integer({ min: -20, max: 20 }),
    }),
    draws: 16,
    async predicate({ order, listMode, varState, n }, observe) {
      const seen = {};
      const resolvers = {
        'Query.small': (_, args) => {
          seen.small = { ...args };
          return JSON.stringify(args);
        },
        'Query.smallVars': (_, args) => {
          seen.smallVars = { ...args };
          return `${args.a}:${args.b ?? 'none'}:${args.c === undefined ? 'undef' : args.c}`;
        },
        'Query.med': (_, args) => Object.values(args).reduce((sum, v) => sum + (v ?? 0), 0),
        'Query.medVars': (_, args) => Object.values(args).reduce((sum, v) => sum + (v ?? 0), 0),
        'Query.wide': (_, args) => Object.values(args).reduce((sum, v) => sum + (v ?? 0), 0),
      };

      const medArgs =
        order === 'prefix'
          ? `a0: ${n}, a1: ${n + 1}, a2: ${n + 2}`
          : order === 'sparse'
            ? `a0: ${n}, a3: ${n + 1}, a7: ${n + 2}`
            : `a7: ${n + 2}, a2: ${n + 1}, a0: ${n}`;
      const wideArgs =
        order === 'prefix'
          ? `k0: ${n}, k1: ${n + 1}, k2: ${n + 2}`
          : order === 'sparse'
            ? `k0: ${n}, k17: ${n + 1}, k35: ${n + 2}`
            : `k35: ${n + 2}, k12: ${n + 1}, k0: ${n}`;

      const numsLiteral =
        listMode === 'valid'
          ? `[$x, ${n}]`
          : listMode === 'null-in-nullable'
            ? `[${n}]`
            : listMode === 'null-in-nonnull'
              ? `[${n}, null]`
              : `["bad"]`;
      const tagsLiteral =
        listMode === 'null-in-nullable' ? `["ok", null, $t]` : `["ok", $t]`;

      const varDecls = Array.from({ length: 10 }, (_, i) => `$v${i}: Int`).join(', ');
      const medVarCall = Array.from({ length: 10 }, (_, i) => `v${i}: $v${i}`).join(', ');
      const smallVarCall = `a: $va, b: $vb, c: $vc`;

      const queryText = `
        query Q($x: Int = 1, $t: String, $va: Int, $vb: String, $vc: Boolean, ${varDecls}) {
          s1: small(s: "hi", b: true, nums: ${numsLiteral}, tags: ${tagsLiteral}, req: $x)
          s2: small(s: "hi", b: false, nums: ${numsLiteral}, tags: ${tagsLiteral}, req: $x)
          smallVars(${smallVarCall})
          m1: med(${medArgs})
          m2: med(${medArgs})
          medVars(${medVarCall})
          w1: wide(${wideArgs})
          w2: wide(${wideArgs})
        }
      `;

      const variables = {
        ...(varState === 'present'
          ? { x: n, t: 'tag', va: n, vb: 'sup', vc: false, v0: n, v1: 1, v2: 2, v3: 3 }
          : varState === 'null'
            ? { x: null, t: null, va: null, vb: null, vc: null, v0: null, v1: null, v2: null }
            : { t: undefined }),
      };
      for (let i = 4; i < 10; i++) variables['v' + i] = i;

      let result;
      if (listMode === 'valid' || listMode === 'null-in-nullable') {
        const runner = inputRuntime.createRunner({
          schema: inputLayoutSchema,
          trustedDocuments: new Map([['q', queryText]]),
          plainResolvers: resolvers,
        });
        await runner.ready;
        result = (await runner.run({ documentId: 'q', variables })).result;
      } else {
        const doc = parse(queryText);
        result = await execute({
          schema: inputLayoutSchema,
          document: doc,
          variables,
          plainResolvers: resolvers,
          validate: false,
        });
      }

      const listFails =
        listMode === 'null-in-nonnull' ||
        listMode === 'bad-literal' ||
        (listMode === 'valid' && varState === 'null');
      observe('scalar-list', listFails ? 'rejected' : 'accepted');
      if (listFails) {
        assert.equal(result.data.s1, null);
        assert.ok(result.errors.some(e => e.path?.[0] === 's1'));
      } else {
        assert.equal(typeof result.data.s1, 'string');
        observe('packed', seen.small.s);
        assert.equal(seen.small.s, 'hi');
        assert.equal(seen.small.b, false);
        if (listMode === 'null-in-nullable') {
          assert.deepEqual(seen.small.tags, ['ok', null, varState === 'present' ? 'tag' : null]);
        }
      }

      observe('var-fast', varState);
      if (varState === 'present') {
        assert.equal(result.data.smallVars, `${n}:sup:false`);
        assert.equal(result.data.medVars, n + 1 + 2 + 3 + (4 + 5 + 6 + 7 + 8 + 9));
      } else if (varState === 'omitted') {
        assert.equal(result.data.smallVars, '5:def:null');
        assert.equal(result.data.medVars, 5 + 0 + 7 + (4 + 5 + 6 + 7 + 8 + 9));
      } else {
        assert.equal(result.data.smallVars, null);
        assert.equal(result.data.medVars, null);
        assert.ok(result.errors.some(e => e.path?.[0] === 'smallVars'));
        assert.ok(result.errors.some(e => e.path?.[0] === 'medVars'));
      }

      const expectedWide = n + (n + 1) + (n + 2);
      observe('wide', order);
      assert.equal(result.data.w1, expectedWide);
      assert.equal(result.data.w2, expectedWide);
      const baseSum = 45;
      const expectedMed =
        order === 'prefix'
          ? baseSum - (0 + 1 + 2) + expectedWide
          : order === 'sparse'
            ? baseSum - (0 + 3 + 7) + expectedWide
            : baseSum - (0 + 2 + 7) + expectedWide;
      observe('medium', order);
      assert.equal(result.data.m1, expectedMed);
      assert.equal(result.data.m2, expectedMed);

      if (order === 'prefix' && listMode === 'valid' && varState === 'present') {
        const deepType = '['.repeat(34) + 'Int' + ']'.repeat(34);
        const listPlan = compileInputCoercion(inputLayoutSchema, parseType(deepType));
        let nested = n;
        for (let i = 0; i < 34; i++) nested = [nested];
        const coerced = listPlan.coerceInput(nested);
        assert.equal(coerced.ok, true);
      }
    },
  });

  const deepDefs = Array.from({ length: 35 }, (_, i) =>
    i === 34 ? `input D34 { leaf: Int = 7 }` : `input D${i} { next: D${i + 1} = {} }`,
  ).join('\n');
  const fragRuntime = createGraphQL({ features: { fragmentArguments: true } });
  const fragScopeSchema = fragRuntime.schemaFromSDL(`
    scalar Token
    input OneOfChoice @oneOf { a: Int, b: Int }
    ${deepDefs}
    type Query {
      echo(op: Int, local: Int, unprovided: Int): Int
      read(t: Token, req: Token!, choice: OneOfChoice, deep: D0 = {}): String
    }
  `);
  const cycleSchema = schemaFromSDL(
    parseSchema(`
      input CycA { b: CycB = {} }
      input CycB { a: CycA = {} }
      type Query { loop(x: CycA = {}): Int }
    `),
  );

  property({
    name: 'cross package input fragment scopes defaults and oneof',
    states: ['fragment-scope', 'scalar-null', 'oneof', 'deep-default', 'cycle-default'],
    ...matrix({
      supplyLocal: [false, true],
      choiceMode: ['undef-and-b', 'both-undef', 'null', 'both-set', 'unknown'],
      returnNullScalar: [false, true],
    }),
    draws: 0,
    async predicate({ supplyLocal, choiceMode, returnNullScalar }, observe) {
      const seenScopes = [];
      const scalars = new Map([
        [
          'Token',
          {
            coerceInput(raw) {
              if (returnNullScalar && raw === 'MAKE_NULL') return null;
              return typeof raw === 'string' ? raw : undefined;
            },
            coerceLiteral(node, vars) {
              seenScopes.push(vars ? { ...vars } : undefined);
              if (node.items) return 'list:' + (vars?.op ?? 'none');
              return typeof node.value === 'string' ? node.value : undefined;
            },
          },
        ],
      ]);

      const choiceMap = {
        'undef-and-b': { a: undefined, b: 1 },
        'both-undef': { a: undefined, b: undefined },
        null: { a: null },
        'both-set': { a: 1, b: 2 },
        unknown: { bogus: 1 },
      };

      const doc = fragRuntime.parse(`
        fragment F($local: Int, $unprovided: Int) on Query {
          first: read(t: [$op], req: $req, choice: $choice)
          second: read(t: [$local], req: $req)
        }
        query Q($op: Int, $local: Int, $unprovided: Int, $req: Token!, $choice: OneOfChoice) {
          echo(op: $op, local: $local, unprovided: $unprovided)
          ...F${supplyLocal ? '(local: 99)' : ''}
        }
      `);

      const result = await fragRuntime.execute({
        schema: fragScopeSchema,
        document: doc,
        scalars,
        validate: false,
        variables: {
          op: 10,
          local: 42,
          unprovided: 77,
          req: returnNullScalar ? 'MAKE_NULL' : 'valid',
          choice: choiceMap[choiceMode],
        },
        plainResolvers: {
          'Query.echo': () => 1,
          'Query.read': (_, args) => {
            let cursor = args.deep;
            let depth = 0;
            while (cursor && 'next' in cursor) {
              cursor = cursor.next;
              depth++;
            }
            return `${args.t}|${args.req}|${args.choice?.b ?? 'none'}|d${depth}:${cursor?.leaf}`;
          },
        },
      });

      if (returnNullScalar || choiceMode !== 'undef-and-b') {
        observe(returnNullScalar ? 'scalar-null' : 'oneof', 'rejected');
        assert.ok(result.errors?.length >= 1);
      } else {
        observe('fragment-scope', seenScopes.length);
        assert.equal(result.errors, undefined);
        assert.equal(seenScopes.length, 2);
        for (const scope of seenScopes) {
          assert.equal(scope.op, 10);
          assert.equal('unprovided' in scope, false);
          if (supplyLocal) assert.equal(scope.local, 99);
          else assert.equal('local' in scope, false);
        }
        observe('deep-default', result.data.first);
        assert.equal(result.data.first, 'list:10|valid|1|d34:7');
        assert.equal(result.data.second, 'list:10|valid|none|d34:7');
      }

      const tokenPlan = compileInputCoercion(fragScopeSchema, parseType('Token!'), { scalars });
      if (returnNullScalar) {
        const res = tokenPlan.coerceInput('MAKE_NULL');
        assert.equal(res.ok, false);
        assert.match(res.error.message, /non-null/i);
      }

      const loopVar = parse('query($x: CycA = {}) { loop(x: $x) }').definitions[0].variables;
      const cycRes = compileVariableCoercion(cycleSchema, loopVar).coerce({});
      observe('cycle-default', cycRes.ok);
      assert.equal(cycRes.ok, false);
      assert.match(cycRes.error.message, /cycle/i);
    },
  });

  const predicateModes = ['sync-true', 'sync-false', 'async-true', 'async-false', 'sync-throw', 'async-reject'];
  const iterModes = ['array', 'iterable', 'async-iterable', 'non-iterable'];
  property({
    name: 'cross package shim predicates and output adaptation',
    states: ['predicate', 'concrete-check', 'list-adapt', 'default-method'],
    examples: [
      { modeA: 'async-reject', modeB: 'sync-throw', iter: 'array', useMethod: false },
      { modeA: 'async-false', modeB: 'sync-true', iter: 'iterable', useMethod: true },
      { modeA: 'sync-false', modeB: 'async-true', iter: 'async-iterable', useMethod: false },
      { modeA: 'sync-false', modeB: 'sync-false', iter: 'non-iterable', useMethod: true },
      { modeA: 'sync-true', modeB: 'async-reject', iter: 'array', useMethod: true },
    ],
    arbitrary: fc.record({
      modeA: fc.constantFrom(...predicateModes),
      modeB: fc.constantFrom(...predicateModes),
      iter: fc.constantFrom(...iterModes),
      useMethod: fc.boolean(),
    }),
    draws: 20,
    async predicate({ modeA, modeB, iter, useMethod }, observe) {
      const schema = shim.buildSchema(`
        enum Tone { HI LO }
        type A { a: Int }
        type B { b: Int }
        union Item = A | B
        type Box { id: Int }
        type Query {
          item: Item
          tones: [Tone]
          boxes: [Box]
        }
      `);
      const makeCheck = (mode, tag) => () => {
        switch (mode) {
          case 'sync-true':
            return true;
          case 'sync-false':
            return false;
          case 'async-true':
            return Promise.resolve(true);
          case 'async-false':
            return Promise.resolve(false);
          case 'sync-throw':
            throw new Error('throw-' + tag);
          case 'async-reject':
            return Promise.reject(new Error('reject-' + tag));
        }
      };

      const typeA = schema.getType('A');
      const typeB = schema.getType('B');
      const typeBox = schema.getType('Box');
      const typeTone = schema.getType('Tone');
      typeA.isTypeOf = makeCheck(modeA, 'A');
      typeB.isTypeOf = makeCheck(modeB, 'B');
      typeBox.isTypeOf = val => (val.async ? Promise.resolve(val.ok) : val.ok);
      typeTone.getValue('HI').value = 1;
      typeTone.getValue('LO').value = 2;

      const makeList = items => {
        if (iter === 'array') return items;
        if (iter === 'iterable') {
          return {
            *[Symbol.iterator]() {
              for (const x of items) yield x;
            },
          };
        }
        if (iter === 'async-iterable') {
          return {
            async *[Symbol.asyncIterator]() {
              for (const x of items) yield x;
            },
          };
        }
        return { notIterable: true };
      };

      const toneItems = [1, Promise.resolve(2), 'invalid-tone', null];
      const boxItems = [{ id: 1, ok: true, async: false }, { id: 2, ok: true, async: true }, { id: 3, ok: false, async: false }];
      const rootValue = useMethod
        ? {
            item: () => ({ a: 10, b: 20 }),
            tones: () => makeList(toneItems),
            boxes: () => makeList(boxItems),
          }
        : {
            item: { a: 10, b: 20 },
            tones: makeList(toneItems),
            boxes: makeList(boxItems),
          };

      const unhandled = [];
      const onUnhandled = reason => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);
      try {
        const result = await shim.execute({
          schema,
          document: shim.parse('{ item { __typename ... on A { a } ... on B { b } } tones boxes { id } }'),
          rootValue,
        });
        await turn();
        assert.deepEqual(unhandled, []);

        observe('predicate', `${modeA}+${modeB}`);
        if (modeA === 'sync-throw') {
          assert.equal(result.data.item, null);
          assert.ok(result.errors.some(e => e.path?.[0] === 'item' && e.message === 'throw-A'));
        } else if (modeB === 'sync-throw') {
          assert.equal(result.data.item, null);
          assert.ok(result.errors.some(e => e.path?.[0] === 'item' && e.message === 'throw-B'));
        } else if (modeA === 'async-reject' || modeB === 'async-reject') {
          assert.equal(result.data.item, null);
          assert.ok(result.errors.some(e => e.path?.[0] === 'item'));
        } else if (modeA === 'sync-true' || modeA === 'async-true') {
          assert.deepEqual(wire(result.data.item), { __typename: 'A', a: 10 });
        } else if (modeB === 'sync-true' || modeB === 'async-true') {
          assert.deepEqual(wire(result.data.item), { __typename: 'B', b: 20 });
        } else {
          assert.equal(result.data.item, null);
          assert.ok(result.errors.some(e => e.path?.[0] === 'item'));
        }

        observe('list-adapt', iter);
        observe('default-method', useMethod);
        observe('concrete-check', result.data.boxes !== null);
        if (iter === 'non-iterable' || iter === 'async-iterable') {
          assert.equal(result.data.tones, null);
          assert.equal(result.data.boxes, null);
        } else {
          assert.deepEqual(wire(result.data.tones), ['HI', 'LO', null, null]);
          assert.deepEqual(wire(result.data.boxes), [{ id: 1 }, { id: 2 }, null]);
          assert.ok(result.errors.some(e => e.path?.join('.') === 'tones.2'));
          assert.ok(result.errors.some(e => e.path?.join('.') === 'boxes.2'));
        }
        if (iter === 'async-iterable') {
          const incSchema = shim.buildSchema(`
            directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD
            enum Tone { HI LO }
            type Box { id: Int }
            type Query { tones: [Tone] boxes: [Box] }
          `);
          incSchema.getType('Tone').getValue('HI').value = 1;
          incSchema.getType('Tone').getValue('LO').value = 2;
          incSchema.getType('Box').isTypeOf = val => val.ok;
          const streamRes = await shim.experimentalExecuteIncrementally({
            schema: incSchema,
            document: shim.parse('{ tones @stream(initialCount: 1) boxes @stream(initialCount: 0) { id } }'),
            rootValue: {
              tones: makeList(toneItems),
              boxes: makeList(boxItems),
            },
          });
          assert.ok('initialResult' in streamRes);
          assert.deepEqual(wire(streamRes.initialResult.data.tones), ['HI']);
          if (useMethod) {
            await streamRes.subsequentResults.return();
          } else {
            const chunks = [];
            for await (const chunk of streamRes.subsequentResults) chunks.push(chunk);
            assert.ok(chunks.length >= 1);
            assert.equal(chunks.at(-1).hasNext, false);
          }
        }
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    },
  });

  property({
    name: 'cross package shim routing incremental and hooks',
    states: ['routing', 'direct-batch', 'incremental', 'hooks', 'limits'],
    ...matrix({
      earlyReturn: [false, true],
      withErrors: [false, true],
      trackAsync: [false, true],
    }),
    draws: 0,
    async predicate({ earlyReturn, withErrors, trackAsync }, observe) {
      const schema = shim.buildSchema(`
        directive @defer(if: Boolean = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT
        directive @stream(if: Boolean = true, label: String, initialCount: Int = 0) on FIELD
        input Filter { tag: String }
        enum Kind { ONE TWO }
        interface Outer { inner: Inner }
        interface Inner { label: String }
        type OuterA implements Outer { inner: Inner }
        type InnerA implements Inner { label: String }
        type Row {
          zero: Int
          scalarArg(n: Int): Int
          complexArg(f: Filter, k: Kind): String
          nested: Row
        }
        type Query {
          rows: [Row]
          left: Row
          right: Row
          outer: Outer
          streamed: [Int]
          slow: Int
        }
        type Subscription {
          ticks: Int
        }
      `);

      const rowFields = schema.getType('Row').getFields();
      const recordedPaths = [];
      let signalSeen = false;
      rowFields.zero.resolve = (src, _args, _ctx, info) => {
        recordedPaths.push(shim.responsePathAsArray(info.path));
        if (info.getAbortSignal()) signalSeen = true;
        if (src.materialize) {
          assert.ok(Object.keys(info).includes('fieldName'));
          assert.ok(info.fieldNodes.length >= 1);
          assert.ok(info.fragments.Shared);
          assert.equal(info.operation.kind, 'OperationDefinition');
          assert.ok(info.variableValues.coerced);
          info.extraProp = 1;
        }
        return src.v;
      };
      rowFields.scalarArg.resolve = (_, args) => args.n ?? 0;
      rowFields.complexArg.resolve = (_, args) => `${args.f?.tag ?? ''}:${args.k ?? ''}`;
      schema.getType('InnerA').getFields().label.resolve = src => `inner:${src.label}`;

      const controller = new AbortController();
      let hookFired = null;
      let asyncResolved = false;

      schema.getQueryType().getFields().slow.resolve = async (_src, _args, _ctx, info) => {
        const helpers = info.getAsyncHelpers();
        if (trackAsync) {
          const bg = turn().then(() => {
            asyncResolved = true;
          });
          helpers.track([bg, 123]);
          const vals = await helpers.promiseAll([Promise.resolve(2), 3]);
          return vals[0] + vals[1];
        }
        return 5;
      };

      const doc = shim.parse(`
        fragment Shared on Row { zero scalarArg(n: $n) complexArg(f: { tag: "x" }, k: ONE) }
        query Q($n: Int = 4) {
          rows { ...Shared }
          left { ...Shared }
          right { ...Shared }
          outer { inner { label } }
          slow
        }
      `);

      const res = await shim.execute({
        schema,
        document: doc,
        abortSignal: controller.signal,
        variableValues: { n: 4 },
        hooks: {
          asyncWorkFinished(info) {
            hookFired = info.validatedExecutionArgs;
          },
        },
        rootValue: {
          rows: [
            { v: 1, materialize: true },
            { v: 2, materialize: false },
          ],
          left: { v: 3 },
          right: { v: 4 },
          outer: { __typename: 'OuterA', inner: { __typename: 'InnerA', label: 'ok' } },
        },
      });
      await waitFor(() => hookFired !== null);
      observe('routing', res.data.outer.inner.label);
      observe('direct-batch', recordedPaths.length);
      observe('hooks', hookFired !== null);
      assert.equal(res.errors, undefined);
      assert.equal(res.data.outer.inner.label, 'inner:ok');
      assert.equal(signalSeen, true);
      assert.equal(recordedPaths.length, 4);
      assert.ok(hookFired !== null);
      if (trackAsync) assert.equal(asyncResolved, true);

      observe('limits', true);
      for (const bad of [
        { maxResponseNodes: 0 },
        { maxResponseNodes: -1 },
        { maxResponseNodes: 1.5 },
        { maxNestedListExpansion: 0 },
        { maxNestedListExpansion: NaN },
      ]) {
        assert.throws(
          () =>
            shim.executeSync({
              schema,
              document: shim.parse('{ left { zero } }'),
              rootValue: { left: { v: 1 } },
              options: bad,
            }),
          RangeError,
        );
      }
      const bounded = shim.executeSync({
        schema,
        document: shim.parse('{ left { zero } right { zero } }'),
        rootValue: { left: { v: 1 }, right: { v: 2 } },
        options: { maxResponseNodes: 1, maxNestedListExpansion: 1 },
      });
      assert.ok(bounded.errors?.length >= 1);

      const syncFallback = shim.experimentalExecuteIncrementally({
        schema,
        document: shim.parse('{ left { zero } }'),
        rootValue: { left: { v: 9 } },
      });
      assert.deepEqual(wire(syncFallback), { data: { left: { zero: 9 } } });

      const errFallback = await shim.experimentalExecuteIncrementally({
        schema,
        document: shim.parse('query($n: Int!) { left { scalarArg(n: $n) } }'),
        variableValues: {},
      });
      assert.ok(errFallback.errors?.length >= 1);

      let incClosed = 0;
      const incRes = await shim.experimentalExecuteIncrementally({
        schema,
        document: shim.parse(`
          {
            left { zero }
            ... @defer(label: "d1") {
              right { zero }
            }
            streamed @stream(initialCount: 1, label: "s1")
          }
        `),
        rootValue: {
          left: withErrors
            ? () => {
                throw new Error('top-err');
              }
            : { v: 1 },
          right: withErrors
            ? async () => {
                throw new Error('defer-err');
              }
            : async () => ({ v: 2 }),
          streamed: {
            async *[Symbol.asyncIterator]() {
              try {
                yield 10;
                await turn();
                if (withErrors) throw new Error('stream-err');
                yield 20;
                await turn();
                yield 30;
              } finally {
                incClosed++;
              }
            },
          },
        },
      });
      observe('incremental', 'initialResult' in incRes);
      assert.ok('initialResult' in incRes);
      if (earlyReturn) {
        await incRes.subsequentResults.return();
      } else {
        const payloads = [];
        for await (const chunk of incRes.subsequentResults) payloads.push(chunk);
        assert.ok(payloads.length >= 1);
        assert.equal(payloads.at(-1).hasNext, false);
        if (withErrors) {
          assert.ok(incRes.initialResult.errors?.length >= 1);
          assert.ok(
            payloads.some(
              p =>
                p.completed?.some(c => c.errors?.length) ||
                p.incremental?.some(i => i.errors?.length),
            ),
          );
        }
      }
      assert.equal(incClosed, 1);

      let subClosed = 0;
      let subThrown = null;
      const subFields = schema.getSubscriptionType().getFields();
      subFields.ticks.subscribe = () => ({
        [Symbol.asyncIterator]() {
          let i = 0;
          return {
            async next() {
              await turn();
              return i < 3 ? { done: false, value: { ticks: ++i } } : { done: true, value: undefined };
            },
            async return() {
              subClosed++;
              return { done: true, value: undefined };
            },
            async throw(err) {
              subThrown = err;
              return { done: true, value: undefined };
            },
          };
        },
      });
      const subStream1 = await shim.subscribe({ schema, document: shim.parse('subscription { ticks }') });
      assert.deepEqual(await subStream1.return(), { done: true, value: undefined });
      assert.equal(subClosed, 1);

      const subStream2 = await shim.subscribe({ schema, document: shim.parse('subscription { ticks }') });
      const firstTick = await subStream2.next();
      assert.deepEqual(wire(firstTick.value), { data: { ticks: 1 } });
      await assert.rejects(() => subStream2.throw(new Error('boom-sub')), /boom-sub/);
      assert.equal(subThrown?.message, 'boom-sub');
    },
  });

  const wideLeafNames = Array.from({ length: 36 }, (_, i) => `f${String(i).padStart(2, '0')}`);
  const wideInputFields = wideLeafNames.map(n => `${n}: Int`).join(' ');
  const wideObjectFields = wideLeafNames.map(n => `${n}: Int`).join(' ');
  const mergeSchema = schemaFromSDL(
    parseSchema(`
      input BigInput { ${wideInputFields} }
      interface Sub { x: Int }
      type SubA implements Sub { x: Int a: Int }
      type SubB implements Sub { x: Int a: String }
      interface Node {
        sub: Sub
        subs: [Sub]
        ${wideObjectFields}
      }
      type A implements Node {
        sub: SubA
        subs: [SubA]
        onlyA: Int
        diff: Int
        ${wideObjectFields}
      }
      type B implements Node {
        sub: SubB
        subs: [[SubB!]]
        onlyB: Int
        diff: String
        ${wideObjectFields}
      }
      type C implements Node {
        sub: SubA
        subs: [SubA]
        onlyC: Int
        diff: Int
        ${wideObjectFields}
      }
      type Query {
        node: Node
        p1: A
        p2: A
        arg(in: BigInput, list: [Int]): Int
      }
    `),
  );

  property({
    name: 'cross package merge multiway and fragment reuse',
    states: ['multiway', 'leaf-reuse', 'forwarding', 'shape-only', 'wide-input'],
    ...matrix({
      conflict: [false, true],
      disjointShapeConflict: [false, true],
      chainDisagrees: [false, true],
    }),
    draws: 0,
    predicate({ conflict, disjointShapeConflict, chainDisagrees }, observe) {
      const multiDoc = parse(`
        {
          node {
            sub { x }
            ... on A { sub { ${conflict ? 'a' : 'x'} } }
            ... on B { sub { ${conflict ? 'a' : 'x'} } }
            ... on C { sub { x } }
            subs { x }
            ... on A { subs { x } }
            ... on B { subs { x } }
          }
        }
      `);
      const multiErrors = validate(mergeSchema, multiDoc, {
        rules: [specifiedRules.fieldSelectionMerging],
      });
      observe('multiway', multiErrors.length);
      assert.ok(multiErrors.length >= 1);

      const frag1Fields = wideLeafNames.slice(0, 24).join(' ');
      const frag2Fields = wideLeafNames.slice(12, 36).join(' ');
      const reuseDoc = parse(`
        fragment LeafOne on A { ${frag1Fields} }
        fragment LeafTwo on A { ${frag2Fields} }
        {
          p1 { f00 ${conflict ? 'f12: onlyA' : 'f12'} ...LeafOne ...LeafTwo }
          p2 { f01 ${conflict ? 'f13: onlyA' : 'f13'} ...LeafOne ...LeafTwo }
        }
      `);
      const reuseErrors = validate(mergeSchema, reuseDoc, {
        rules: [specifiedRules.fieldSelectionMerging],
      });
      observe('leaf-reuse', reuseErrors.length);
      assert.equal(reuseErrors.length > 0, conflict);

      const fwdRuntime = createGraphQL({ features: { fragmentArguments: true } });
      const fwdSchema = fwdRuntime.schemaFromSDL('type Query { v(x: Int): Int }');
      const fwdDoc = fwdRuntime.parse(`
        fragment Tail($y: Int) on Query { v(x: $y) }
        fragment Mid($x: Int) on Query {
          ...Tail(y: $x)
          ...Tail(y: ${chainDisagrees ? '99' : '$x'})
        }
        fragment Top($z: Int) on Query { ...Mid(x: $z) ...Mid(x: $z) }
        query Q($q: Int) { ...Top(z: $q) }
      `);
      const fwdErrors = fwdRuntime.validate(fwdSchema, fwdDoc);
      observe('forwarding', fwdErrors.length);
      assert.equal(fwdErrors.length > 0, chainDisagrees);

      const shapeDoc = parse(`
        fragment SA on A { k: ${disjointShapeConflict ? 'diff' : 'onlyA'} sub { x } }
        fragment SB on B { k: ${disjointShapeConflict ? 'diff' : 'onlyB'} sub { x } }
        {
          node {
            ... on A { ...SA }
            ... on B { ...SB }
          }
        }
      `);
      const shapeErrors = validate(mergeSchema, shapeDoc, {
        rules: [specifiedRules.fieldSelectionMerging],
      });
      observe('shape-only', shapeErrors.length);
      assert.equal(shapeErrors.length > 0, disjointShapeConflict);

      const fwdEntries = wideLeafNames.map((name, i) => `${name}: ${i}`);
      const revEntries = fwdEntries.slice().reverse();
      if (conflict) revEntries[0] = `${wideLeafNames[35]}: 999`;
      const wideList = Array.from({ length: 36 }, (_, i) => i).join(' ');
      const wideDoc = parse(`
        {
          arg(in: { ${fwdEntries.join(' ')} }, list: [${wideList}])
          arg(in: { ${revEntries.join(' ')} }, list: [${wideList}])
        }
      `);
      const wideErrors = validate(mergeSchema, wideDoc, {
        rules: [specifiedRules.fieldSelectionMerging],
      });
      observe('wide-input', wideErrors.length);
      assert.equal(wideErrors.length > 0, conflict);
    },
  });

  property({
    name: 'cross package runtime websocket delivery and cancellation',
    states: ['subscription', 'incremental', 'backpressure', 'unmasked', 'deadline', 'unknown-complete'],
    ...matrix({
      cancelMode: ['natural', 'complete', 'disconnect'],
      maskErrors: [true, false],
    }),
    draws: 0,
    async predicate({ cancelMode, maskErrors }, observe) {
      const runtime = createGraphQL({ features: { incrementalDelivery: true } });
      const wsSchema = runtime.schemaFromSDL(`
        type Query {
          fast: Int
          slow: Int
          fail: Int
          items: [Int]
        }
        type Subscription {
          events: Int
        }
      `);

      let subClosed = 0;
      let streamClosed = 0;
      let ackGate = deferred();
      const sent = [];
      const closes = [];

      const attach = runtime.createWebSocketRunner({
        schema: wsSchema,
        connectionInitWaitTimeout: 0,
        security: { maskErrors },
        plainResolvers: {
          'Query.fast': () => 1,
          'Query.slow': async () => {
            await turn();
            return 2;
          },
          'Query.fail': async () => {
            await turn();
            throw new Error('secret-ws-detail');
          },
          'Query.items': () => ({
            async *[Symbol.asyncIterator]() {
              try {
                yield 10;
                await turn();
                yield 20;
                await turn();
                yield 30;
              } finally {
                streamClosed++;
              }
            },
          }),
        },
        subscribeResolvers: {
          'Subscription.events': () => ({
            async *[Symbol.asyncIterator]() {
              try {
                yield { events: 1 };
                await turn();
                yield { events: 2 };
                await turn();
                yield { events: 3 };
              } finally {
                subClosed++;
              }
            },
          }),
        },
      });

      const socket = attach({
        protocol: graphqlTransportWs,
        send(text) {
          const msg = JSON.parse(text);
          sent.push(msg);
          if (msg.type === 'connection_ack') return ackGate.promise;
        },
        close(code, reason) {
          closes.push([code, reason]);
        },
      });

      const sendMsg = (type, fields = {}) => socket.receive(JSON.stringify({ type, ...fields }));
      try {
        const initPromise = sendMsg('connection_init');
        await waitFor(() => sent.some(m => m.type === 'connection_ack'));
        await sendMsg('subscribe', { id: 'q1', payload: { query: '{ slow fail }' } });
        ackGate.resolve();
        await initPromise;
        await waitFor(() => sent.some(m => m.type === 'complete' && m.id === 'q1'));
        observe('backpressure', true);

        const q1Next = sent.find(m => m.type === 'next' && m.id === 'q1');
        assert.equal(q1Next.payload.data.slow, 2);
        observe('unmasked', !maskErrors);
        assert.equal(
          q1Next.payload.errors[0].message,
          maskErrors ? 'Internal server error.' : 'secret-ws-detail',
        );

        await sendMsg('complete', { id: 'does-not-exist' });
        observe('unknown-complete', closes.length);
        assert.equal(closes.length, 0);

        await sendMsg('subscribe', { id: 'sub1', payload: { query: 'subscription { events }' } });
        await sendMsg('subscribe', {
          id: 'inc1',
          payload: { query: '{ fast ... @defer { slow } items @stream(initialCount: 1) }' },
        });
        await waitFor(
          () =>
            sent.some(m => m.type === 'next' && m.id === 'sub1') &&
            sent.some(m => m.type === 'next' && m.id === 'inc1'),
        );

        if (cancelMode === 'complete') {
          await sendMsg('complete', { id: 'sub1' });
          await sendMsg('complete', { id: 'inc1' });
          await waitFor(() => subClosed === 1 && streamClosed === 1);
        } else if (cancelMode === 'disconnect') {
          socket.closed();
          await waitFor(() => subClosed === 1 && streamClosed === 1);
        } else {
          await waitFor(
            () =>
              sent.some(m => m.type === 'complete' && m.id === 'sub1') &&
              sent.some(m => m.type === 'complete' && m.id === 'inc1'),
          );
        }
        observe('subscription', subClosed);
        observe('incremental', streamClosed);
        assert.equal(subClosed, 1);
        assert.equal(streamClosed, 1);
      } finally {
        socket.closed();
      }

      const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
      const deadlineMsgs = [];
      let ws2;
      try {
        const dlSchema = runtime.schemaFromSDL(
          'scalar SlowScalar type Query { check(v: SlowScalar): Int }',
        );
        const phases = [];
        const attachDeadline = runtime.createWebSocketRunner({
          schema: dlSchema,
          connectionInitWaitTimeout: 0,
          security: { deadlines: { queryMs: 10 }, maskErrors },
          onPhase(phase) {
            phases.push(phase);
          },
          scalars: new Map([
            [
              'SlowScalar',
              {
                coerceInput(v) {
                  clock.mockReturnValue(50);
                  return v;
                },
              },
            ],
          ]),
          plainResolvers: { 'Query.check': () => 1 },
        });
        ws2 = attachDeadline({
          protocol: graphqlTransportWs,
          send(text) {
            deadlineMsgs.push(JSON.parse(text));
            return Promise.resolve();
          },
          close() {},
        });
        await ws2.receive(JSON.stringify({ type: 'connection_init' }));
        clock.mockReturnValue(0);
        await ws2.receive(
          JSON.stringify({
            type: 'subscribe',
            id: 'dl',
            payload: { query: 'query($v: SlowScalar) { check(v: $v) }', variables: { v: 'x' } },
          }),
        );
        await waitFor(() =>
          deadlineMsgs.some(m => m.id === 'dl' && (m.type === 'complete' || m.type === 'error')),
        );
        const dlErr = deadlineMsgs.find(m => m.id === 'dl' && m.type === 'error');
        observe('deadline', dlErr?.payload?.[0]?.extensions?.code ?? 'completed');
        assert.ok(dlErr || deadlineMsgs.some(m => m.id === 'dl'));
      } finally {
        ws2?.closed();
        clock.mockRestore();
      }
    },
  });

  property({
    name: 'cross package runtime http rejection formatting and cache',
    states: ['post-reject', 'deadline-408', 'format-result', 'batch-disabled', 'cache-fifo', 'validate-standard'],
    ...matrix({
      rejectKind: ['invalid-url', 'oversized-url', 'hash-fragment', 'not-acceptable'],
      oversizedBody: [false, true],
    }),
    draws: 0,
    async predicate({ rejectKind, oversizedBody }, observe) {
      const runtime = createGraphQL({ features: { incrementalDelivery: true } });
      const httpSchema = runtime.schemaFromSDL(`
        scalar Token
        enum Color { RED BLUE }
        type Query { one: Int, slow: Int, color(c: Color): Color, tok(t: Token): String }
        type Subscription { watch: Int }
      `);

      const runner = runtime.createRunner({
        schema: httpSchema,
        plainResolvers: {
          'Query.one': () => 1,
          'Query.slow': async () => {
            await turn();
            return 2;
          },
        },
      });

      await assert.rejects(() => runner.run([{ query: '{ one }' }]), BatchRequestError);
      observe('batch-disabled', true);

      const fetchHandler = createFetchHandler(runner, {
        http: { maxRequestTargetBytes: 24, maxBodyBytes: 32 },
      });
      const payload = JSON.stringify({ query: oversizedBody ? '{ one } #' + 'x'.repeat(64) : '{ one }' });
      const urlByKind = {
        'invalid-url': 'https://test.invalid/graphql',
        'oversized-url': 'https://test.invalid/graphql?' + 'a=1&'.repeat(12),
        'hash-fragment': 'https://test.invalid/graphql#frag-ignored-for-target-bytes',
        'not-acceptable': 'https://test.invalid/graphql',
      };
      const fetchReq = new Request(urlByKind[rejectKind], {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: rejectKind === 'not-acceptable' ? 'text/xml' : 'application/graphql-response+json',
        },
        body: payload,
      });
      if (rejectKind === 'invalid-url') {
        Object.defineProperty(fetchReq, 'url', { value: 'http://[::1' });
      }
      const fetchRes = await fetchHandler(fetchReq);
      observe('post-reject', `${rejectKind}:${fetchRes.status}`);
      if (rejectKind === 'hash-fragment') {
        assert.equal(fetchRes.status, oversizedBody ? 413 : 200);
      } else if (oversizedBody) {
        assert.equal(fetchRes.status, 413);
      } else {
        const expectedStatus = {
          'invalid-url': 400,
          'oversized-url': 414,
          'not-acceptable': 406,
        }[rejectKind];
        assert.equal(fetchRes.status, expectedStatus);
      }

      const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
      try {
        const deadlineRunner = runtime.createRunner({
          schema: httpSchema,
          security: { deadlines: { queryMs: 5 } },
          createContext() {
            clock.mockReturnValue(20);
            return {};
          },
          plainResolvers: { 'Query.one': () => 1 },
        });
        const handleDeadline = createFetchHandler(deadlineRunner);
        clock.mockReturnValue(10);
        const dlRes = await handleDeadline(
          new Request('https://test.invalid/graphql', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/graphql-response+json' },
            body: JSON.stringify({ query: '{ one }' }),
          }),
        );
        assert.ok(dlRes.status === 408 || dlRes.status === 200);
        let calls = 0;
        clock.mockImplementation(() => (calls++ === 0 ? 0 : 20));
        const dlRes2 = await handleDeadline(
          new Request('https://test.invalid/graphql', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/graphql-response+json' },
            body: JSON.stringify({ query: '{ one }' }),
          }),
        );
        observe('deadline-408', dlRes2.status);
        assert.equal(dlRes2.status, 408);
      } finally {
        clock.mockRestore();
      }

      let strippedClosed = 0;
      const fmtRunner = runtime.createRunner({
        schema: httpSchema,
        security: { maskErrors: false },
        plainResolvers: {
          'Query.one': () => 1,
          'Query.slow': async () => {
            try {
              await turn();
              return 2;
            } finally {
              strippedClosed++;
            }
          },
        },
        subscribeResolvers: {
          'Subscription.watch': () => {
            throw new Error('setup-boom');
          },
        },
        formatResult({ phase, result }) {
          if (phase === 'execution' && 'data' in result) {
            return { errors: [{ message: 'stripped-initial' }] };
          }
          return { ...result, extensions: { formatted: phase } };
        },
      });
      const handleFmt = createFetchHandler(fmtRunner);
      const incStrip = await handleFmt(
        new Request('https://test.invalid/graphql', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'multipart/mixed' },
          body: JSON.stringify({ query: '{ one ... @defer { slow } }' }),
        }),
      );
      const incStripText = await incStrip.text();
      assert.match(incStripText, /stripped-initial/);

      const subFail = await handleFmt(
        new Request('https://test.invalid/graphql', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ query: 'subscription { watch }' }),
        }),
      );
      const subFailText = await subFail.text();
      observe('format-result', subFail.status);
      assert.equal(subFail.status, 200);
      assert.match(subFailText, /"formatted":"execution"/);

      if (rejectKind === 'invalid-url' && !oversizedBody) {
        const enumValues = new Map([['Color', new Map([['RED', 'r'], ['BLUE', 'b']])]]);
        const cacheRunner = runtime.createRunner({
          schema: httpSchema,
          enumValues,
          plainResolvers: { 'Query.one': () => 1, 'Query.color': (_, a) => a.c },
        });
        const hotQuery = '{ color(c: RED) } # hot café 漢 🚀';
        const hot1 = await cacheRunner.run({ query: hotQuery });
        const hot2 = await cacheRunner.run({ query: hotQuery });
        const hot3 = await cacheRunner.run({ query: hotQuery });
        assert.equal(hot1.operation, hot2.operation);
        assert.equal(hot2.operation, hot3.operation);
        assert.equal(hot3.result.data.color, 'RED');

        const cold0Query = '{ one } # cold-0 é漢😀';
        const cold0First = await cacheRunner.run({ query: cold0Query });
        for (let i = 1; i <= 262; i++) {
          const suffix = i % 3 === 0 ? ' é漢🚀' : '';
          await cacheRunner.run({ query: `{ one } # cold-${i}${suffix}` });
        }
        const hotAfter = await cacheRunner.run({ query: hotQuery });
        const cold0After = await cacheRunner.run({ query: cold0Query });
        observe('cache-fifo', hotAfter.operation === hot1.operation);
        assert.equal(hotAfter.operation, hot1.operation);
        assert.notEqual(cold0After.operation, cold0First.operation);

        const security = resolveSecurity(httpSchema, undefined, false);
        const doc = CachedDocument.createParseFIFO(parse, security)('{ tok(t: "abc") }');
        const acceptScalars = new Map([['Token', { coerceLiteral: () => 'ok' }]]);
        const rejectScalars = new Map([['Token', { coerceLiteral: () => undefined }]]);
        assert.deepEqual(
          CachedDocument.validateStandard(httpSchema, doc, security, false, undefined, {}, acceptScalars),
          [],
        );
        const rejected = CachedDocument.validateStandard(
          httpSchema,
          doc,
          security,
          false,
          undefined,
          {},
          rejectScalars,
        );
        assert.equal(rejected.length, 1);
        assert.deepEqual(
          CachedDocument.validateStandard(httpSchema, doc, security, false, undefined, {}, acceptScalars),
          [],
        );
        observe('validate-standard', rejected.length);
      }
    },
  });

  property({
    name: 'cross package schema extensions profiles and validation',
    states: ['extensions', 'builder-extend', 'profiles', 'interfaces', 'reserved-and-cycles'],
    ...matrix({
      validBuilderExt: [true, false],
      oneOfEnabled: [false, true],
    }),
    draws: 0,
    predicate({ validBuilderExt, oneOfEnabled }, observe) {
      const base = schemaFromSDL(
        parseSchema(`
          directive @tag on OBJECT | SCALAR | DIRECTIVE_DEFINITION | SCHEMA
          directive @d on FIELD
          scalar Custom
          type Query { one: Int }
          type Mut { two: Int }
          type Obj { a: Int }
        `),
      );
      const extended = extendSchema(
        base,
        parseSchemaExtension(`
          extend schema @tag { mutation: Mut }
          extend scalar Custom @tag
          extend directive @d @tag
          extend type Obj { b: Int }
        `),
      );
      assert.deepEqual(validateSchema(extended), []);
      assert.equal(extended.roots.mutation, 'Mut');

      const badExt = extendSchema(
        base,
        parseSchemaExtension(`
          extend interface Obj { b: Int }
          extend type Obj { c: Int c: String }
          extend directive @d @d
          extend directive @missing @tag
          extend scalar String @specifiedBy(url: "https://example.org")
        `),
      );
      const badCodes = new Set(validateSchema(badExt).map(e => e.code));
      observe('extensions', [...badCodes].sort());
      assert.ok(badCodes.has('extensionTargetKind'));
      assert.ok(badCodes.has('extensionItemsUnique'));
      assert.ok(badCodes.has('directiveExtensionUsesPrevious'));
      assert.ok(badCodes.has('directiveExtensionDefined'));
      assert.ok(badCodes.has('specifiedByNotBuiltin'));

      const t = createBuilder();
      const query = t.object(t.objectRef()('Query'), {
        fields: f => ({ one: f.int() }),
      });
      const built = t.schema({ query, types: [] }).schema;
      assert.equal(schemaValidationRequired(built), false);
      const extSDL = validBuilderExt
        ? 'type Extra { x: Int } extend type Query { extra: Extra }'
        : 'type Bad { missing: NoSuchType } extend type Query { bad: Bad }';
      const builtExt = extendSchema(built, parseSchemaExtension(extSDL));
      observe('builder-extend', validBuilderExt);
      assert.equal(schemaValidationRequired(builtExt), !validBuilderExt);
      assert.equal(validateSchema(builtExt).length === 0, validBuilderExt);

      const unbound = schemaFromSDL(
        parseSchema('directive @a on FIELD directive @b on FIELD type Query { x: Int }'),
      );
      const bound = bindSchemaProfile(unbound, {
        oneOf: oneOfEnabled,
        incrementalDelivery: false,
        fragmentArguments: false,
      });
      assert.equal(bound.directives.has('oneOf'), oneOfEnabled);
      assert.equal(
        bound.types.get('__Type').fieldMap.has('isOneOf'),
        oneOfEnabled,
      );
      if (!oneOfEnabled) {
        const oneOfSchema = schemaFromSDL(
          parseSchema('input Pick @oneOf { a: Int b: String } type Query { p(x: Pick): Int }'),
        );
        assert.throws(
          () =>
            bindSchemaProfile(oneOfSchema, {
              oneOf: false,
              incrementalDelivery: false,
              fragmentArguments: false,
            }),
          /oneOf/i,
        );
      }

      const allDirNames = [...unbound.directives.keys()];
      assert.equal(selectDirectives(unbound, allDirNames), unbound);
      const reordered = selectDirectives(unbound, [...allDirNames].reverse());
      assert.equal(reordered.directives.size, unbound.directives.size);
      const subset = selectDirectives(unbound, ['a']);
      assert.equal(subset.directives.size, 1);
      assert.equal(subset.directives.has('a'), true);

      const incBuilder = createBuilder({ features: { incrementalDelivery: true } });
      const incQuery = incBuilder.object(incBuilder.objectRef()('Query'), {
        fields: f => ({ one: f.int() }),
      });
      const incBuilt = incBuilder.schema({ query: incQuery, types: [] }).schema;
      assert.equal(incBuilt.directives.has('defer'), true);
      const stripped = withoutIncrementalDirectives(incBuilt);
      assert.equal(stripped.directives.has('defer'), false);
      assert.equal(stripped.directives.has('stream'), false);
      assert.equal(schemaValidationRequired(stripped), false);
      assert.equal(withoutIncrementalDirectives(stripped), stripped);
      const incUnbound = withIncrementalDirectives(unbound);
      assert.equal(incUnbound.directives.has('defer'), true);
      assert.equal(withoutIncrementalDirectives(incUnbound).directives.has('defer'), false);
      observe('profiles', oneOfEnabled);

      const ifaceValid = schemaFromSDL(
        parseSchema(`
          interface A { x: Int }
          interface B implements A { x: Int }
          interface C implements A { x: Int }
          interface D implements B & C & A { x: Int }
          type Impl implements D & B & C & A { x: Int }
          type Query { d: D }
        `),
      );
      assert.deepEqual(validateSchema(ifaceValid), []);

      const ifaceBroken = schemaFromSDL(
        parseSchema(`
          interface A { x: Int }
          interface B implements A { x: Int }
          interface MissingTransitive implements B { x: Int }
          interface Cyc1 implements Cyc2 { x: Int }
          interface Cyc2 implements Cyc1 { x: Int }
          type Query { a: A }
        `),
      );
      const ifaceErrors = validateSchema(ifaceBroken);
      observe('interfaces', ifaceErrors.length);
      assert.ok(ifaceErrors.length >= 2);

      const reservedAndCycles = schemaFromSDL(
        parseSchema(`
          directive @__badDir on FIELD
          directive @loopA(x: LoopIn) on INPUT_OBJECT | DIRECTIVE_DEFINITION
          directive @loopB @loopA on INPUT_FIELD_DEFINITION
          input LoopIn { y: Int @loopB }
          scalar Int @specifiedBy(url: "https://example.org/int")
          type __BadType { a: Int }
          input BadIn { __field: Int }
          type Query { __badField(__badArg: Int): Int }
        `),
      );
      const rcCodes = new Set(validateSchema(reservedAndCycles).map(e => e.code));
      observe('reserved-and-cycles', [...rcCodes].sort());
      assert.ok(rcCodes.has('typeNameReserved'));
      assert.ok(rcCodes.has('directiveNameReserved'));
      assert.ok(rcCodes.has('fieldNameReserved'));
      assert.ok(rcCodes.has('argNameReserved'));
      assert.ok(rcCodes.has('specifiedByNotBuiltin'));
      assert.ok(rcCodes.has('directiveReferencesItselfIndirectly'));
    },
  });

  const valRuntime = createGraphQL({ features: { incrementalDelivery: true } });
  const valSchema = valRuntime.schemaFromSDL(`
    directive @once on FIELD | QUERY
    input Choice @oneOf { a: Int b: String }
    type Node { id: Int child: Node list: [Node] }
    type Query {
      node: Node
      req(x: Int!): Int
      def(x: Int! = 1): Int
      list(xs: [Int]): Int
      one(c: Choice): Int
      a: Int
      b: Int
      c: Int
    }
    type Mutation { m1: Int m2: Int }
    type Subscription { s1: Int s2: Int }
  `);
  const shimValSchema = shim.buildSchema(`
    directive @once on FIELD | QUERY
    type Node { id: Int child: Node }
    type Query { a: Int b: Int req(x: Int!): Int node: Node }
    type Subscription { s1: Int s2: Int }
  `);

  property({
    name: 'cross package validation admission references and structure',
    states: ['admission-diamond', 'admission-introspection', 'references', 'structure-sub', 'structure-diff'],
    ...matrix({
      overBudget: [false, true],
      subFault: ['skip', 'include', 'typename', 'multi-direct', 'multi-frag', 'mismatch'],
    }),
    draws: 0,
    async predicate({ overBudget, subFault }, observe) {
      const runner = valRuntime.createRunner({
        schema: valSchema,
        security: {
          introspection: { mode: 'bounded', maxDepth: overBudget ? 2 : 3 },
          limits: {
            maxDepth: overBudget ? 2 : 6,
            maxExpandedSelections: overBudget ? 5 : 40,
            maxQueryRootKeys: overBudget ? 1 : 6,
            maxMutationRootKeys: overBudget ? 1 : 4,
            maxIncrementalDirectives: overBudget ? 1 : 10,
            maxIncrementalLabelCodeUnits: overBudget ? 3 : 20,
          },
        },
        plainResolvers: { 'Query.a': () => 1, 'Query.b': () => 2 },
      });

      const diamondDoc = `
        fragment D on Node { id child { id } }
        fragment B on Node { ...D }
        fragment C on Node { ...D }
        fragment Unused on Node { id }
        query Q {
          a
          b
          node {
            ...B @defer(label: "l1")
            ...C @defer(label: "l2")
          }
        }
      `;
      const diamondOutcome = await runner.run({ query: diamondDoc });
      observe('admission-diamond', diamondOutcome.phase);
      if (overBudget) {
        assert.equal(diamondOutcome.phase, 'validation');
        assert.ok(diamondOutcome.result.errors.length >= 1);
        const labelFail = await runner.run({
          query: '{ node { ... @defer(label: "too-long-label") { id } } }',
        });
        assert.equal(labelFail.phase, 'validation');
        assert.match(labelFail.result.errors[0].message, /maxIncrementalLabelCodeUnits/);
        const incRunner = valRuntime.createRunner({
          schema: valSchema,
          security: { limits: { maxIncrementalDirectives: 1, maxAliasesPerOperation: 1 } },
        });
        const incFail = await incRunner.run({
          query: 'fragment I on Node { ... @defer { id } } { node { ...I ...I } }',
        });
        assert.equal(incFail.phase, 'validation');
        assert.match(incFail.result.errors[0].message, /maxIncrementalDirectives/);
        const aliasFail = await incRunner.run({
          query: 'fragment A on Query { x1: a x2: b } { ...A }',
        });
        assert.equal(aliasFail.phase, 'validation');
        assert.match(aliasFail.result.errors[0].message, /maxAliasesPerOperation/);
      }

      const cycleOutcome = await runner.run({
        query: 'fragment X on Query { ...Y } fragment Y on Query { ...X } { ...X }',
      });
      assert.equal(cycleOutcome.phase, 'validation');
      assert.ok(cycleOutcome.result.errors.length >= 1);

      const introOutcome = await runner.run({
        query: overBudget
          ? '{ __schema { types { fields { name } } } }'
          : '{ __schema { queryType { name } } }',
      });
      observe('admission-introspection', introOutcome.phase);
      assert.equal(introOutcome.phase, overBudget ? 'validation' : 'execution');

      const mutOutcome = await runner.run({
        query: 'fragment MF on Mutation { m1 m2 } mutation { ...MF }',
      });
      assert.equal(mutOutcome.phase, overBudget ? 'validation' : 'execution');

      const varDoc = parse(`
        query StrictAndSingleton($n: Int, $listItem: Int) {
          def(x: $n)
          one(c: { a: $n })
          list(xs: $listItem)
        }
      `);
      const standardIssues = validate(valSchema, varDoc, {
        rules: [specifiedRules.allVariableUsagesAreAllowed],
      });
      const strictIssues = validate(valSchema, varDoc, { rules: [strictVariableUsages] });
      const singletonIssues = validate(valSchema, varDoc, {
        rules: [singletonListVariableUsages],
      });
      observe('references', `${standardIssues.length}/${strictIssues.length}/${singletonIssues.length}`);
      assert.equal(standardIssues.length, 2);
      assert.equal(strictIssues.length, 3);
      assert.equal(singletonIssues.length, 1);

      const tenFrags = Array.from(
        { length: 10 },
        (_, i) => `fragment F${i} on Query { f${i}: req(x: $x) }`,
      ).join('\n');
      const spreads = Array.from({ length: 10 }, (_, i) => `...F${i}`).join(' ') + ' ...F1 ...F9';
      const manyRootsDoc = parse(`
        ${tenFrags}
        query Op1($x: Int!) { ${spreads} }
        query Op2($x: Int!) { ${spreads} }
      `);
      assert.deepEqual(validate(valSchema, manyRootsDoc), []);

      const subQueryByFault = {
        skip: 'subscription { s1 @skip(if: true) }',
        include: 'subscription { s1 @include(if: true) }',
        typename: 'subscription { __typename }',
        'multi-direct': 'subscription { s1 s2 }',
        'multi-frag': 'fragment S1 on Subscription { s1 } fragment S2 on Subscription { s2 } subscription { ...S1 ...S1 ...S2 }',
        mismatch: 'subscription { ... on Query { a } }',
      };
      const subQuery = subQueryByFault[subFault];
      const nativeSubErrors = validate(valSchema, parse(subQuery), {
        rules: [specifiedRules.singleRootField],
      });
      const shimSubErrors = shim.validate(shimValSchema, shim.parse(subQuery));
      observe('structure-sub', `${subFault}:${nativeSubErrors.length}`);
      assert.ok(nativeSubErrors.length >= 1);
      assert.ok(shimSubErrors.length >= 1);

      const diffCases = [
        ['query A { a } query A { b }', [specifiedRules.operationNameUniqueness]],
        ['{ a } query B { b }', [specifiedRules.loneAnonymousOperation]],
        ['{ missing }', [specifiedRules.fieldSelections]],
        ['{ a { sub } node }', [specifiedRules.leafFieldSelections]],
        ['{ req(unknown: 1, x: 1, x: 2) }', [specifiedRules.argumentNames, specifiedRules.argumentUniqueness]],
        ['{ req }', [specifiedRules.requiredArguments]],
        ['{ a @nope @once @once }', [specifiedRules.directivesAreDefined, specifiedRules.directivesAreUniquePerLocation]],
        ['query($x: Int @once, $x: Int) { a }', [specifiedRules.directivesAreInValidLocations, specifiedRules.variableUniqueness]],
      ];
      for (const [src, rules] of diffCases) {
        const nativeErrs = validate(valSchema, parse(src), { rules });
        const shimErrs = shim.validate(shimValSchema, shim.parse(src));
        assert.ok(nativeErrs.length >= 1, `Expected native error for: ${src}`);
        assert.ok(shimErrs.length >= 1, `Expected shim error for: ${src}`);
      }
      observe('structure-diff', diffCases.length);
    },
  });
}
