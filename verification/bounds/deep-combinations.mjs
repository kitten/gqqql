// @ref LLP 0009#executor
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { vi } from 'vitest';
import { createLoader } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { createGraphQL } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { factors } from '../harness/property.mjs';
import { byNextTurn, closeQuietly, pending } from './execution-turn.mjs';
import { post } from './runtime-fetch.mjs';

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

export function deepCombinationProperties({ property }) {
  deepBreadthWaveProperty(property);
  overflowDepthHeapProperty(property);
  incrementalSchedulingProperty(property);
  richFieldPolicyProperty(property);
  schemaExtensionValueProperty(property);
}

// @ref LLP 0009#executor
// @ref LLP 0018#execution-and-delivery
function deepBreadthWaveProperty(property) {
  const api = createGraphQL();
  const sdls = [false, true].map(
    required => `
      type Query { root: Node }
      type Node {
        id: Int!
        tag: String${required ? '!' : ''}
        next: Node
        kids: [Node]
      }
    `,
  );
  const schemas = sdls.map(sdl => api.schemaFromSDL(sdl));

  property({
    name: 'deep breadth wave and limit matrix',
    states: ['completed', 'bubbled', 'limit', 'timeout', 'aborted'],
    ...factors({
      depth: [4, 18, 28],
      branching: ['chain', 'list', 'nestedList'],
      resolver: ['plain', 'asyncStaggered', 'batch', 'loader'],
      fault: ['none', 'leafNull', 'leafThrow', 'maxNodes', 'maxFieldErrors', 'deadline', 'abort'],
      required: [false, true],
      route: ['native', 'decoded'],
    }),
    draws: 48,
    async predicate({ depth, branching, resolver, fault, required, route }, observe) {
      const schema = schemas[Number(required)];
      function buildSelection(d) {
        if (d <= 0) return 'id tag';
        const child = branching === 'chain' ? 'next' : 'kids';
        return `id tag ${child} { ${buildSelection(d - 1)} }`;
      }
      const query = `{ root { ${buildSelection(depth)} } }`;
      const document = api.parse(query);

      const failDepth = Math.floor(depth / 2);
      const cause = new Error('deep fault');
      const controller = new AbortController();
      const clock = fault === 'deadline' ? vi.spyOn(performance, 'now').mockReturnValue(0) : undefined;

      function makeTree(d, id = 0) {
        const node = { id, depth: d };
        if (d < depth) {
          if (branching === 'chain') {
            node.next = makeTree(d + 1, id + 1);
          } else if (branching === 'list') {
            node.kids = d === 0 ? [makeTree(d + 1, 1), makeTree(d + 1, 100)] : [makeTree(d + 1, id + 1)];
          } else {
            node.kids =
              d % 7 === 0
                ? [makeTree(d + 1, id + 1), null, makeTree(d + 1, id + 50)]
                : [makeTree(d + 1, id + 1)];
          }
        }
        return node;
      }

      const root = { root: makeTree(0, 0) };
      let tagReads = 0;

      function resolveTag(node) {
        tagReads++;
        if (fault === 'deadline' && node.depth === failDepth) {
          clock.mockReturnValue(50);
          return 'late-' + node.id;
        }
        if (fault === 'abort' && node.depth === failDepth) {
          controller.abort('stop-deep');
          return 'aborted-' + node.id;
        }
        if (node.depth === failDepth) {
          if (fault === 'leafNull') return null;
          if (fault === 'leafThrow') throw cause;
        }
        if (fault === 'maxFieldErrors') {
          return 12345;
        }
        const value = 'n-' + node.id;
        if (resolver === 'asyncStaggered') {
          return node.depth % 2 === 0
            ? new Promise(resolve => queueMicrotask(() => resolve(value)))
            : Promise.resolve(value);
        }
        return value;
      }

      const loader = createLoader({
        cache: true,
        cacheKey: n => n.id,
        batch: nodes =>
          nodes.map(node => {
            try {
              return resolveTag(node);
            } catch (e) {
              return e;
            }
          }),
      });

      const security = {
        maskErrors: false,
        limits: {
          maxDepth: 64,
          maxListDepth: 64,
          maxNestedListExpansion: Infinity,
          maxSyntaxNesting: 128,
          maxTokens: 4096,
          maxSelfReferences: 64,
          maxOperationCost: Infinity,
          maxExpandedSelections: 4096,
          maxResponseNodes: fault === 'maxNodes' ? 12 : 4096,
          maxFieldErrors: fault === 'maxFieldErrors' ? 2 : 100,
        },
        ...(fault === 'deadline' ? { deadlines: { queryMs: 10 } } : {}),
      };

      const options = {
        schema,
        root,
        security,
        ...(resolver === 'batch'
          ? {
              batchResolvers: {
                'Node.tag': (_, parents) =>
                  parents.map(p => {
                    try {
                      return resolveTag(p);
                    } catch (e) {
                      return Promise.reject(e);
                    }
                  }),
              },
            }
          : resolver === 'loader'
            ? { plainResolvers: { 'Node.tag': node => loader.load(node) } }
            : { plainResolvers: { 'Node.tag': resolveTag } }),
      };

      try {
        const result = await withoutUnhandledRejections(async () => {
          if (route === 'decoded' || fault === 'deadline' || fault === 'maxNodes' || fault === 'maxFieldErrors') {
            const runner = api.createRunner(options);
            const outcome = await byNextTurn(
              runner.run({ query }, { signal: controller.signal }),
            );
            assert.notEqual(outcome, pending);
            return outcome.result;
          }
          const out = await byNextTurn(
            api.execute({
              schema,
              document,
              root,
              signal: controller.signal,
              batchResolvers: options.batchResolvers,
              plainResolvers: options.plainResolvers,
            }),
          );
          assert.notEqual(out, pending);
          return out;
        });

        assert.ok(tagReads >= 1 || fault === 'maxNodes');
        if (fault === 'none') {
          observe('completed', depth);
          assert.equal(result.errors, undefined);
          assert.equal(result.data.root.id, 0);
        } else if (fault === 'maxNodes' || (fault === 'maxFieldErrors' && !required)) {
          observe('limit', result.errors?.[0]?.extensions?.code);
          assert.ok(result.errors?.length >= 1);
          assert.ok(
            result.errors.some(e => e.extensions?.code === 'OPERATION_LIMIT_EXCEEDED'),
            'Expected OPERATION_LIMIT_EXCEEDED: ' + JSON.stringify(result.errors),
          );
        } else if (fault === 'maxFieldErrors' && required) {
          observe('bubbled', result.errors?.length);
          assert.ok(result.errors?.length >= 1);
        } else if (fault === 'deadline') {
          observe('timeout', result.errors?.length);
          assert.ok(result.errors?.length >= 1);
          assert.ok(result.errors.some(e => e.extensions?.code === 'OPERATION_TIMEOUT'));
        } else if (fault === 'abort') {
          observe('aborted', result.errors?.length);
          assert.ok(result.errors?.length >= 1);
        } else if (fault === 'leafThrow' || (fault === 'leafNull' && required)) {
          observe('bubbled', result.errors?.length);
          assert.ok(result.errors?.length >= 1);
        } else {
          observe('completed', depth);
          assert.equal(result.errors, undefined);
        }
      } finally {
        clock?.mockRestore();
      }
    },
  });
}

// @ref LLP 0009#executor
function overflowDepthHeapProperty(property) {
  const api = createGraphQL();
  const schema = api.schemaFromSDL(`
    type Query { b0: Node b1: Node b2: Node b3: Node b4: Node b5: Node b6: Node }
    type Node { next: Node leaf: Int }
  `);

  function chain(depth) {
    let body = 'leaf';
    for (let i = 0; i < depth; i++) body = `next { ${body} }`;
    return body;
  }

  function makeChain(branch, targetDepth, gate) {
    let node = { branch, depth: targetDepth, leaf: targetDepth + 1 };
    for (let d = targetDepth - 1; d >= 0; d--) {
      node = { branch, depth: d, next: node, gate: d === targetDepth - 1 ? gate : undefined };
    }
    return node;
  }

  const releaseOrders = [
    '4,2,0,3,1',
    '4,3,2,1,0',
    '3,1,4,0,2',
    '2,4,1,3,0',
    '6,4,2,0,5,3,1',
    '5,6,3,4,1,2,0',
  ];

  property({
    name: 'overflow depth heap wave ordering',
    states: ['fiveBranches', 'sevenBranches', 'ordered'],
    ...factors({ orderKey: releaseOrders }),
    draws: 0,
    async predicate({ orderKey }, observe) {
      const order = orderKey.split(',').map(Number);
      const count = order.length;
      const depths = Array.from({ length: count }, (_, i) => 33 + i * 2);
      const query =
        '{ ' + depths.map((d, i) => `b${i} { ${chain(d)} }`).join(' ') + ' }';
      const document = api.parse(query);
      const gates = depths.map(() => {
        let resolve;
        const promise = new Promise(r => {
          resolve = r;
        });
        return { promise, resolve };
      });
      const root = {};
      for (let i = 0; i < count; i++) root['b' + i] = makeChain(i, depths[i], gates[i]);

      const leafOrder = [];
      const work = api.execute({
        schema,
        document,
        root,
        plainResolvers: {
          'Node.next': node => (node.gate ? node.gate.promise.then(() => node.next) : node.next),
          'Node.leaf': node => {
            leafOrder.push(node.depth);
            return node.leaf;
          },
        },
      });
      await turn();
      for (const idx of order) gates[idx].resolve();
      const result = await work;
      assert.equal(result.errors, undefined, JSON.stringify(result.errors));
      assert.deepEqual(leafOrder, depths);
      observe(count === 5 ? 'fiveBranches' : 'sevenBranches', count);
      observe('ordered', leafOrder.join(','));
    },
  });
}

// @ref LLP 0010#execution-and-validation-decisions
function incrementalSchedulingProperty(property) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(`
    type Query { box: Box }
    type Box {
      id: Int!
      a: String
      b: String!
      leafList: [Int]
      strictLeaf: [Int!]
      rows: [Row]
    }
    type Row { id: Int! note: String required: String! }
  `);

  property({
    name: 'incremental scheduling, coalescing and pruning matrix',
    states: ['delivered', 'inlined', 'timed out', 'limit', 'aborted'],
    ...factors({
      mode: ['singleDefer', 'siblingDefers', 'streamLeaf', 'streamObject', 'deferInStream'],
      flushWindowMs: [0, 10],
      maxPending: [0, 1, 4],
      timing: ['sync', 'staggered', 'timeout', 'abort'],
      itemMix: ['ok', 'nullableNulls', 'requiredFail', 'sourceError', 'maxFieldErrors'],
    }),
    draws: 48,
    async predicate({ mode, flushWindowMs, maxPending, timing, itemMix }, observe) {
      const queries = {
        singleDefer:
          '{ box { id ... @defer(label: "A") { ' +
          (itemMix === 'requiredFail' ? 'b' : 'a') +
          ' } } }',
        siblingDefers:
          '{ box { id ... @defer(label: "A") { ' +
          (itemMix === 'requiredFail' ? 'b' : 'a') +
          ' } ... @defer(label: "B") { a } } }',
        streamLeaf:
          '{ box { id ' +
          (itemMix === 'requiredFail' ? 'strictLeaf' : 'leafList') +
          ' @stream(initialCount: 0, label: "L") } }',
        streamObject:
          '{ box { id rows @stream(initialCount: 0, label: "R") { id ' +
          (itemMix === 'requiredFail' ? 'required' : 'note') +
          ' } } }',
        deferInStream:
          '{ box { id rows @stream(initialCount: 0, label: "R") { id ... @defer(label: "D") { ' +
          (itemMix === 'requiredFail' ? 'required' : 'note') +
          ' } } } }',
      };
      const query = queries[mode];
      const document = api.parse(query);
      assert.deepEqual(api.validate(schema, document), []);

      const controller = new AbortController();
      const clock = timing === 'timeout' ? vi.spyOn(performance, 'now').mockReturnValue(0) : undefined;
      const cause = new Error('sched fault');
      let pulls = 0;
      let closed = 0;

      function makeLeafValues() {
        if (itemMix === 'nullableNulls') return [1, null, 2, null, 3];
        if (itemMix === 'requiredFail') return [1, null, 3];
        if (itemMix === 'maxFieldErrors') return ['x', 'y', 'z', 'w'];
        return [1, 2, 3, 4];
      }

      function makeRowValues() {
        return Array.from({ length: 4 }, (_, i) => ({
          id: i,
          note: () => {
            if (itemMix === 'maxFieldErrors') return 999;
            if (timing === 'timeout' && i === 1) clock.mockReturnValue(50);
            if (timing === 'abort' && i === 1) controller.abort('stop-inc');
            return timing === 'staggered'
              ? new Promise(r => queueMicrotask(() => r('n-' + i)))
              : 'n-' + i;
          },
          required: () => {
            if (itemMix === 'requiredFail' && i === 1) return null;
            if (timing === 'timeout' && i === 1) clock.mockReturnValue(50);
            if (timing === 'abort' && i === 1) controller.abort('stop-inc');
            return 'r-' + i;
          },
        }));
      }

      function makeSource(values) {
        const asyncMode = timing === 'staggered' || itemMix === 'sourceError';
        const iter = {
          next() {
            const i = pulls++;
            if (timing === 'timeout' && i === 1) clock.mockReturnValue(50);
            if (timing === 'abort' && i === 1) controller.abort('stop-inc');
            if (itemMix === 'sourceError' && i === 2) {
              return asyncMode ? Promise.reject(cause) : (() => { throw cause; })();
            }
            const step = i < values.length ? { done: false, value: values[i] } : { done: true };
            if (!asyncMode) return step;
            return timing === 'staggered'
              ? new Promise(r => queueMicrotask(() => r(step)))
              : Promise.resolve(step);
          },
          return() {
            closed++;
            return asyncMode ? Promise.resolve({ done: true }) : { done: true };
          },
        };
        return { [asyncMode ? Symbol.asyncIterator : Symbol.iterator]: () => iter };
      }

      const leafSource = makeSource(makeLeafValues());
      const rowSource = makeSource(makeRowValues());
      const root = {
        box: {
          id: 1,
          a: () => {
            if (timing === 'timeout') clock.mockReturnValue(50);
            if (timing === 'abort') controller.abort('stop-inc');
            if (itemMix === 'maxFieldErrors') return 999;
            return timing === 'staggered'
              ? new Promise(r => queueMicrotask(() => r('ok-a')))
              : 'ok-a';
          },
          b: () => {
            if (timing === 'timeout') clock.mockReturnValue(50);
            if (timing === 'abort') controller.abort('stop-inc');
            if (itemMix === 'requiredFail') return null;
            return 'ok-b';
          },
          leafList: leafSource,
          strictLeaf: leafSource,
          rows: rowSource,
        },
      };

      try {
        await withoutUnhandledRejections(async () => {
          const runner = api.createRunner({
            schema,
            root,
            incremental: { flushWindowMs },
            security: {
              maskErrors: false,
              limits: {
                maxPendingIncremental: maxPending,
                maxFieldErrors: itemMix === 'maxFieldErrors' ? 1 : 64,
              },
              ...(timing === 'timeout' ? { deadlines: { queryMs: 10 } } : {}),
            },
          });

          const frames = [];
          if (timing === 'timeout' || itemMix === 'maxFieldErrors') {
            const response = await createFetchHandler(runner)(
              post({ query }, 'text/event-stream', controller.signal),
            );
            assert.equal(response.status, 200);
            const text = await byNextTurn(response.text());
            assert.notEqual(text, pending);
            for (const block of text.split('\n\n')) {
              const line = block.split('\n').find(entry => entry.startsWith('data: '));
              if (line) frames.push(JSON.parse(line.slice(6)));
            }
          } else {
            const out = await byNextTurn(
              api.executeIncrementally(
                { schema, document, root, signal: controller.signal },
                { maxPending, flushWindowMs },
              ),
            );
            assert.notEqual(out, pending);
            if ('next' in out) {
              try {
                for (let i = 0; i < 32; i++) {
                  const step = await byNextTurn(out.next());
                  assert.notEqual(step, pending);
                  if (step.done) break;
                  frames.push(step.value);
                }
              } finally {
                await closeQuietly(out);
              }
            } else {
              frames.push(out);
            }
          }

          if (timing === 'abort') {
            observe('aborted', frames.length);
            return;
          }
          assert.ok(frames.length >= 1);
          const allErrors = [
            ...(frames[0].errors ?? []),
            ...frames.flatMap(f => (f.incremental ?? []).flatMap(p => p.errors ?? [])),
            ...frames.flatMap(f => (f.completed ?? []).flatMap(c => c.errors ?? [])),
          ];

          if (maxPending === 0 && (mode === 'singleDefer' || mode === 'siblingDefers')) {
            observe('inlined', frames.length);
            assert.equal(frames.length, 1);
          } else if (timing === 'timeout') {
            observe('timed out', allErrors.length);
            assert.ok(allErrors.length >= 1);
          } else if (itemMix === 'maxFieldErrors' || (maxPending === 0 && mode.startsWith('stream'))) {
            observe('limit', allErrors.length);
            assert.ok(allErrors.length >= 1);
          } else {
            observe('delivered', frames.length);
            const streamMode = mode !== 'singleDefer' && mode !== 'siblingDefers';
            if (itemMix === 'requiredFail' || (itemMix === 'sourceError' && streamMode)) {
              assert.ok(allErrors.length >= 1);
            }
          }
          void closed;
        });
      } finally {
        clock?.mockRestore();
      }
    },
  });
}

// @ref LLP 0018#before-execution
function richFieldPolicyProperty(property) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const schema = api.schemaFromSDL(
    `
    scalar Tag
    enum Mode { FAST SLOW }
    input Filter { limit: Int, flag: Boolean, mode: Mode, tags: [Tag], nested: Filter }
    interface Entry {
      list(first: Int, last: Int, filter: Filter, ids: [ID]): [Item]
      metric(tag: Tag): Int
      child: Sub
    }
    type T0 implements Entry {
      list(first: Int = 2, last: Int, filter: Filter, ids: [ID]): [Item]
      metric(tag: Tag): Int
      child: SubA
    }
    type T1 implements Entry {
      list(first: Int = 2, last: Int, filter: Filter, ids: [ID]): [Item]
      metric(tag: Tag): Int
      child: SubA
    }
    type T2 implements Entry {
      list(first: Int = 3, last: Int, filter: Filter, ids: [ID]): [Item]
      metric(tag: Tag): Int
      child: SubB
    }
    type T3 implements Entry {
      list(first: Int, last: Int, filter: Filter, ids: [ID]): [Item]
      metric(tag: Tag): Int
      child: SubB
    }
    interface Sub { val: Int }
    type SubA implements Sub { val: Int }
    type SubB implements Sub { val: Int }
    type Item { id: Int }
    type Query { entry: Entry }
  `,
    {
      fieldPolicies: {
        'Entry.list': {
          costMultiplier: ['first', 'last'],
          bulkIds: { argument: 'ids', maxIds: 3 },
        },
        'T2.list': {
          costWeight: 2,
          pagination: { sizeArgument: 'first', defaultSize: 3, maxSize: 5 },
          bulkIds: { argument: 'ids', maxIds: 4 },
        },
        'T3.list': {
          costMultiplier: 2,
          bulkIds: { argument: 'ids', maxIds: 2 },
        },
        'T0.metric': { costWeight: 1 },
        'T1.metric': { costWeight: 1 },
        'T2.metric': { costWeight: 4 },
        'SubA.val': { costWeight: 2 },
        'SubB.val': { costWeight: 3 },
      },
    },
  );

  const scalars = new Map([
    [
      'Tag',
      {
        coerceInput: v => String(v),
        coerceLiteral: node => (node.kind === 13 ? node.value : 'lit'),
        coerceResult: v => String(v),
      },
    ],
  ]);

  property({
    name: 'rich field policy value and boundary matrix',
    states: ['admitted', 'rejected', 'warm'],
    ...factors({
      literalKind: ['simple', 'complexObject', 'nestedList', 'nullAndEnum'],
      argMode: ['literal', 'variable', 'fragmentArg'],
      branchMix: ['interfaceOnly', 'concreteT2', 'concreteT3', 'allBranches'],
      idsCount: [0, 2, 3, 5],
      firstVal: [0, 1, 3, 6],
      strictBudget: [false, true],
    }),
    draws: 48,
    async predicate({ literalKind, argMode, branchMix, idsCount, firstVal, strictBudget }, observe) {
      const filterLiteral = {
        simple: '{ limit: 2, flag: true }',
        complexObject: '{ limit: 2, flag: false, mode: FAST, tags: ["a", "b"], nested: { limit: 1 } }',
        nestedList: '{ tags: ["x", "y", "z"], mode: SLOW }',
        nullAndEnum: '{ limit: null, mode: FAST, nested: null }',
      }[literalKind];

      const ids = Array.from({ length: idsCount }, (_, i) => 'id' + i);
      const idsLit = '[' + ids.map(id => JSON.stringify(id)).join(', ') + ']';

      const listCall =
        argMode === 'literal'
          ? `list(first: ${firstVal}, last: 1, filter: ${filterLiteral}, ids: ${idsLit}) { id }`
          : argMode === 'variable'
            ? `list(first: $first, last: $last, filter: ${filterLiteral}, ids: $ids) { id }`
            : `list(first: $fn, last: 1, filter: ${filterLiteral}, ids: $fids) { id }`;

      const metricCall = `metric(tag: "t1") m2: metric(tag: "t2") child { val }`;
      const branches = {
        interfaceOnly: `${listCall} ${metricCall}`,
        concreteT2: `${listCall} ... on T2 { ${metricCall} }`,
        concreteT3: `${listCall} ... on T3 { ${metricCall} }`,
        allBranches: `${listCall} ... on T0 { ${metricCall} } ... on T2 { ${metricCall} } ... on T3 { child { val } }`,
      }[branchMix];

      let query;
      if (argMode === 'fragmentArg') {
        query = `query Q($first: Int, $ids: [ID]) { entry { ...F(fn: $first, fids: $ids) } }
          fragment F($fn: Int, $fids: [ID]) on Entry { ${branches} }`;
      } else if (argMode === 'variable') {
        query = `query Q($first: Int, $last: Int, $ids: [ID]) { entry { ${branches} } }`;
      } else {
        query = `{ entry { ${branches} } }`;
      }
      assert.deepEqual(api.validate(schema, api.parse(query), { scalars }), []);

      const runner = api.createRunner({
        schema,
        scalars,
        security: {
          limits: { maxOperationCost: strictBudget ? 4 : 500 },
        },
        plainResolvers: {
          'Query.entry': () => ({
            __typename: 'T0',
            list: [],
            metric: 1,
            child: { __typename: 'SubA', val: 1 },
          }),
        },
      });

      const variables =
        argMode === 'literal'
          ? undefined
          : argMode === 'variable'
            ? { first: firstVal, last: 1, ids }
            : { first: firstVal, ids };

      const bulkRejected = idsCount > 2;
      for (const pass of [0, 1]) {
        const { phase, result } = await runner.run({ query, variables });
        if (pass === 1) observe('warm', phase);
        if (bulkRejected || strictBudget) {
          observe('rejected', result.errors?.[0]?.extensions?.code);
          assert.equal(phase, 'input');
          assert.ok(
            result.errors?.[0]?.extensions?.code === 'INPUT_LIMIT_EXCEEDED' ||
              result.errors?.[0]?.extensions?.code === 'OPERATION_LIMIT_EXCEEDED',
          );
        } else {
          observe('admitted', phase);
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
        }
      }
    },
  });
}

// @ref LLP 0007#extension-validation
function schemaExtensionValueProperty(property) {
  const api = createGraphQL();

  property({
    name: 'schema transitive interfaces, extensions and default value matrix',
    states: ['valid', 'invalid', 'unicode'],
    ...factors({
      transitive: ['complete', 'missingBase', 'covariantField', 'badFieldType'],
      extension: ['none', 'extendObject', 'extendInterface', 'extendEnum', 'extendUnion', 'extendInput'],
      defaultKind: ['int', 'float', 'string', 'unicode', 'enum', 'list', 'inputObj', 'mismatch'],
      surface: ['native', 'shim'],
    }),
    draws: 48,
    predicate({ transitive, extension, defaultKind, surface }, observe) {
      const baseImplements =
        transitive === 'missingBase' ? 'implements Mid' : 'implements Base & Mid';
      const objField =
        transitive === 'covariantField'
          ? 'node: Leaf'
          : transitive === 'badFieldType'
            ? 'node: Int'
            : 'node: Base';

      const defaultSpec = {
        int: 'a: Int = 42',
        float: 'a: Float = 3.5',
        string: 'a: String = "hello"',
        unicode: 'a: String = "tab\\tline\\n😀"',
        enum: 'a: Kind = ONE',
        list: 'a: [Int!] = [1, 2]',
        inputObj: 'a: Opt = { x: 1, y: "ok" }',
        mismatch: 'a: Int = "wrong"',
      }[defaultKind];

      const baseSdl = `
        enum Kind { ONE TWO }
        input Opt { x: Int = 1 y: String = "s" }
        interface Base { id: ID! node: Base }
        interface Mid implements Base { id: ID! node: Base }
        type Leaf ${baseImplements} { id: ID! node: Leaf }
        type Impl ${baseImplements} { id: ID! ${objField} arg(${defaultSpec}): String }
        type Extra { id: ID! }
        union Any = Impl
        type Query { impl: Impl }
      `;

      const extSdl = {
        none: '',
        extendObject: 'extend type Impl { added: Int }',
        extendInterface: 'extend interface Base { tag: String } extend interface Mid { tag: String } extend type Leaf { tag: String } extend type Impl { tag: String }',
        extendEnum: 'extend enum Kind { THREE }',
        extendUnion: 'extend union Any = Extra',
        extendInput: 'extend input Opt { z: Boolean = true }',
      }[extension];

      const expectValid =
        transitive !== 'missingBase' &&
        transitive !== 'badFieldType' &&
        defaultKind !== 'mismatch';

      if (surface === 'native') {
        let ok = true;
        let built;
        try {
          built = api.schemaFromSDL(baseSdl);
          if (extSdl) built = api.extendSchema(built, extSdl);
          ok = api.validateSchema(built).length === 0;
        } catch {
          ok = false;
        }
        observe(ok ? 'valid' : 'invalid', surface);
        assert.equal(ok, expectValid, `native ${transitive}/${extension}/${defaultKind}`);
        if (ok && defaultKind === 'unicode') {
          const out = api.execute({
            schema: built,
            document: api.parse('{ impl { arg } }'),
            root: { impl: { arg: 'a\tb\nc😀' } },
          });
          observe('unicode', out.data?.impl?.arg);
          assert.equal(out.data?.impl?.arg, 'a\tb\nc😀');
        }
      } else {
        let schema;
        let errors = [];
        try {
          schema = shim.buildSchema(baseSdl);
          if (extSdl) schema = shim.extendSchema(schema, shim.parse(extSdl));
          errors = shim.validateSchema(schema);
        } catch (err) {
          errors = [err];
        }
        const ok = errors.length === 0;
        observe(ok ? 'valid' : 'invalid', surface);
        assert.equal(ok, expectValid, `shim ${transitive}/${extension}/${defaultKind}: ${errors}`);
      }
    },
  });
}
