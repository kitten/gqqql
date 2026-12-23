// @ref LLP 0004#generated-bounds
// @ref LLP 0009#executor
// @ref LLP 0018#execution-and-delivery
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { fragmentArgumentsOption, resolveFeatures } from '@gqqql/ast/internal';
import {
  createLoader,
  execute,
  executeIncrementally,
  fieldFailure,
  lazy,
  orderResults,
  subscribe,
} from '@gqqql/execution';
import {
  ExecutionDeadline,
  MappedList,
  defaultMethod,
  directResolver,
  inputDeadlineExceeded,
  operationDeadline,
  responseLimits,
  returnedErrors,
} from '@gqqql/execution/internal';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { createGraphQL } from '@gqqql/runtime';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { factors } from '../harness/property.mjs';

function deferredPromise() {
  let resolve;
  let reject;
  const promise = new Promise((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function normalize(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(normalize);
  const out = {};
  for (const key of Object.keys(value)) out[key] = normalize(value[key]);
  return out;
}

function errorCodes(result) {
  return (result.errors ?? []).map(e => e.extensions?.code ?? null);
}

function errorPaths(result) {
  return (result.errors ?? []).map(e => (e.path ? [...e.path] : null));
}

async function withoutUnhandledRejections(run) {
  const leaked = [];
  const listener = reason => leaked.push(reason);
  process.on('unhandledRejection', listener);
  try {
    const result = await run();
    await turn();
    assert.deepEqual(leaked, [], 'Unexpected unhandledRejection');
    return result;
  } finally {
    process.off('unhandledRejection', listener);
  }
}

function withVirtualClock(initialMs = 0) {
  let now = initialMs;
  const original = performance.now.bind(performance);
  performance.now = () => now;
  return {
    get() {
      return now;
    },
    set(ms) {
      now = ms;
    },
    restore() {
      performance.now = original;
    },
  };
}

export function engineDeepProperties({ property }) {
  waveMapBatchSignalAndLoaderReloadFuzz(property);
  warmCursorDispatchAndPlainRootFuzz(property);
  pendingColumnAndDirectAccessFuzz(property);
  asyncCursorDeadlineAndThenablesFuzz(property);
  requestValidationLimitsAndSubscriptionFuzz(property);
  orderResultsLeafArraysIntrospectionAndDepthFuzz(property);
}

function waveMapBatchSignalAndLoaderReloadFuzz(property) {
  const api = createGraphQL();
  const schema = api.schemaFromSDL(`
    interface Poly { id: Int! }
    type P0 implements Poly { id: Int! v0: String! }
    type P1 implements Poly { id: Int! v1: String! }
    type P2 implements Poly { id: Int! v2: String! }
    type P3 implements Poly { id: Int! v3: String! }
    type P4 implements Poly { id: Int! v4: String! }
    union AnyPoly = P0 | P1 | P2 | P3 | P4

    type Box {
      id: Int!
      guard: String!
      batched: String
      loaded: String
    }

    type Query {
      s0: Box
      s1: Box
      s2: Box
      s3: Box
      s4: Box
      s5: Box
      polys: [Poly!]!
      unions: [AnyPoly!]!
      rows: [Box!]!
      branchA: Box
      branchB: Box
      killRoot: String!
    }
  `);

  const waveQuery = api.parse(`{
    s0 { id }
    s1 { id }
    s2 { id }
    s3 { id }
    s4 { id }
    s5 { id }
    polys {
      id
      ... on P0 { v0 }
      ... on P1 { v1 }
      ... on P2 { v2 }
      ... on P3 { v3 }
      ... on P4 { v4 }
    }
    unions {
      ... on P0 { v0 }
      ... on P1 { v1 }
      ... on P2 { v2 }
      ... on P3 { v3 }
      ... on P4 { v4 }
    }
    rows { id guard batched }
  }`);
  assert.deepEqual(api.validate(schema, waveQuery), []);

  const loaderQuery = api.parse(`{
    branchA { id guard loaded }
    branchB { id loaded }
  }`);
  assert.deepEqual(api.validate(schema, loaderQuery), []);

  property({
    name: 'engine wave map promotion, batch signal matrix and loader eviction',
    states: ['waveMap', 'batchFault', 'batchSignals', 'loaderEvictReload', 'loaderEdge'],
    ...factors({
      signalMode: ['none', 'sharedOnly', 'rowOnly', 'both'],
      batchFault: [
        'ok',
        'okAsyncRows',
        'syncThrow',
        'batchReject',
        'wrongLength',
        'rowGetterThrow',
        'rowReject',
        'siblingCancelPartial',
        'siblingCancelAll',
      ],
      rowCount: [4, 36],
      loaderCase: [
        'evictAndReload',
        'syncThrowAfterDeadline',
        'mappedListRejected',
        'rootDeadMidLoop',
      ],
    }),
    draws: 28,
    async predicate({ signalMode, batchFault, rowCount, loaderCase }, observe) {
      await withoutUnhandledRejections(async () => {
        const sharedSignals = [];
        const rowSignals = [];
        const rowGates = [];
        const guardGates = [];
        const rows = Array.from({ length: rowCount }, (_, i) => {
          const g = deferredPromise();
          guardGates.push(g);
          return { id: i, guard: 'g' + i };
        });

        const plainResolvers = {
          'Box.guard': src => {
            if (batchFault === 'siblingCancelPartial' && src.id === 0) {
              return guardGates[0].promise;
            }
            if (batchFault === 'siblingCancelAll') {
              return guardGates[src.id].promise;
            }
            return src.guard;
          },
        };

        const batchResolvers = {
          'Box.batched': (field, parents) => {
            if (signalMode === 'sharedOnly' || signalMode === 'both') {
              sharedSignals.push(field.signal);
            }
            if (signalMode === 'rowOnly' || signalMode === 'both') {
              for (let i = 0; i < parents.length; i++) {
                rowSignals.push(field.signalAt(i));
              }
            }
            if (batchFault === 'syncThrow') {
              throw new Error('batch sync throw');
            }
            if (batchFault === 'batchReject') {
              return Promise.reject(new Error('batch reject'));
            }
            if (batchFault === 'wrongLength') {
              return Promise.resolve(['only-one']);
            }
            if (batchFault === 'rowGetterThrow') {
              const out = new Array(parents.length);
              for (let i = 0; i < parents.length; i++) {
                if (i === 1) {
                  Object.defineProperty(out, i, {
                    enumerable: true,
                    get() {
                      throw new Error('row getter boom');
                    },
                  });
                } else {
                  out[i] = 'b-' + parents[i].id;
                }
              }
              return out;
            }
            if (batchFault === 'rowReject') {
              return parents.map((p, i) =>
                i === 0 ? Promise.reject(new Error('row reject 0')) : Promise.resolve('b-' + p.id),
              );
            }
            if (
              batchFault === 'okAsyncRows' ||
              batchFault === 'siblingCancelPartial' ||
              batchFault === 'siblingCancelAll'
            ) {
              return parents.map(p => {
                const d = deferredPromise();
                rowGates.push({ id: p.id, gate: d });
                return d.promise;
              });
            }
            return parents.map(p => 'b-' + p.id);
          },
        };

        const root = {
          s0: { id: 10 },
          s1: { id: 11 },
          s2: { id: 12 },
          s3: { id: 13 },
          s4: { id: 14 },
          s5: { id: 15 },
          polys: [
            { __typename: 'P0', id: 0, v0: 'p0' },
            { __typename: 'P1', id: 1, v1: 'p1' },
            { __typename: 'P2', id: 2, v2: 'p2' },
            { __typename: 'P3', id: 3, v3: 'p3' },
            { __typename: 'P4', id: 4, v4: 'p4' },
          ],
          unions: [
            { __typename: 'P0', id: 5, v0: 'u0' },
            { __typename: 'P1', id: 6, v1: 'u1' },
            { __typename: 'P2', id: 7, v2: 'u2' },
            { __typename: 'P3', id: 8, v3: 'u3' },
            { __typename: 'P4', id: 9, v4: 'u4' },
          ],
          rows,
        };

        const runPromise = Promise.resolve(
          api.execute({
            schema,
            document: waveQuery,
            root,
            plainResolvers,
            batchResolvers,
          }),
        );

        if (batchFault === 'siblingCancelPartial') {
          await turn();
          guardGates[0].resolve(null);
          await turn();
          for (const entry of rowGates) entry.gate.resolve('late-' + entry.id);
        } else if (batchFault === 'siblingCancelAll') {
          await turn();
          for (const g of guardGates) g.resolve(null);
          await turn();
          for (const entry of rowGates) entry.gate.resolve('late-' + entry.id);
        } else if (batchFault === 'okAsyncRows') {
          await turn();
          for (let i = rowGates.length - 1; i >= 0; i--) {
            rowGates[i].gate.resolve('b-' + rowGates[i].id);
          }
        }

        const res = await runPromise;
        observe('waveMap', true);
        if (signalMode !== 'none') observe('batchSignals', signalMode);

        if (batchFault === 'ok' || batchFault === 'okAsyncRows') {
          assert.equal(res.errors, undefined, 'Expected no errors on ok wave/batch run');
          assert.equal(res.data.s0.id, 10);
          assert.equal(res.data.s5.id, 15);
          assert.equal(res.data.polys.length, 5);
          assert.equal(res.data.unions.length, 5);
          assert.equal(res.data.rows.length, rowCount);
          assert.equal(res.data.rows[0].batched, 'b-0');
          assert.equal(res.data.rows[rowCount - 1].batched, 'b-' + (rowCount - 1));
          for (const sig of sharedSignals) assert.equal(sig.aborted, false);
          for (const sig of rowSignals) assert.equal(sig.aborted, false);
        } else {
          observe('batchFault', batchFault);
          assert.ok(res.errors && res.errors.length >= 1, 'Expected batch fault error');
          if (batchFault === 'siblingCancelPartial' || batchFault === 'siblingCancelAll') {
            for (const sig of sharedSignals) assert.equal(sig.aborted, true);
            for (const sig of rowSignals) assert.equal(sig.aborted, true);
          }
        }

        if (loaderCase === 'evictAndReload') {
          let batchCalls = 0;
          const firstBatch = deferredPromise();
          const guardGate = deferredPromise();
          const bGate = deferredPromise();
          const batchSignals = [];
          const cachedLoader = createLoader({
            cache: true,
            batch: (keys, _ctx, signal) => {
              batchCalls++;
              batchSignals.push(signal);
              if (batchCalls === 1) return firstBatch.promise;
              return Promise.resolve(keys.map(k => 'reloaded-' + k));
            },
          });
          const p = Promise.resolve(
            api.execute({
              schema,
              document: loaderQuery,
              root: {
                branchA: { id: 1, guard: 'ok' },
                branchB: () => bGate.promise,
              },
              plainResolvers: {
                'Box.guard': src => (src.id === 1 ? guardGate.promise : src.guard),
                'Box.loaded': () => cachedLoader.load('shared-key'),
              },
            }),
          );
          await turn();
          assert.equal(batchCalls, 1);
          assert.equal(batchSignals[0].aborted, false);
          guardGate.resolve(null);
          await turn();
          assert.equal(batchSignals[0].aborted, true);
          bGate.resolve({ id: 2, guard: 'ok' });
          await turn();
          firstBatch.resolve(['stale-value']);
          const lres = await p;
          observe('loaderEvictReload', true);
          assert.equal(batchCalls, 2, 'Expected aborted cached loader slot to evict and reload');
          assert.equal(lres.data.branchA, null);
          assert.equal(lres.data.branchB.loaded, 'reloaded-shared-key');
        } else if (loaderCase === 'syncThrowAfterDeadline') {
          const clock = withVirtualClock(10);
          try {
            const throwingLoader = createLoader({
              cache: true,
              batch: () => {
                clock.set(100);
                throw new Error('sync loader boom after deadline');
              },
            });
            const lres = await execute({
              schema,
              document: loaderQuery,
              root: { branchA: { id: 1, guard: 'ok' }, branchB: { id: 2, guard: 'ok' } },
              plainResolvers: { 'Box.loaded': () => throwingLoader.load('k') },
              [operationDeadline]: 50,
            });
            observe('loaderEdge', loaderCase);
            assert.ok(errorCodes(lres).includes('OPERATION_TIMEOUT'));
          } finally {
            clock.restore();
          }
        } else if (loaderCase === 'mappedListRejected') {
          const badLoader = createLoader({
            cache: false,
            batch: () => {
              const rejected = Promise.reject(new Error('quiet mapped rejection'));
              return new MappedList([rejected], x => x);
            },
          });
          const lres = await execute({
            schema,
            document: loaderQuery,
            root: { branchA: { id: 1, guard: 'ok' }, branchB: { id: 2, guard: 'ok' } },
            plainResolvers: { 'Box.loaded': src => badLoader.load('k' + src.id) },
          });
          observe('loaderEdge', loaderCase);
          assert.ok(lres.errors && lres.errors.length >= 1);
          assert.match(lres.errors[0].message, /one result per key/);
        } else if (loaderCase === 'rootDeadMidLoop') {
          const controller = new AbortController();
          const raceLoader = createLoader({
            cache: true,
            batch: keys => {
              const arr = new Array(keys.length);
              Object.defineProperty(arr, 0, {
                enumerable: true,
                get() {
                  controller.abort(new Error('abort mid loader loop'));
                  return 'v0';
                },
              });
              arr[1] = Promise.reject(new Error('quiet second slot'));
              return arr;
            },
          });
          const lres = await execute({
            schema,
            document: loaderQuery,
            root: { branchA: { id: 1, guard: 'ok' }, branchB: { id: 2, guard: 'ok' } },
            signal: controller.signal,
            plainResolvers: { 'Box.loaded': src => raceLoader.load('k' + src.id) },
          });
          observe('loaderEdge', loaderCase);
          assert.equal(lres.data, null);
          assert.ok(lres.errors && lres.errors.length >= 1);
        }
      });
    },
  });
}

function warmCursorDispatchAndPlainRootFuzz(property) {
  const sdl = `
    scalar Tag
    type Leaf {
      val: String
      req: String!
      tag: Tag
    }
    type Step {
      id: Int!
      next: Step
      leaf: Leaf
      items: [Leaf!]!
      extra: String
    }
    type Query {
      ping: String
      reqPing: String!
      tagPing: Tag
      chain: Step
    }
  `;
  const plainApi = createGraphQL();
  const asyncApi = createGraphQL({ features: { incrementalDelivery: true } });
  const plainSchema = plainApi.schemaFromSDL(sdl);
  const asyncSchema = asyncApi.schemaFromSDL(sdl);

  const chainDoc = parse(`{
    chain {
      id
      next {
        id
        leaf { val tag }
        items { val }
        extra
      }
    }
  }`);
  const pingDoc = parse('{ ping }');
  const reqPingDoc = parse('{ reqPing }');
  const tagPingDoc = parse('{ tagPing }');

  property({
    name: 'engine warm cursor dispatch, queue handoff and bindPlainRoot',
    states: ['warmCursor', 'queueHandoff', 'plainRootSync', 'plainRootDeadline', 'defaultMethod'],
    ...factors({
      resolverKind: ['plain', 'rich', 'batch', 'method', 'defaultMethod'],
      chainOutcome: ['ok', 'nullableNull', 'customScalar', 'throw', 'asyncHandoff', 'nonNullFail'],
      rootKind: ['primitive', 'nullNullable', 'nullRequired', 'customScalar', 'promise', 'throw'],
      deadlineMode: [
        'none',
        'preExpiredNoSignal',
        'preExpiredWithSignal',
        'postResolverNoSignal',
        'postResolverWithSignal',
      ],
      useAsyncLists: [false, true],
    }),
    draws: 32,
    async predicate(
      { resolverKind, chainOutcome, rootKind, deadlineMode, useAsyncLists },
      observe,
    ) {
      const schema = useAsyncLists ? asyncSchema : plainSchema;
      const scalars = new Map([
        [
          'Tag',
          {
            coerceResult: v => 'tag:' + String(v),
            coerceInput: v => String(v),
          },
        ],
      ]);

      await withoutUnhandledRejections(async () => {
        const makeChainRoot = () => {
          const leafObj = {
            val: chainOutcome === 'nullableNull' ? null : 'leaf-v',
            req: chainOutcome === 'nonNullFail' ? null : 'leaf-r',
            tag: chainOutcome === 'customScalar' ? 't1' : 't0',
          };
          const inner = {
            id: 2,
            leaf: chainOutcome === 'nullableNull' ? null : leafObj,
            items: [{ val: 'i0', req: 'r0', tag: 'a' }, { val: 'i1', req: 'r1', tag: 'b' }],
            extra:
              chainOutcome === 'asyncHandoff'
                ? Promise.resolve('async-extra')
                : chainOutcome === 'throw'
                  ? () => {
                      throw new Error('method throw');
                    }
                  : 'sync-extra',
          };
          if (resolverKind === 'method' || resolverKind === 'defaultMethod') {
            return {
              chain: () => ({
                id: 1,
                next: () => inner,
              }),
            };
          }
          return { chain: { id: 1, next: inner } };
        };

        const chainReqBase = {
          schema,
          document: chainDoc,
          scalars,
        };
        if (resolverKind === 'plain') {
          chainReqBase.plainResolvers = {
            'Step.extra': s => {
              if (chainOutcome === 'throw') throw new Error('plain throw');
              return s.extra;
            },
          };
        } else if (resolverKind === 'rich') {
          chainReqBase.resolvers = {
            'Step.extra': (s, _a, _c, field) => {
              void field.signal;
              if (chainOutcome === 'throw') throw new Error('rich throw');
              return s.extra;
            },
          };
        } else if (resolverKind === 'batch') {
          chainReqBase.batchResolvers = {
            'Step.extra': (_field, parents) => {
              if (chainOutcome === 'throw') throw new Error('batch throw');
              return parents.map(s => s.extra);
            },
          };
        } else if (resolverKind === 'defaultMethod') {
          chainReqBase[defaultMethod] = (method, source, args, context, field) => {
            observe('defaultMethod', true);
            return method.call(source, args, context, field);
          };
        }

        let firstChain;
        let warmChain;
        for (let run = 0; run < 6; run++) {
          const res = await execute({ ...chainReqBase, root: makeChainRoot() });
          if (run === 0) firstChain = res;
          warmChain = res;
        }
        observe('warmCursor', resolverKind);
        if (chainOutcome === 'asyncHandoff') observe('queueHandoff', true);
        assert.deepEqual(normalize(warmChain.data), normalize(firstChain.data), 'Warm cursor parity');
        assert.equal(
          warmChain.errors?.length ?? 0,
          firstChain.errors?.length ?? 0,
          'Warm cursor error count parity',
        );

        const clock = withVirtualClock(0);
        try {
          let invoked = 0;
          const doc =
            rootKind === 'nullRequired'
              ? reqPingDoc
              : rootKind === 'customScalar'
                ? tagPingDoc
                : pingDoc;
          const coord =
            rootKind === 'nullRequired'
              ? 'Query.reqPing'
              : rootKind === 'customScalar'
                ? 'Query.tagPing'
                : 'Query.ping';
          const controller =
            deadlineMode === 'preExpiredWithSignal' || deadlineMode === 'postResolverWithSignal'
              ? new AbortController()
              : undefined;
          const deadline = deadlineMode === 'none' ? undefined : 50;
          if (deadlineMode === 'preExpiredNoSignal' || deadlineMode === 'preExpiredWithSignal') {
            clock.set(100);
          }

          const plainResolvers = {
            [coord]: () => {
              invoked++;
              if (
                deadlineMode === 'postResolverNoSignal' ||
                deadlineMode === 'postResolverWithSignal'
              ) {
                clock.set(100);
              }
              if (rootKind === 'nullNullable' || rootKind === 'nullRequired') return null;
              if (rootKind === 'customScalar') return 'ok-tag';
              if (rootKind === 'promise') return Promise.resolve('async-ok');
              if (rootKind === 'throw') throw new Error('root boom');
              return 'ok';
            },
          };

          const rootRes = await execute({
            schema,
            document: doc,
            plainResolvers,
            scalars,
            signal: controller?.signal,
            ...(deadline !== undefined ? { [operationDeadline]: deadline } : {}),
          });

          if (deadlineMode === 'preExpiredNoSignal' || deadlineMode === 'preExpiredWithSignal') {
            observe('plainRootDeadline', deadlineMode);
            if (deadlineMode === 'preExpiredWithSignal' || useAsyncLists) {
              assert.equal(
                invoked,
                0,
                `Resolver must not be invoked when pre-expired (${deadlineMode})`,
              );
            }
            assert.ok(errorCodes(rootRes).includes('OPERATION_TIMEOUT'));
          } else if (
            deadlineMode === 'postResolverNoSignal' ||
            deadlineMode === 'postResolverWithSignal'
          ) {
            observe('plainRootDeadline', deadlineMode);
            assert.equal(invoked, 1);
            assert.ok(
              errorCodes(rootRes).includes('OPERATION_TIMEOUT'),
              'Expected OPERATION_TIMEOUT after post-resolver deadline expiry',
            );
          } else {
            observe('plainRootSync', rootKind);
            assert.equal(invoked, 1);
            if (rootKind === 'nullRequired' || rootKind === 'throw') {
              assert.ok(rootRes.errors && rootRes.errors.length === 1);
            } else if (rootKind === 'nullNullable') {
              assert.deepEqual(normalize(rootRes), { data: { ping: null } });
            } else if (rootKind === 'customScalar') {
              assert.deepEqual(normalize(rootRes), { data: { tagPing: 'tag:ok-tag' } });
            } else if (rootKind === 'promise') {
              assert.deepEqual(normalize(rootRes), { data: { ping: 'async-ok' } });
            } else {
              assert.deepEqual(normalize(rootRes), { data: { ping: 'ok' } });
            }
          }
        } finally {
          clock.restore();
        }
      });
    },
  });
}

function pendingColumnAndDirectAccessFuzz(property) {
  const sdl = `
    scalar Custom
    type Child { name: String! }
    type Row {
      id: Int!
      slow: String
      guard: String!
      guard2: String!
      tag: Custom
      child: Child
    }
    type Query {
      rows: [Row]
    }
  `;
  const api = createGraphQL();
  const schema = api.schemaFromSDL(sdl);
  const colDoc = parse('{ rows { id slow guard guard2 } }');
  const directDoc = parse(`query($v: Int) {
    rows {
      id
      tag
      tag
      child { name }
    }
  }`);

  property({
    name: 'engine pending column cancellation and direct column access',
    states: ['pendingColumn', 'twoWaveSplit', 'directScalar', 'directObject', 'deadlineSkipCoerce'],
    ...factors({
      rowCount: [12, 68],
      cancelMode: ['none', 'partialRows', 'allRows', 'twoWaveCancel', 'rootAbort', 'deadlineMid'],
      directKind: ['shim', 'directBinder', 'plainBatchDeadline'],
      directFault: ['ok', 'signalAndPath', 'throwMid', 'nullRequired', 'deadlineBeforeCoerce'],
    }),
    draws: 28,
    async predicate({ rowCount, cancelMode, directKind, directFault }, observe) {
      await withoutUnhandledRejections(async () => {
        const clock = cancelMode === 'deadlineMid' ? withVirtualClock(0) : undefined;
        const controller = new AbortController();
        try {
          const slowGates = Array.from({ length: rowCount }, () => deferredPromise());
          const guardGates = Array.from({ length: rowCount }, () => deferredPromise());
          const guard2Gates = Array.from({ length: rowCount }, () => deferredPromise());
          const rows = Array.from({ length: rowCount }, (_, i) => ({ id: i }));

          const runP = Promise.resolve(
            execute({
              schema,
              document: colDoc,
              root: { rows },
              signal: cancelMode === 'rootAbort' ? controller.signal : undefined,
              ...(cancelMode === 'deadlineMid' ? { [operationDeadline]: 50 } : {}),
              plainResolvers: {
                'Row.slow': src => slowGates[src.id].promise,
                'Row.guard': src => guardGates[src.id].promise,
                'Row.guard2': src => guard2Gates[src.id].promise,
              },
            }),
          );

          await turn();
          if (cancelMode === 'partialRows') {
            for (let i = 0; i < rowCount; i++) {
              guardGates[i].resolve(i % 2 === 0 ? null : 'ok');
              guard2Gates[i].resolve('ok');
            }
            await turn();
            for (let i = 0; i < rowCount; i++) slowGates[i].resolve('s' + i);
          } else if (cancelMode === 'allRows') {
            for (let i = 0; i < rowCount; i++) {
              guardGates[i].resolve(null);
              guard2Gates[i].resolve('ok');
            }
            await turn();
            for (let i = 0; i < rowCount; i++) slowGates[i].resolve('s' + i);
          } else if (cancelMode === 'twoWaveCancel') {
            guardGates[0].resolve(null);
            for (let i = 1; i < rowCount; i++) guardGates[i].resolve('ok');
            await turn();
            guard2Gates[1].resolve(null);
            for (let i = 0; i < rowCount; i++) if (i !== 1) guard2Gates[i].resolve('ok');
            await turn();
            for (let i = 0; i < rowCount; i++) slowGates[i].resolve('s' + i);
            observe('twoWaveSplit', rowCount);
          } else if (cancelMode === 'rootAbort') {
            controller.abort(new Error('abort pending column'));
            await turn();
            for (let i = 0; i < rowCount; i++) {
              guardGates[i].resolve('ok');
              guard2Gates[i].resolve('ok');
              slowGates[i].resolve('s' + i);
            }
          } else if (cancelMode === 'deadlineMid') {
            clock.set(100);
            for (let i = 0; i < rowCount; i++) {
              guardGates[i].resolve('ok');
              guard2Gates[i].resolve('ok');
              slowGates[i].resolve('s' + i);
            }
          } else {
            for (let i = 0; i < rowCount; i++) {
              guardGates[i].resolve('ok');
              guard2Gates[i].resolve('ok');
              slowGates[i].resolve('s' + i);
            }
          }

          const colRes = await runP;
          observe('pendingColumn', cancelMode);
          if (cancelMode === 'none') {
            assert.equal(colRes.errors, undefined);
            assert.equal(colRes.data.rows.length, rowCount);
            assert.equal(colRes.data.rows[rowCount - 1].slow, 's' + (rowCount - 1));
          } else if (cancelMode === 'partialRows') {
            assert.equal(colRes.data.rows[0], null);
            assert.equal(colRes.data.rows[1].slow, 's1');
          } else if (cancelMode === 'allRows') {
            assert.ok(colRes.data.rows.every(r => r === null));
          } else if (cancelMode === 'twoWaveCancel') {
            assert.equal(colRes.data.rows[0], null);
            assert.equal(colRes.data.rows[1], null);
            assert.equal(colRes.data.rows[2].slow, 's2');
          } else if (cancelMode === 'rootAbort') {
            assert.equal(colRes.data, null);
            assert.ok(colRes.errors && colRes.errors.length >= 1);
          } else if (cancelMode === 'deadlineMid') {
            assert.ok(errorCodes(colRes).includes('OPERATION_TIMEOUT'));
          }
        } finally {
          clock?.restore();
        }

        const directRows = [
          { id: 0, tag: 'a', child: { name: 'c0' } },
          { id: 1, tag: 'b', child: { name: 'c1' } },
          { id: 2, tag: 'c', child: { name: 'c2' } },
        ];
        if (directKind === 'shim') {
          const shimSchema = shim.buildSchema(sdl);
          const customType = shimSchema.getType('Custom');
          let coerceCalls = 0;
          customType.serialize = v => {
            coerceCalls++;
            return 'S:' + String(v);
          };
          const rowFields = shimSchema.getType('Row').getFields();
          const seenPaths = [];
          rowFields.tag.resolve = (src, _args, _ctx, info) => {
            if (directFault === 'signalAndPath') {
              seenPaths.push(info.path.key);
              void info.getAbortSignal();
            }
            if (directFault === 'throwMid' && src.id === 1) throw new Error('shim scalar boom');
            return src.tag;
          };
          rowFields.child.resolve = (src, _args, _ctx, info) => {
            if (directFault === 'signalAndPath') {
              seenPaths.push(info.path.key);
              void info.getAbortSignal();
            }
            if (directFault === 'throwMid' && src.id === 2) throw new Error('shim obj boom');
            if (directFault === 'nullRequired' && src.id === 1) return { name: null };
            return src.child;
          };
          const shimRes = await shim.execute({
            schema: shimSchema,
            document: shim.parse('{ rows { id tag child { name } } }'),
            rootValue: { rows: directRows },
          });
          observe('directScalar', 'shim');
          observe('directObject', 'shim');
          if (
            directFault === 'ok' ||
            directFault === 'signalAndPath' ||
            directFault === 'deadlineBeforeCoerce'
          ) {
            assert.equal(shimRes.errors, undefined);
            assert.equal(shimRes.data.rows[0].tag, 'S:a');
            assert.equal(shimRes.data.rows[2].child.name, 'c2');
            assert.equal(coerceCalls, 3);
            if (directFault === 'signalAndPath') assert.ok(seenPaths.length >= 6);
          } else {
            assert.ok(shimRes.errors && shimRes.errors.length >= 1);
          }
        } else if (directKind === 'directBinder') {
          const dClock = directFault === 'deadlineBeforeCoerce' ? withVirtualClock(0) : undefined;
          const deadline =
            directFault === 'deadlineBeforeCoerce'
              ? new ExecutionDeadline(undefined, 50)
              : undefined;
          let coerceCalls = 0;
          try {
            const scalars = new Map([
              [
                'Custom',
                {
                  coerceResult: v => {
                    coerceCalls++;
                    return 'D:' + String(v);
                  },
                },
              ],
            ]);
            const accessorChecks = [];
            const res = await execute({
              schema,
              document: directDoc,
              variables: { v: 7 },
              root: { rows: directRows },
              scalars,
              ...(deadline
                ? { signal: deadline.signal, [operationDeadline]: deadline }
                : {}),
              resolvers: {
                'Row.tag': src => src.tag,
                'Row.child': src => src.child,
              },
              [directResolver]: {
                'Row.tag': (_ctx, accessor) => {
                  accessorChecks.push({
                    node: accessor.node.name,
                    merged: accessor.mergedNodes?.length ?? 0,
                    hasChildren: accessor.hasChildren,
                    vars: accessor.variables.v,
                  });
                  return (src, index) => {
                    if (directFault === 'signalAndPath') {
                      assert.equal(accessor.path(index)[0], 'rows');
                      const s1 = accessor.signal(index);
                      const s2 = accessor.signal(index);
                      assert.equal(s1, s2);
                    }
                    if (directFault === 'deadlineBeforeCoerce' && index === 1) {
                      dClock.set(100);
                      deadline.expire();
                    }
                    if (directFault === 'throwMid' && index === 1) {
                      throw new Error('direct scalar boom');
                    }
                    return src.tag;
                  };
                },
                'Row.child': (_ctx, accessor) => {
                  assert.equal(accessor.hasChildren, true);
                  return (src, index) => {
                    if (directFault === 'signalAndPath') {
                      assert.equal(accessor.path(index)[2], 'child');
                      void accessor.signal(index);
                    }
                    if (directFault === 'throwMid' && index === 2) {
                      throw new Error('direct obj boom');
                    }
                    if (directFault === 'nullRequired' && index === 1) return { name: null };
                    return src.child;
                  };
                },
              },
            });
            observe('directScalar', 'binder');
            observe('directObject', 'binder');
            assert.equal(accessorChecks[0].node, 'tag');
            assert.equal(accessorChecks[0].hasChildren, false);
            assert.equal(accessorChecks[0].vars, 7);
            if (directFault === 'deadlineBeforeCoerce') {
              observe('deadlineSkipCoerce', 'direct');
              assert.equal(coerceCalls, 1, 'coerceResult must be skipped after deadline expires');
              assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
            } else if (directFault === 'ok' || directFault === 'signalAndPath') {
              assert.equal(res.errors, undefined);
              assert.equal(res.data.rows[0].tag, 'D:a');
              assert.equal(coerceCalls, 3);
            } else {
              assert.ok(res.errors && res.errors.length >= 1);
            }
          } finally {
            deadline?.stop();
            dClock?.restore();
          }
        } else {
          const dClock = withVirtualClock(0);
          const deadline = new ExecutionDeadline(undefined, 50);
          let coerceCalls = 0;
          try {
            const res = await execute({
              schema,
              document: parse('{ rows { id tag } }'),
              root: { rows: directRows },
              signal: deadline.signal,
              [operationDeadline]: deadline,
              scalars: new Map([
                [
                  'Custom',
                  {
                    coerceResult: v => {
                      coerceCalls++;
                      return 'P:' + String(v);
                    },
                  },
                ],
              ]),
              plainResolvers: {
                'Row.tag': src => {
                  if (src.id === 1) {
                    dClock.set(100);
                    deadline.expire();
                  }
                  return src.tag;
                },
              },
            });
            observe('deadlineSkipCoerce', 'plain');
            assert.equal(coerceCalls, 1, 'completePlainScalarBatch must skip coerceResult after expiry');
            assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
          } finally {
            deadline.stop();
            dClock.restore();
          }
        }
      });
    },
  });
}

function asyncCursorDeadlineAndThenablesFuzz(property) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(`
    scalar Count
    type Item {
      id: Int!
      strict: String!
      label: String
    }
    type Query {
      items: [Item]
      strictItems: [Item!]
      nums: [Int]
      val: String
    }
  `);

  class SubPromise extends Promise {}

  property({
    name: 'engine async list cursor deadlines, non-native thenables and stream boundaries',
    states: ['cursorDeadline', 'strideDeadline', 'thenable', 'badNext', 'streamBoundary'],
    ...factors({
      cursorCase: [
        'pendingNextResolveAfterExpiry',
        'pendingNextRejectAfterExpiry',
        'syncStride1024',
        'streamArgCoercionDeadline',
      ],
      thenableCase: [
        'customSync',
        'customAsync',
        'customReject',
        'throwingThenGetter',
        'throwingThenCall',
        'subPromise',
        'throwingCtorPromise',
        'cyclicThenable',
        'nonObjectNext',
        'throwingDoneGetter',
        'throwingValueGetter',
      ],
      streamBoundaryFail: ['none', 'syncNullItem1', 'asyncNullItem1', 'deferredFailInItem1'],
    }),
    draws: 28,
    async predicate({ cursorCase, thenableCase, streamBoundaryFail }, observe) {
      await withoutUnhandledRejections(async () => {
        const clock = withVirtualClock(0);
        try {
          if (
            cursorCase === 'pendingNextResolveAfterExpiry' ||
            cursorCase === 'pendingNextRejectAfterExpiry'
          ) {
            const gate = deferredPromise();
            let closed = false;
            const deadline = new ExecutionDeadline(undefined, 50);
            try {
              const iterable = {
                [Symbol.asyncIterator]() {
                  let count = 0;
                  return {
                    next() {
                      if (count++ === 0) return Promise.resolve({ done: false, value: 1 });
                      return gate.promise;
                    },
                    return() {
                      closed = true;
                      return Promise.resolve({ done: true, value: undefined });
                    },
                  };
                },
              };
              const p = Promise.resolve(
                execute({
                  schema,
                  document: parse('{ nums }'),
                  root: { nums: iterable },
                  signal: deadline.signal,
                  [operationDeadline]: deadline,
                }),
              );
              await turn();
              clock.set(100);
              deadline.expire();
              await turn();
              if (cursorCase === 'pendingNextResolveAfterExpiry') {
                gate.resolve({ done: false, value: Promise.reject(new Error('quiet late step')) });
              } else {
                gate.reject(new Error('late next rejection'));
              }
              const res = await p;
              observe('cursorDeadline', cursorCase);
              assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
              assert.equal(closed, true, 'Async iterator must close on deadline expiry');
            } finally {
              deadline.stop();
            }
          } else if (cursorCase === 'syncStride1024') {
            let closed = false;
            let yielded = 0;
            const iterable = {
              [Symbol.iterator]() {
                return {
                  next() {
                    if (yielded >= 1100) return { done: true, value: undefined };
                    yielded++;
                    if (yielded === 1024) clock.set(100);
                    return { done: false, value: yielded };
                  },
                  return() {
                    closed = true;
                    return { done: true, value: undefined };
                  },
                };
              },
            };
            const res = await execute({
              schema,
              document: parse('{ nums }'),
              root: { nums: iterable },
              [operationDeadline]: 50,
            });
            observe('strideDeadline', true);
            assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
            assert.equal(closed, true);
            assert.ok(yielded <= 1025, 'Must stop at 1024 stride');
          } else if (cursorCase === 'streamArgCoercionDeadline') {
            const deadline = new ExecutionDeadline(undefined, 50);
            try {
              const streamDoc = parse('{ items @stream(initialCount: 1) { id } }');
              clock.set(100);
              deadline.expire();
              const out = await executeIncrementally({
                schema,
                document: streamDoc,
                root: { items: [{ id: 1 }, { id: 2 }] },
                signal: deadline.signal,
                [operationDeadline]: deadline,
              });
              const frames = [];
              if (Symbol.asyncIterator in out) {
                for await (const frame of out) frames.push(frame);
              } else {
                frames.push(out);
              }
              observe('cursorDeadline', cursorCase);
              const allErrors = frames.flatMap(f => [
                ...(f.errors ?? []),
                ...(f.completed ?? []).flatMap(c => c.errors ?? []),
              ]);
              assert.ok(allErrors.some(e => e.extensions?.code === 'OPERATION_TIMEOUT'));
            } finally {
              deadline.stop();
            }
          }
        } finally {
          clock.restore();
        }

        if (
          thenableCase === 'nonObjectNext' ||
          thenableCase === 'throwingDoneGetter' ||
          thenableCase === 'throwingValueGetter'
        ) {
          const iter = {
            [Symbol.asyncIterator]() {
              return {
                next() {
                  if (thenableCase === 'nonObjectNext') return Promise.resolve(42);
                  if (thenableCase === 'throwingDoneGetter') {
                    const obj = { value: Promise.reject(new Error('quiet bad done')) };
                    Object.defineProperty(obj, 'done', {
                      get() {
                        throw new Error('done getter boom');
                      },
                    });
                    return Promise.resolve(obj);
                  }
                  const obj = { done: false };
                  Object.defineProperty(obj, 'value', {
                    get() {
                      throw new Error('value getter boom');
                    },
                  });
                  return Promise.resolve(obj);
                },
              };
            },
          };
          const res = await execute({
            schema,
            document: parse('{ nums }'),
            root: { nums: iter },
          });
          observe('badNext', thenableCase);
          assert.ok(res.errors && res.errors.length >= 1);
        } else {
          let val;
          if (thenableCase === 'customSync') {
            val = {
              then(res) {
                res('from-custom-sync');
              },
            };
          } else if (thenableCase === 'customAsync') {
            val = {
              then(res) {
                queueMicrotask(() => res({ then: r => r('from-nested-thenable') }));
              },
            };
          } else if (thenableCase === 'customReject') {
            val = {
              then(_res, rej) {
                rej(new Error('custom reject'));
                rej(new Error('second ignored reject'));
              },
            };
          } else if (thenableCase === 'throwingThenGetter') {
            val = {};
            Object.defineProperty(val, 'then', {
              get() {
                throw new Error('then getter boom');
              },
            });
          } else if (thenableCase === 'throwingThenCall') {
            val = {
              then() {
                throw new Error('then call boom');
              },
            };
          } else if (thenableCase === 'subPromise') {
            val = SubPromise.resolve('from-sub-promise');
          } else if (thenableCase === 'throwingCtorPromise') {
            val = Promise.resolve('ok');
            Object.defineProperty(val, 'constructor', {
              get() {
                throw new Error('ctor getter boom');
              },
            });
          } else if (thenableCase === 'cyclicThenable') {
            const cyclic = {};
            cyclic.then = res => res(cyclic);
            val = cyclic;
          }
          const iterRes = await execute({
            schema,
            document: parse('{ nums }'),
            root: {
              nums: {
                [Symbol.asyncIterator]() {
                  let sent = false;
                  return {
                    next() {
                      if (sent) return Promise.resolve({ done: true, value: undefined });
                      sent = true;
                      if (
                        thenableCase === 'customSync' ||
                        thenableCase === 'customAsync' ||
                        thenableCase === 'subPromise'
                      ) {
                        const step = { done: false, value: 7 };
                        return thenableCase === 'subPromise'
                          ? SubPromise.resolve(step)
                          : { then: r => r(step) };
                      }
                      return val;
                    },
                  };
                },
              },
            },
          });
          const fieldRes =
            thenableCase === 'cyclicThenable'
              ? iterRes
              : await execute({
                  schema,
                  document: parse('{ val }'),
                  root: { val },
                });
          observe('thenable', thenableCase);
          if (
            thenableCase === 'customSync' ||
            thenableCase === 'customAsync' ||
            thenableCase === 'subPromise'
          ) {
            assert.equal(iterRes.errors, undefined);
            assert.deepEqual(normalize(iterRes.data), { nums: [7] });
            assert.equal(fieldRes.errors, undefined);
            assert.ok(typeof fieldRes.data.val === 'string');
          } else {
            assert.ok(iterRes.errors && iterRes.errors.length >= 1);
            assert.ok(fieldRes.errors && fieldRes.errors.length >= 1);
          }
        }

        const streamDoc = parse(`{
          strictItems @stream(initialCount: 1, label: "s") {
            id
            ... @defer(label: "d") { strict }
          }
        }`);
        let closed = false;
        const asyncSource = {
          [Symbol.asyncIterator]() {
            let idx = 0;
            const list = [
              { id: 0, strict: 's0' },
              streamBoundaryFail === 'syncNullItem1'
                ? null
                : streamBoundaryFail === 'asyncNullItem1'
                  ? Promise.resolve(null)
                  : streamBoundaryFail === 'deferredFailInItem1'
                    ? { id: 1, strict: Promise.resolve(null) }
                    : { id: 1, strict: 's1' },
              { id: 2, strict: 's2' },
            ];
            return {
              async next() {
                if (idx >= list.length) {
                  closed = true;
                  return { done: true, value: undefined };
                }
                return { done: false, value: list[idx++] };
              },
              async return() {
                closed = true;
                return { done: true, value: undefined };
              },
            };
          },
        };
        const stream = await executeIncrementally({
          schema,
          document: streamDoc,
          root: { strictItems: asyncSource },
        });
        const frames = [];
        if (Symbol.asyncIterator in stream) {
          for await (const frame of stream) frames.push(frame);
        } else {
          frames.push(stream);
        }
        observe('streamBoundary', streamBoundaryFail);
        assert.equal(closed, true, 'Stream source must close');
        const last = frames[frames.length - 1];
        assert.equal(last.hasNext, false);
        const allErrors = frames.flatMap(f => [
          ...(f.errors ?? []),
          ...(f.completed ?? []).flatMap(c => c.errors ?? []),
        ]);
        if (streamBoundaryFail === 'none') {
          assert.equal(allErrors.length, 0);
        } else {
          assert.ok(allErrors.length >= 1, 'Expected stream boundary failure error');
        }
      });
    },
  });
}

function requestValidationLimitsAndSubscriptionFuzz(property) {
  const sdl = `
    scalar Gate
    type Event {
      id: Int!
      echo(n: Int!): Int
      gated(g: Gate): String
    }
    type Query {
      a: String
      b: String
      echo(n: Int!): Int
      gated(g: Gate): String
    }
    type Subscription {
      tick(g: Gate): Event
      other: Event
    }
  `;
  const schema = profileSchemaFromSDL(
    parseSchema(sdl),
    resolveFeatures({ [fragmentArgumentsOption]: true, incrementalDelivery: true }),
  );

  property({
    name: 'engine request validation, maxFieldErrors and subscription lifecycle',
    states: ['invalidMaxErrors', 'maxFieldErrors', 'validation', 'opMismatch', 'subscription'],
    ...factors({
      badMax: ['zero', 'neg', 'frac', 'nan'],
      errorSource: ['fail', 'failRecord', 'failCollection'],
      validationCase: ['invalidDoc', 'nonExecutableDef', 'scalarAbort', 'scalarDeadline'],
      subCase: [
        'fragmentArgs',
        'fallbackSubscribe',
        'defaultField',
        'validateError',
        'zeroRootFields',
        'twoRootFields',
        'metaRootField',
        'collectAbort',
        'collectTimeout',
        'postArgDeadline',
        'nonIterableSource',
        'returnedErrorSource',
      ],
    }),
    draws: 28,
    async predicate({ badMax, errorSource, validationCase, subCase }, observe) {
      const badMaxValue = { zero: 0, neg: -1, frac: 1.5, nan: Number.NaN }[badMax];
      await withoutUnhandledRejections(async () => {
        const simpleDoc = parse('{ a }');
        assert.throws(
          () => execute({ schema, document: simpleDoc, maxFieldErrors: badMaxValue }),
          RangeError,
        );
        assert.throws(
          () => executeIncrementally({ schema, document: simpleDoc, maxFieldErrors: badMaxValue }),
          RangeError,
        );
        assert.throws(
          () =>
            subscribe({
              schema,
              document: parse('subscription { tick { id } }'),
              maxFieldErrors: badMaxValue,
            }),
          RangeError,
        );
        observe('invalidMaxErrors', String(badMax));

        if (errorSource === 'fail') {
          const res = await execute({
            schema,
            document: parse('{ a b }'),
            maxFieldErrors: 1,
            plainResolvers: {
              'Query.a': () => {
                throw new Error('err-a');
              },
              'Query.b': () => {
                throw new Error('err-b');
              },
            },
          });
          assert.equal(res.data, null);
          assert.ok(errorCodes(res).includes('OPERATION_LIMIT_EXCEEDED'));
        } else if (errorSource === 'failRecord') {
          const res = await execute({
            schema,
            document: parse('query($x: Int) { f1: echo(n: $x) f2: echo(n: $x) }'),
            variables: { x: null },
            maxFieldErrors: 1,
          });
          assert.equal(res.data, null);
          assert.ok(errorCodes(res).includes('OPERATION_LIMIT_EXCEEDED'));
        } else {
          const fragDoc = parseWithFragmentArguments(`
            query($x: Int) {
              ...F1(n: $x)
              ...F2(n: $x)
            }
            fragment F1($n: Int!) on Query { a }
            fragment F2($n: Int!) on Query { b }
          `);
          const res = await execute({
            schema,
            document: fragDoc,
            variables: { x: null },
            maxFieldErrors: 1,
          });
          assert.ok(res.errors && res.errors.length >= 1);
        }
        observe('maxFieldErrors', errorSource);

        if (validationCase === 'invalidDoc') {
          const res = await execute({
            schema,
            document: parse('{ unknownField }'),
            validate: { maxErrors: 1 },
          });
          assert.equal(res.data, undefined);
          assert.equal(res.errors.length, 1);
        } else if (validationCase === 'nonExecutableDef') {
          const mixed = {
            ...parse('{ a }'),
            definitions: [...parse('{ a }').definitions, ...parseSchema('type Extra { x: Int }').definitions],
          };
          const res = await execute({ schema, document: mixed });
          assert.ok(res.errors && res.errors.length === 1);
          assert.match(res.errors[0].message, /only executable definitions/);
        } else if (validationCase === 'scalarAbort') {
          const controller = new AbortController();
          const res = await execute({
            schema,
            document: parse('{ gated(g: "x") }'),
            validate: true,
            signal: controller.signal,
            scalars: new Map([
              [
                'Gate',
                {
                  coerceLiteral: () => {
                    controller.abort(new Error('abort in scalar validate'));
                    return 'x';
                  },
                },
              ],
            ]),
          });
          assert.equal(res.data, null);
          assert.match(res.errors[0].message, /aborted/i);
        } else {
          const clock = withVirtualClock(0);
          try {
            let caught;
            try {
              await execute({
                schema,
                document: parse('{ gated(g: "x") }'),
                validate: true,
                [operationDeadline]: 50,
                scalars: new Map([
                  [
                    'Gate',
                    {
                      coerceLiteral: () => {
                        clock.set(100);
                        return 'x';
                      },
                    },
                  ],
                ]),
              });
            } catch (err) {
              caught = err;
            }
            assert.equal(caught, inputDeadlineExceeded);
          } finally {
            clock.restore();
          }
        }
        observe('validation', validationCase);

        const subToExec = await execute({
          schema,
          document: parse('subscription { tick { id } }'),
        });
        assert.match(subToExec.errors[0].message, /subscribe\(\)/);
        const subToInc = await executeIncrementally({
          schema,
          document: parse('subscription { tick { id } }'),
          validate: false,
        });
        assert.match(subToInc.errors[0].message, /subscribe\(\)/);
        const queryToSub = await subscribe({
          schema,
          document: parse('{ a }'),
        });
        assert.match(queryToSub.errors[0].message, /Expected a subscription/);
        observe('opMismatch', true);

        async function* twoEvents() {
          yield { tick: { id: 1 } };
          yield { tick: { id: 2 } };
        }
        if (subCase === 'fragmentArgs') {
          const doc = parseWithFragmentArguments(`
            subscription {
              tick { ...E(v: 10) }
            }
            fragment E($v: Int!) on Event {
              id
              echo(n: $v)
            }
          `);
          const stream = await subscribe({
            schema,
            document: doc,
            subscribeResolvers: { 'Subscription.tick': () => twoEvents() },
            plainResolvers: { 'Event.echo': (src, args) => src.id + args.n },
          });
          const events = [];
          for await (const ev of stream) events.push(normalize(ev));
          assert.deepEqual(events, [
            { data: { tick: { id: 1, echo: 11 } } },
            { data: { tick: { id: 2, echo: 12 } } },
          ]);
        } else if (subCase === 'fallbackSubscribe') {
          const stream = await subscribe({
            schema,
            document: parse('subscription { tick { id } }'),
            fallbackSubscribeResolver: () => twoEvents(),
          });
          const events = [];
          for await (const ev of stream) events.push(normalize(ev));
          assert.equal(events.length, 2);
          assert.equal(events[1].data.tick.id, 2);
        } else if (subCase === 'defaultField') {
          const stream = await subscribe({
            schema,
            document: parse('subscription { tick { id } }'),
            root: { tick: () => twoEvents() },
          });
          const events = [];
          for await (const ev of stream) events.push(normalize(ev));
          assert.equal(events.length, 2);
        } else if (subCase === 'validateError') {
          const res = await subscribe({
            schema,
            document: parse('subscription { nope }'),
            validate: true,
          });
          assert.ok('errors' in res && res.errors.length >= 1);
        } else if (subCase === 'zeroRootFields') {
          const res = await subscribe({
            schema,
            document: parse('subscription { tick @skip(if: true) { id } }'),
          });
          assert.match(res.errors[0].message, /exactly one non-meta root field/);
        } else if (subCase === 'twoRootFields') {
          const res = await subscribe({
            schema,
            document: parse('subscription { tick { id } other { id } }'),
          });
          assert.match(res.errors[0].message, /exactly one non-meta root field/);
        } else if (subCase === 'metaRootField') {
          const res = await subscribe({
            schema,
            document: parse('subscription { __typename }'),
          });
          assert.match(res.errors[0].message, /exactly one non-meta root field/);
        } else if (subCase === 'collectAbort') {
          const controller = new AbortController();
          controller.abort(new Error('sub abort'));
          const res = await subscribe({
            schema,
            document: parse('subscription { tick { id } }'),
            signal: controller.signal,
          });
          assert.match(res.errors[0].message, /aborted/i);
        } else if (subCase === 'collectTimeout') {
          const clock = withVirtualClock(100);
          try {
            const res = await subscribe({
              schema,
              document: parse('subscription { tick { id } }'),
              [operationDeadline]: 50,
            });
            assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
          } finally {
            clock.restore();
          }
        } else if (subCase === 'postArgDeadline') {
          const clock = withVirtualClock(0);
          let subInvoked = 0;
          try {
            const res = await subscribe({
              schema,
              document: parse('subscription { tick(g: "go") { id } }'),
              [operationDeadline]: 50,
              scalars: new Map([
                [
                  'Gate',
                  {
                    coerceLiteral: () => {
                      clock.set(100);
                      return 'go';
                    },
                  },
                ],
              ]),
              subscribeResolvers: {
                'Subscription.tick': () => {
                  subInvoked++;
                  return twoEvents();
                },
              },
            });
            assert.equal(subInvoked, 0, 'subscribeResolver must NOT run after post-arg deadline');
            assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
          } finally {
            clock.restore();
          }
        } else if (subCase === 'nonIterableSource') {
          const res = await subscribe({
            schema,
            document: parse('subscription { tick { id } }'),
            subscribeResolvers: { 'Subscription.tick': () => 123 },
          });
          assert.match(res.errors[0].message, /async iterable/i);
        } else if (subCase === 'returnedErrorSource') {
          const res = await subscribe({
            schema,
            document: parse('subscription { tick { id } }'),
            [returnedErrors]: true,
            subscribeResolvers: { 'Subscription.tick': () => new Error('sub source err') },
          });
          assert.equal(res.errors[0].message, 'sub source err');
        }
        observe('subscription', subCase);
      });
    },
  });
}

function orderResultsLeafArraysIntrospectionAndDepthFuzz(property) {
  const api = createGraphQL();
  const schema = api.schemaFromSDL(`
    scalar ObjScalar
    enum Color { RED GREEN BLUE }
    type Node {
      id: Int!
      name: String! @deprecated(reason: "old")
      next: Node
    }
    type Query {
      ints: [Int!]
      enums: [Color!]
      objs: [ObjScalar!]
      oneObj: ObjScalar
      badLazy: String
      nodes: [Node!]
    }
  `);
  const lazyTag = Symbol.for('@gqqql/execution/v1/lazy-value');
  const loaderTag = Symbol.for('@gqqql/execution/v1/loader');
  const lazySelect = Symbol.for('@gqqql/execution/v1/lazy-select');

  property({
    name: 'engine orderResults, leaf arrays, enum errors, __type and timed depth projections',
    states: ['orderResults', 'validateLazy', 'leafArrays', 'introspection', 'depthLimits'],
    ...factors({
      orderMode: ['plain', 'cacheKey', 'duplicate', 'customMissing', 'sparseKeys'],
      badLazyKind: [
        'badTag',
        'missingKey',
        'badLoaderNull',
        'badLoaderObj',
        'badLoaderConfig',
        'badSelect',
      ],
      leafCase: [
        'intFailMid',
        'enumNonString',
        'enumBadString',
        'objectScalar',
        'leafArrayDeadline',
      ],
      nodeBudget: [2, 5, 50],
      depthDeadline: [false, true],
    }),
    draws: 28,
    async predicate({ orderMode, badLazyKind, leafCase, nodeBudget, depthDeadline }, observe) {
      await withoutUnhandledRejections(async () => {
        if (orderMode === 'plain') {
          const rows = [
            { id: 'b', v: 2 },
            { id: 'extra', v: 99 },
            { id: 'a', v: 1 },
          ];
          const out = orderResults(['a', 'missing', 'b'], rows, r => r.id);
          assert.deepEqual(out[0], { id: 'a', v: 1 });
          assert.equal(typeof out[1], 'object');
          assert.deepEqual(out[2], { id: 'b', v: 2 });
        } else if (orderMode === 'cacheKey') {
          const rows = [{ id: 'A', v: 1 }, { id: 'B', v: 2 }];
          const out = orderResults(['a', 'b'], rows, r => r.id, {
            cacheKey: k => k.toLowerCase(),
          });
          assert.deepEqual(out, [{ id: 'A', v: 1 }, { id: 'B', v: 2 }]);
        } else if (orderMode === 'duplicate') {
          assert.throws(
            () =>
              orderResults(
                ['a'],
                [{ id: 'a', v: 1 }, { id: 'a', v: 2 }],
                r => r.id,
              ),
            /Duplicate result key/,
          );
        } else if (orderMode === 'customMissing') {
          const out = orderResults(['a', 'b'], [{ id: 'a', v: 1 }], r => r.id, {
            missing: () => null,
          });
          assert.deepEqual(out, [{ id: 'a', v: 1 }, null]);
        } else {
          const keys = new Array(3);
          keys[0] = 'a';
          keys[2] = 'b';
          const out = orderResults(keys, [{ id: 'b', v: 2 }, { id: 'a', v: 1 }], r => r.id);
          assert.deepEqual(out[0], { id: 'a', v: 1 });
          assert.equal(1 in out, false);
          assert.deepEqual(out[2], { id: 'b', v: 2 });
        }
        observe('orderResults', orderMode);

        let crafted;
        if (badLazyKind === 'badTag') {
          crafted = { [lazyTag]: false, loader: () => [], key: 1 };
        } else if (badLazyKind === 'missingKey') {
          crafted = { [lazyTag]: true, loader: () => [] };
        } else if (badLazyKind === 'badLoaderNull') {
          crafted = { [lazyTag]: true, loader: null, key: 1 };
        } else if (badLazyKind === 'badLoaderObj') {
          crafted = { [lazyTag]: true, loader: { batch: () => [] }, key: 1 };
        } else if (badLazyKind === 'badLoaderConfig') {
          crafted = {
            [lazyTag]: true,
            loader: { [loaderTag]: { cache: 'nope' }, batch: () => [], load: () => {} },
            key: 1,
          };
        } else {
          crafted = { [lazyTag]: true, loader: () => [], key: 1, [lazySelect]: 123 };
        }
        const lazyRes = await execute({
          schema,
          document: parse('{ badLazy }'),
          root: { badLazy: crafted },
        });
        assert.ok(lazyRes.errors && lazyRes.errors.length === 1);
        assert.match(lazyRes.errors[0].message, /Invalid/);
        observe('validateLazy', badLazyKind);

        const clock = leafCase === 'leafArrayDeadline' ? withVirtualClock(0) : undefined;
        try {
          let coerceCount = 0;
          const objScalars = new Map([
            [
              'ObjScalar',
              {
                coerceResult: v => {
                  coerceCount++;
                  if (leafCase === 'leafArrayDeadline' && coerceCount === 2) clock.set(100);
                  return typeof v === 'object' && v !== null ? 'obj:' + v.k : 'val:' + String(v);
                },
              },
            ],
          ]);
          if (leafCase === 'intFailMid') {
            const r = await execute({
              schema,
              document: parse('{ ints }'),
              root: { ints: [1, 2, null, 4] },
            });
            assert.equal(r.data.ints, null);
            assert.deepEqual(errorPaths(r), [['ints', 2]]);
          } else if (leafCase === 'enumNonString') {
            const r = await execute({
              schema,
              document: parse('{ enums }'),
              root: { enums: ['RED', 123, 'BLUE'] },
            });
            assert.equal(r.data.enums, null);
            assert.deepEqual(errorPaths(r), [['enums', 1]]);
          } else if (leafCase === 'enumBadString') {
            const r = await execute({
              schema,
              document: parse('{ enums }'),
              root: { enums: ['RED', 'PURPLE'] },
            });
            assert.equal(r.data.enums, null);
            assert.deepEqual(errorPaths(r), [['enums', 1]]);
          } else if (leafCase === 'objectScalar') {
            const r = await execute({
              schema,
              document: parse('{ objs oneObj }'),
              root: { objs: [{ k: 'x' }, 'raw'], oneObj: { k: 'single' } },
              scalars: objScalars,
            });
            assert.equal(r.errors, undefined);
            assert.deepEqual(normalize(r.data), {
              objs: ['obj:x', 'val:raw'],
              oneObj: 'obj:single',
            });
          } else {
            const deadline = new ExecutionDeadline(undefined, 50);
            try {
              const r = await execute({
                schema,
                document: parse('{ objs }'),
                root: { objs: ['a', 'b', 'c', 'd'] },
                scalars: new Map([
                  [
                    'ObjScalar',
                    {
                      coerceResult: v => {
                        if (v === 'b') {
                          clock.set(100);
                          deadline.expire();
                        }
                        return String(v);
                      },
                    },
                  ],
                ]),
                signal: deadline.signal,
                [operationDeadline]: deadline,
              });
              assert.ok(errorCodes(r).includes('OPERATION_TIMEOUT'));
            } finally {
              deadline.stop();
            }
          }
          observe('leafArrays', leafCase);
        } finally {
          clock?.restore();
        }

        const introDoc = parse(`{
          found: __type(name: "Node") {
            name
            kind
            fields(includeDeprecated: true) { name isDeprecated }
          }
          missing: __type(name: "DoesNotExist") { name }
        }`);
        const introCold = await execute({ schema, document: introDoc });
        const introWarm = await execute({ schema, document: introDoc });
        assert.equal(introCold.errors, undefined);
        assert.deepEqual(normalize(introWarm.data), normalize(introCold.data));
        assert.equal(introCold.data.found.name, 'Node');
        assert.equal(introCold.data.found.fields.some(f => f.isDeprecated), true);
        assert.equal(introCold.data.missing, null);
        observe('introspection', true);

        const depthClock = depthDeadline ? withVirtualClock(0) : undefined;
        try {
          const depthDoc = parse('{ nodes { id next { id next { id } } } }');
          const depthRoot = {
            nodes: [
              { id: 1, next: { id: 10, next: { id: 100 } } },
              { id: 2, next: { id: 20, next: { id: 200 } } },
            ],
          };
          const res = await execute({
            schema,
            document: depthDoc,
            root: depthRoot,
            [responseLimits]: { total: nodeBudget, ordinary: Infinity, introspection: Infinity },
            ...(depthDeadline ? { [operationDeadline]: 50 } : {}),
            plainResolvers: {
              'Node.next': src => {
                if (depthDeadline && src.id === 10) depthClock.set(100);
                return src.next;
              },
            },
          });
          observe('depthLimits', `${nodeBudget}:${depthDeadline}`);
          if (nodeBudget <= 5) {
            assert.equal(res.data, null);
            assert.ok(errorCodes(res).includes('OPERATION_LIMIT_EXCEEDED'));
          } else if (depthDeadline) {
            assert.ok(errorCodes(res).includes('OPERATION_TIMEOUT'));
          } else {
            assert.equal(res.errors, undefined);
            assert.equal(res.data.nodes[1].next.next.id, 200);
          }
        } finally {
          depthClock?.restore();
        }
      });
    },
  });
}
