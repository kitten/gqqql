// @ref LLP 0009#operation-recipes
// @ref LLP 0021#choose-a-property
import assert from 'node:assert/strict';
import { getSelection } from '@gqqql/execution';
import { createGraphQL } from '@gqqql/runtime';
import { matrix } from '../harness/property.mjs';

const plain = value => JSON.parse(JSON.stringify(value));

export function recipeLifecycleProperties({ property }) {
  hostRecipeCacheProperty(property);
  multiOperationLifecycleProperty(property);
  polymorphicPassesLookupAndIncrementalProperty(property);
}

function hostRecipeCacheProperty(property) {
  const api = createGraphQL();
  const bigFields = Array.from({ length: 24 }, (_, i) => `f${i}: Int`).join(' ');
  const bigSelection = Array.from({ length: 24 }, (_, i) => `f${i}`).join(' ');
  const bigObj = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`f${i}`, i]));

  const schema = api.schemaFromSDL(
    `
      type Query {
        v: Int
        big: Big
      }
      type Big { ${bigFields} }
    `,
    { fieldPolicies: { 'Big.f0': { costWeight: 2 } } },
  );

  const plainResolvers = {
    'Query.v': () => 1,
    'Query.big': () => bigObj,
  };

  const fallbackQuery = `
    query Big {
      a0: big { ...BigFields }
      a1: big { ...BigFields }
      a2: big { ...BigFields }
      a3: big { ...BigFields }
      a4: big { ...BigFields }
    }
    fragment BigFields on Big { ${bigSelection} }
  `;

  property({
    name: 'recipe host cache eviction and fallback',
    states: ['hostClockEviction', 'hostFallbackInputs'],
    ...matrix({
      mode: ['hostClockEviction', 'hostFallbackInputs'],
    }),
    draws: 2,
    async predicate({ mode }, observe) {
      if (mode === 'hostClockEviction') {
        const parseCache = new Map();
        const runner = api.createRunner({ schema, parseCache, plainResolvers });
        const totalDocs = 268;
        const queries = Array.from({ length: totalDocs }, (_, i) => `query Q${i} { a${i}: v }`);

        for (let i = 0; i < 256; i++) {
          for (let pass = 0; pass < 4; pass++) {
            const res = await runner.run({ query: queries[i] });
            assert.equal(res.phase, 'execution');
          }
        }

        for (const hot of [0, 1, 2, 3, 10, 64, 128, 253, 254, 255]) {
          const res = await runner.run({ query: queries[hot] });
          assert.equal(res.phase, 'execution');
          assert.equal(res.result.data[`a${hot}`], 1);
        }

        for (let i = 256; i < totalDocs; i++) {
          for (let pass = 0; pass < 4; pass++) {
            const res = await runner.run({ query: queries[i] });
            assert.equal(res.phase, 'execution');
          }
        }

        for (const check of [0, 10, 128, 255, 256, totalDocs - 1]) {
          const res = await runner.run({ query: queries[check] });
          assert.equal(res.phase, 'execution');
          assert.equal(res.result.data[`a${check}`], 1);
        }
        observe('hostClockEviction', true);
        return;
      }

      const parseCache = new Map();
      const runner = api.createRunner({
        schema,
        parseCache,
        security: {
          limits: {
            maxOperationCost: 10_000,
            maxSelfReferences: 10,
            maxExpandedSelections: 2000,
          },
        },
        plainResolvers,
      });
      for (let pass = 0; pass < 6; pass++) {
        const res = await runner.run({ query: fallbackQuery });
        assert.equal(res.phase, 'execution', JSON.stringify(res.result));
        assert.equal(res.result.data.a0.f0, 0);
      }

      const tightRunner = api.createRunner({
        schema,
        parseCache: new Map(),
        security: {
          limits: {
            maxOperationCost: 10,
            maxSelfReferences: 10,
            maxExpandedSelections: 2000,
          },
        },
        plainResolvers,
      });
      for (let pass = 0; pass < 5; pass++) {
        const rej = await tightRunner.run({ query: fallbackQuery });
        assert.equal(rej.phase, 'input');
        assert.equal(rej.result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
      }
      observe('hostFallbackInputs', true);
    },
  });
}

function multiOperationLifecycleProperty(property) {
  const api = createGraphQL();
  const bigFields = Array.from({ length: 24 }, (_, i) => `f${i}: Int`).join(' ');
  const bigSelection = Array.from({ length: 24 }, (_, i) => `f${i}`).join(' ');
  const bigObj = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`f${i}`, i + 1]));
  const sdl = `
    type Query {
      v: Int
      big: Big
    }
    type Big { ${bigFields} }
  `;
  const schema = api.schemaFromSDL(sdl, { fieldPolicies: { 'Big.f0': { costWeight: 2 } } });
  const schemaAlt = api.schemaFromSDL(sdl);
  const root = { v: 1, big: bigObj };
  const plainResolvers = {
    'Query.v': () => 1,
    'Query.big': () => bigObj,
  };

  const nineOpSource = Array.from({ length: 9 }, (_, i) => `query Op${i} { r${i}: v }`).join('\n');

  const tightBudgetSource = `
    query Op0 {
      a0: big { ...BF }
      a1: big { ...BF }
      a2: big { ...BF }
    }
    query Op1 { v }
    fragment BF on Big { ${bigSelection} }
  `;

  const secondaryFallbackSource = `
    query Op0 { v }
    query Op1 {
      a0: big { ...BF }
      a1: big { ...BF }
      a2: big { ...BF }
      a3: big { ...BF }
      a4: big { ...BF }
    }
    fragment BF on Big { ${bigSelection} }
  `;

  property({
    name: 'recipe multi operation lifecycle',
    states: [
      'nineOpsRunner',
      'nineOpsExecute',
      'sharedBudgetExhausted',
      'secondaryFallback',
      'crossSchemaMiss',
    ],
    ...matrix({
      mode: [
        'nineOpsRunnerAndExecute',
        'sharedBudgetExhausted',
        'secondaryFallback',
        'crossSchemaMiss',
      ],
    }),
    draws: 2,
    async predicate({ mode }, observe) {
      if (mode === 'nineOpsRunnerAndExecute') {
        const runner = api.createRunner({
          schema,
          parseCache: new Map(),
          plainResolvers,
        });
        for (let pass = 0; pass < 5; pass++) {
          const r = await runner.run({ query: nineOpSource, operationName: 'Op0' });
          assert.equal(r.phase, 'execution');
          assert.equal(r.result.data.r0, 1);
        }
        for (let i = 1; i < 9; i++) {
          for (let pass = 0; pass < 2; pass++) {
            const r = await runner.run({ query: nineOpSource, operationName: `Op${i}` });
            assert.equal(r.phase, 'execution');
            assert.equal(r.result.data[`r${i}`], 1);
          }
        }
        observe('nineOpsRunner', true);

        const doc = api.parse(nineOpSource);
        for (let pass = 0; pass < 3; pass++) {
          const r = await api.execute({ schema, document: doc, operationName: 'Op0', root });
          assert.deepEqual(plain(r), { data: { r0: 1 } });
        }
        for (let i = 1; i < 9; i++) {
          for (let pass = 0; pass < 2; pass++) {
            const r = await api.execute({
              schema,
              document: doc,
              operationName: `Op${i}`,
              root,
            });
            assert.deepEqual(plain(r), { data: { [`r${i}`]: 1 } });
          }
        }
        observe('nineOpsExecute', true);
        return;
      }

      if (mode === 'sharedBudgetExhausted') {
        const doc = api.parse(tightBudgetSource);
        for (let pass = 0; pass < 4; pass++) {
          const r0 = await api.execute({ schema, document: doc, operationName: 'Op0', root });
          assert.equal(r0.errors, undefined);
          assert.equal(r0.data.a0.f0, 1);
        }
        for (let pass = 0; pass < 3; pass++) {
          const r1 = await api.execute({ schema, document: doc, operationName: 'Op1', root });
          assert.deepEqual(plain(r1), { data: { v: 1 } });
        }

        const runner = api.createRunner({
          schema,
          parseCache: new Map(),
          security: { limits: { maxExpandedSelections: 500 } },
          plainResolvers,
        });
        for (let pass = 0; pass < 5; pass++) {
          const r0 = await runner.run({ query: tightBudgetSource, operationName: 'Op0' });
          assert.equal(r0.phase, 'execution');
        }
        for (let pass = 0; pass < 2; pass++) {
          const r1 = await runner.run({ query: tightBudgetSource, operationName: 'Op1' });
          assert.equal(r1.phase, 'execution');
          assert.equal(r1.result.data.v, 1);
        }
        observe('sharedBudgetExhausted', true);
        return;
      }

      if (mode === 'secondaryFallback') {
        const runner = api.createRunner({
          schema,
          parseCache: new Map(),
          security: {
            limits: {
              maxOperationCost: 10_000,
              maxExpandedSelections: 2000,
            },
          },
          plainResolvers,
        });
        for (let pass = 0; pass < 4; pass++) {
          const r0 = await runner.run({ query: secondaryFallbackSource, operationName: 'Op0' });
          assert.equal(r0.phase, 'execution');
        }
        for (let pass = 0; pass < 3; pass++) {
          const r1 = await runner.run({ query: secondaryFallbackSource, operationName: 'Op1' });
          assert.equal(r1.phase, 'execution', JSON.stringify(r1.result));
          assert.equal(r1.result.data.a0.f0, 1);
        }
        observe('secondaryFallback', true);
        return;
      }

      const doc = api.parse('query Single { v }');
      for (let pass = 0; pass < 3; pass++) {
        assert.deepEqual(plain(await api.execute({ schema, document: doc, root })), {
          data: { v: 1 },
        });
      }
      assert.deepEqual(plain(await api.execute({ schema: schemaAlt, document: doc, root })), {
        data: { v: 1 },
      });
      observe('crossSchemaMiss', true);
    },
  });
}

function polymorphicPassesLookupAndIncrementalProperty(property) {
  const api = createGraphQL();
  const incApi = createGraphQL({ features: { incrementalDelivery: true } });

  const polyTypes = Array.from({ length: 48 }, (_, i) =>
    i < 2
      ? `type T${i} implements Item & SubItem { id: Int extra: Int }`
      : `type T${i} implements Item { id: Int extra: Int }`,
  ).join('\n');

  const bigFields = Array.from({ length: 24 }, (_, i) => `f${i}: Int`).join(' ');
  const bigSelection = Array.from({ length: 24 }, (_, i) => `f${i}`).join(' ');
  const bigObj = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`f${i}`, i + 1]));

  const sdl = `
    interface Item { id: Int extra: Int }
    interface SubItem implements Item { id: Int extra: Int }
    ${polyTypes}
    type Big { ${bigFields} }
    type Row { id: Int big: Big box: Box }
    type Box { a: Int b: Int }
    interface Product { id: Int name: String }
    type Hardcover implements Product { id: Int name: String }
    type Paperback implements Product { id: Int name: String }
    type Child { id: Int x: Int y: Int z: Int }
    interface Holder { flag: Int child: Child }
    type H1 implements Holder { flag: Int child: Child }
    type H2 implements Holder { flag: Int child: Child }
    type H3 implements Holder { flag: Int child: Child }
    type Query {
      a: Int
      b: Int
      items: [Item]
      row: Row
      rows: [Row]
      products: [Product]
      holders: [Holder]
    }
  `;
  const schema = api.schemaFromSDL(sdl);

  const incSchema = incApi.schemaFromSDL(`
    interface IncItem {
      id: Int
      scale(n: Int!): Int
      extra(n: Int!): Int
    }
    type I0 implements IncItem { id: Int scale(n: Int!): Int extra(n: Int!): Int }
    type I1 implements IncItem { id: Int scale(n: Int!): Int extra(n: Int!): Int }
    type I2 implements IncItem { id: Int scale(n: Int!): Int extra(n: Int!): Int }
    type Query {
      a(n: Int!): Int
      b: Int
      c: Int
      d: Int
      e: Int
      f: Int
      g: Int
      h: Int
      incItems: [IncItem]
    }
  `);

  property({
    name: 'recipe polymorphic passes lookup and incremental',
    states: [
      'pass2ConcreteHit',
      'pass2ConcreteMiss',
      'pass3NestedTried',
      'siblingsAndLookupCollision',
      'resolverViewsReuse',
      'incrementalPolymorphicDefer',
    ],
    ...matrix({
      mode: [
        'pass2ConcreteHit',
        'pass2ConcreteMiss',
        'pass3NestedTried',
        'siblingsAndLookupCollision',
        'resolverViewsReuse',
        'incrementalPolymorphicDefer',
      ],
    }),
    draws: 2,
    async predicate({ mode }, observe) {
      if (mode === 'pass2ConcreteHit') {
        const items = [
          { __typename: 'T1', id: 1, extra: 11 },
          { __typename: 'T2', id: 2, extra: 22 },
        ];
        const runner = api.createRunner({
          schema,
          plainResolvers: { 'Query.items': () => items },
        });
        const qSpread = '{ items { ...Details __typename } } fragment Details on T1 { id }';
        const qInline = '{ items { ... on T1 { id } } }';
        for (let pass = 0; pass < 5; pass++) {
          const r1 = await runner.run({ query: qSpread });
          assert.equal(r1.phase, 'execution');
          assert.deepEqual(plain(r1.result.data), {
            items: [{ __typename: 'T1', id: 1 }, { __typename: 'T2' }],
          });
          const r2 = await runner.run({ query: qInline });
          assert.equal(r2.phase, 'execution');
          assert.deepEqual(plain(r2.result.data), { items: [{ id: 1 }, {}] });
        }
        observe('pass2ConcreteHit', true);
        return;
      }

      if (mode === 'pass2ConcreteMiss') {
        const items = [
          { __typename: 'T0', id: 0, extra: 10 },
          { __typename: 'T1', id: 1, extra: 11 },
          { __typename: 'T2', id: 2, extra: 22 },
        ];
        const runner = api.createRunner({
          schema,
          plainResolvers: { 'Query.items': () => items },
        });
        const missQueries = [
          '{ items { id ... on T1 { extra } ... on T2 { extra } } }',
          '{ items { id } }',
          '{ items { ... on T1 { id } ... on T2 { id } } }',
          '{ items { ... on SubItem { id } } }',
          '{ items { id } items { __typename } }',
        ];
        for (const query of missQueries) {
          for (let pass = 0; pass < 5; pass++) {
            const res = await runner.run({ query });
            assert.equal(res.phase, 'execution', JSON.stringify(res.result));
          }
        }
        observe('pass2ConcreteMiss', true);
        return;
      }

      if (mode === 'pass3NestedTried') {
        const runner = api.createRunner({
          schema,
          security: {
            limits: {
              maxExpandedSelections: 2000,
            },
          },
          plainResolvers: {
            'Query.a': () => 1,
            'Query.b': () => 2,
            'Query.row': () => ({ id: 42, big: bigObj }),
          },
        });
        const pass3Query = `
          query Pass3($show: Boolean!) {
            row {
              id
              b0: big @include(if: $show) { ...BF }
              b1: big @include(if: $show) { ...BF }
              b2: big @include(if: $show) { ...BF }
              b3: big @include(if: $show) { ...BF }
              b4: big @include(if: $show) { ...BF }
            }
          }
          fragment BF on Big { ${bigSelection} }
        `;
        for (let pass = 0; pass < 5; pass++) {
          const show = pass % 2 === 0;
          const res = await runner.run({ query: pass3Query, variables: { show } });
          assert.equal(res.phase, 'execution');
          assert.equal(res.result.data.row.id, 42);
          if (show) assert.equal(res.result.data.row.b0.f0, 1);
          else assert.equal('b0' in res.result.data.row, false);
        }

        const rootDistinct = 'query RD($show: Boolean!) { a b @include(if: $show) }';
        const rootMerged = 'query RM($show: Boolean!) { a a @include(if: $show) }';
        const childMerged = 'query CM($show: Boolean!) { row { id id @include(if: $show) } }';
        for (const query of [rootDistinct, rootMerged, childMerged]) {
          for (let pass = 0; pass < 5; pass++) {
            const res = await runner.run({ query, variables: { show: pass % 2 === 0 } });
            assert.equal(res.phase, 'execution');
          }
        }
        observe('pass3NestedTried', true);
        return;
      }

      if (mode === 'siblingsAndLookupCollision') {
        const products = [
          { __typename: 'Hardcover', id: 1, name: 'H' },
          { __typename: 'Paperback', id: 2, name: 'P' },
        ];
        const holders = [
          { __typename: 'H1', flag: 1, child: { id: 1, x: 10, y: 20, z: 30 } },
          { __typename: 'H2', flag: 2, child: { id: 2, x: 11, y: 21, z: 31 } },
          { __typename: 'H3', flag: 3, child: { id: 3, x: 12, y: 22, z: 32 } },
        ];
        const runner = api.createRunner({
          schema,
          plainResolvers: {
            'Query.products': () => products,
            'Query.holders': () => holders,
          },
        });
        const fixedQuery = '{ products { id name } }';
        for (let pass = 0; pass < 5; pass++) {
          const r = await runner.run({ query: fixedQuery });
          assert.equal(r.phase, 'execution');
          assert.equal(r.result.data.products.length, 2);
        }

        const collisionQuery = `
          query Collide($show: Boolean!, $extra: Boolean!) {
            fixed: holders {
              ...Shared
              ...H2Extra
              ...H3Extra
            }
            dyn: holders {
              flag @include(if: $show)
              ...Shared
              ...H2Extra
              ...H3Extra
              ... on H3 @include(if: $extra) { child { z } }
            }
          }
          fragment Shared on Holder { child { id } }
          fragment H2Extra on H2 { child { x } }
          fragment H3Extra on H3 { child { y } }
        `;
        for (let pass = 0; pass < 6; pass++) {
          const show = pass % 2 === 0;
          const extra = pass >= 4;
          const r = await runner.run({ query: collisionQuery, variables: { show, extra } });
          assert.equal(r.phase, 'execution', JSON.stringify(r.result));
          assert.equal(r.result.data.fixed[0].child.id, 1);
          assert.equal(r.result.data.dyn[0].child.id, 1);
          assert.equal(r.result.data.dyn[1].child.x, 11);
          assert.equal(r.result.data.dyn[2].child.y, 22);
          if (extra) assert.equal(r.result.data.dyn[2].child.z, 32);
        }
        observe('siblingsAndLookupCollision', true);
        return;
      }

      if (mode === 'resolverViewsReuse') {
        const seenNames = [];
        const runner = api.createRunner({
          schema,
          resolvers: {
            'Query.rows': () => [{ id: 1 }, { id: 2 }, { id: 3 }],
            'Row.box': (_parent, _args, _ctx, info) => {
              const c1 = info.children;
              const c2 = info.children;
              assert.equal(c1, c2);
              assert.ok(c1.concrete instanceof WeakMap);
              const s1 = getSelection(info);
              const s2 = getSelection(info);
              assert.deepEqual(s1.names(), ['a', 'b']);
              assert.deepEqual(s2.names(), ['a', 'b']);
              seenNames.push(s1.names());
              return { a: 1, b: 2 };
            },
          },
        });
        const viewQuery = '{ rows { box { a b } } }';
        for (let pass = 0; pass < 5; pass++) {
          const r = await runner.run({ query: viewQuery });
          assert.equal(r.phase, 'execution');
          assert.equal(r.result.data.rows.length, 3);
        }
        assert.equal(seenNames.length, 15);
        observe('resolverViewsReuse', true);
        return;
      }

      const incQuery = `
        query IncDefer($n: Int!) {
          a(n: $n)
          b
          c
          d
          e
          f
          g
          h
          incItems {
            id
            scale(n: $n)
            ... on IncItem @defer(label: "d") {
              extra(n: $n)
            }
          }
        }
      `;
      const incDoc = incApi.parse(incQuery);
      assert.deepEqual(incApi.validate(incSchema, incDoc), []);
      const incItems = [
        { __typename: 'I0', id: 1 },
        { __typename: 'I1', id: 2 },
        { __typename: 'I2', id: 3 },
      ];
      const incResolvers = {
        'Query.a': (_p, args) => args.n,
        'Query.b': () => 2,
        'Query.c': () => 3,
        'Query.d': () => 4,
        'Query.e': () => 5,
        'Query.f': () => 6,
        'Query.g': () => 7,
        'Query.h': () => 8,
        'Query.incItems': () => incItems,
        'I0.scale': (p, a) => p.id * a.n,
        'I1.scale': (p, a) => p.id * a.n + 1,
        'I2.scale': (p, a) => p.id * a.n + 2,
        'I0.extra': (p, a) => p.id + a.n,
        'I1.extra': (p, a) => p.id + a.n + 10,
        'I2.extra': (p, a) => p.id + a.n + 20,
      };
      for (let pass = 0; pass < 5; pass++) {
        const n = pass + 2;
        const stream = await incApi.executeIncrementally({
          schema: incSchema,
          document: incDoc,
          variables: { n },
          plainResolvers: incResolvers,
        });
        assert.ok(Symbol.asyncIterator in stream, 'Expected async iterator for @defer');
        const payloads = [];
        for await (const payload of stream) payloads.push(payload);
        assert.ok(payloads.length >= 2, 'Expected initial + deferred payloads');
        assert.deepEqual(plain(payloads[0].data), {
          a: n,
          b: 2,
          c: 3,
          d: 4,
          e: 5,
          f: 6,
          g: 7,
          h: 8,
          incItems: [
            { id: 1, scale: 1 * n },
            { id: 2, scale: 2 * n + 1 },
            { id: 3, scale: 3 * n + 2 },
          ],
        });
        const extras = payloads
          .slice(1)
          .flatMap(p => p.incremental ?? [])
          .map(patch => patch.data?.extra)
          .sort((a, b) => a - b);
        assert.deepEqual(extras, [1 + n, 2 + n + 10, 3 + n + 20]);
      }

      const dynDeferDoc = incApi.parse(`
        query DynDefer($n: Int!, $deferOn: Boolean!) {
          a(n: $n) b c d
          incItems {
            id
            ... on IncItem @defer(if: $deferOn, label: "dyn") { extra(n: $n) }
          }
        }
      `);
      for (let pass = 0; pass < 3; pass++) {
        const out = await incApi.executeIncrementally({
          schema: incSchema,
          document: dynDeferDoc,
          variables: { n: 2, deferOn: pass % 2 === 0 },
          plainResolvers: incResolvers,
        });
        if (Symbol.asyncIterator in out) {
          for await (const _ of out) {
          }
        }
      }
      observe('incrementalPolymorphicDefer', true);
    },
  });
}
