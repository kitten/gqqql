// @ref LLP 0009#executor
// @ref LLP 0018#execution-and-delivery
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { createLoader, fieldFailure, lazy } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { createGraphQL } from '@gqqql/runtime';
import { factors } from '../harness/property.mjs';
import { byNextTurn, pending } from './execution-turn.mjs';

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

function withVirtualClock(initialMs) {
  let now = initialMs;
  const original = performance.now.bind(performance);
  performance.now = () => now;
  return {
    set(ms) {
      now = ms;
    },
    restore() {
      performance.now = original;
    },
  };
}

export function engineWaveFuzzProperties({ property }) {
  overflowWaveBatchLoaderFuzz(property);
  completeObjectArrayFallbackFuzz(property);
  directAndPrefixObjectBatchFuzz(property);
}

// @ref LLP 0009#executor
// @ref LLP 0018#execution-and-delivery
function overflowWaveBatchLoaderFuzz(property) {
  const api = createGraphQL();
  const makeSchema = required =>
    api.schemaFromSDL(`
      type Query {
        b0: Branch
        b1: Branch
        b2: Branch
        b3: Branch
      }
      type Branch {
        cancel: String!
        items: [Item!]!
        next: DeepNode
      }
      type Item {
        id: Int!
        batchTag: String${required ? '!' : ''}
        loaded: LoadedObj${required ? '!' : ''}
      }
      type LoadedObj {
        key: String!
        next: DeepNode
      }
      type DeepNode {
        next: DeepNode
        leaf: String${required ? '!' : ''}
      }
    `);

  const schemas = [makeSchema(false), makeSchema(true)];

  function buildChainSelection(hops) {
    let body = 'leaf';
    for (let i = 0; i < hops; i++) body = `next { ${body} }`;
    return body;
  }

  function buildDataChain(hops, leafValue, gateAt, gate, onLeaf) {
    let node = { leaf: onLeaf ? () => onLeaf(leafValue) : leafValue };
    for (let d = hops - 1; d >= 0; d--) {
      if (d === gateAt && gate) {
        const target = node;
        node = { next: () => gate.promise.then(() => target) };
      } else {
        node = { next: node };
      }
    }
    return node;
  }

  const branchDepthConfigs = [
    [18, 33, 36, 40],
    [34, 38, 33, 42],
    [20, 35, 32, 37],
  ];

  const releaseOrders = [
    [3, 1, 0, 2],
    [2, 3, 1, 0],
    [0, 2, 3, 1],
    [1, 0, 2, 3],
  ];

  property({
    name: 'engine overflow wave heap, batch, objectLoader, sibling cancel, abort and deadline fuzz',
    states: ['completed', 'siblingCancel', 'loaderFail', 'aborted', 'deadline'],
    ...factors({
      depthProfile: [0, 1, 2],
      orderProfile: [0, 1, 2, 3],
      burstMode: ['staggered', 'sameTurnHeapRace'],
      loaderCache: [false, true],
      required: [false, true],
      batchFault: ['none', 'rowPromiseNull', 'rowPromiseReject', 'syncFail'],
      loaderFault: ['none', 'nullObj', 'keyFailure', 'batchReject'],
      interruption: ['none', 'cancelB1', 'abortMid', 'deadlineMid'],
    }),
    draws: 48,
    async predicate(
      {
        depthProfile,
        orderProfile,
        burstMode,
        loaderCache,
        required,
        batchFault,
        loaderFault,
        interruption,
      },
      observe,
    ) {
      const schema = schemas[Number(required)];
      const depths = branchDepthConfigs[depthProfile];
      const maxLoadedDepth = Math.max(...depths);
      const order = releaseOrders[orderProfile];

      const query = `{
        ${depths
          .map(
            (d, bi) => `b${bi} {
              cancel
              items {
                id
                batchTag
                loaded { key next { ${buildChainSelection(Math.max(2, d - 5))} } }
              }
              next { ${buildChainSelection(d)} }
            }`,
          )
          .join('\n')}
      }`;
      const document = api.parse(query);
      assert.deepEqual(api.validate(schema, document), []);

      const controller = new AbortController();
      const clock = interruption === 'deadlineMid' ? withVirtualClock(0) : undefined;

      const branchGates = depths.map(() => deferredPromise());
      const cancelGates = depths.map(() => deferredPromise());
      const batchGate = deferredPromise();
      const batchRowGates = new Map();
      const loaderBatches = [];
      const capturedSignals = [];
      const sharedBatchSignals = [];
      const rowBatchSignals = [];
      const leafOrder = [];

      const objLoader = createLoader({
        cache: loaderCache,
        cacheKey: k => k.split(':')[0],
        batch: (keys, _ctx, signal) => {
          capturedSignals.push(signal);
          const gate = deferredPromise();
          loaderBatches.push({ keys: [...keys], signal, gate });
          return gate.promise;
        },
      });

      function makeItems(bi) {
        return [
          { id: bi * 10 + 1, key: `k${bi % 2}:a`, branch: bi, row: 0 },
          { id: bi * 10 + 2, key: `k${bi % 2}:b`, branch: bi, row: 1 },
        ];
      }

      function buildRoot(forOracle) {
        const root = {};
        for (let bi = 0; bi < depths.length; bi++) {
          const d = depths[bi];
          const items = makeItems(bi);
          root['b' + bi] = {
            branch: bi,
            items,
            next: buildDataChain(
              d,
              `deep-b${bi}`,
              forOracle ? -1 : d - 1,
              forOracle ? null : branchGates[bi],
              forOracle
                ? undefined
                : val => {
                    leafOrder.push({ branch: bi, depth: d });
                    return val;
                  },
            ),
          };
        }
        return root;
      }

      const root = buildRoot(false);

      const batchResolvers = {
        'Item.batchTag': (field, parents) => {
          sharedBatchSignals.push({ branch: parents[0].branch, signal: field.signal });
          for (let i = 0; i < parents.length; i++) {
            rowBatchSignals.push({ parent: parents[i], signal: field.signalAt(i) });
          }
          return batchGate.promise.then(() =>
            parents.map((p, idx) => {
              if (p.branch === 0 && p.row === 1) {
                if (batchFault === 'syncFail') return null;
                if (batchFault === 'rowPromiseNull' || batchFault === 'rowPromiseReject') {
                  const g = deferredPromise();
                  batchRowGates.set(idx, { gate: g, kind: batchFault });
                  return g.promise;
                }
              }
              return `tag-${p.id}`;
            }),
          );
        },
      };

      const plainResolvers = {
        'Branch.cancel': parent => cancelGates[parent.branch].promise,
        'Item.loaded': parent => parent.key,
      };

      const objectLoaders = {
        LoadedObj: {
          loader: objLoader,
          isKey: value => typeof value === 'string',
        },
      };

      try {
        const result = await withoutUnhandledRejections(async () => {
          let execPromise;
          if (interruption === 'deadlineMid') {
            const runner = api.createRunner({
              schema,
              root,
              batchResolvers,
              plainResolvers,
              objectLoaders,
              security: {
                maskErrors: false,
                limits: {
                  maxDepth: 64,
                  maxListDepth: 32,
                  maxNestedListExpansion: Infinity,
                  maxSelfReferences: 128,
                  maxSyntaxNesting: 128,
                  maxTokens: 8192,
                  maxExpandedSelections: 8192,
                  maxOperationCost: Infinity,
                  maxResponseNodes: 16384,
                  maxFieldErrors: 256,
                },
                deadlines: { queryMs: 10 },
              },
            });
            execPromise = runner.run({ query }, { signal: controller.signal }).then(r => r.result);
          } else {
            execPromise = api.execute({
              schema,
              document,
              root,
              signal: controller.signal,
              batchResolvers,
              plainResolvers,
              objectLoaders,
            });
          }

          await turn();

          if (interruption === 'cancelB1') {
            cancelGates[1].resolve(null);
            await turn();
          }

          batchGate.resolve();
          await turn();

          if (interruption === 'abortMid') {
            controller.abort('fuzz-abort');
            await turn();
          } else if (interruption === 'deadlineMid') {
            clock.set(50);
          }

          for (const { gate, kind } of batchRowGates.values()) {
            if (kind === 'rowPromiseNull') gate.resolve(null);
            else gate.reject(new Error('batch-row-boom'));
          }
          await turn();

          const settleLoaders = () => {
            while (loaderBatches.length) {
              const { keys, gate } = loaderBatches.shift();
              if (loaderFault === 'batchReject') {
                gate.reject(new Error('loader-batch-boom'));
                continue;
              }
              gate.resolve(
                keys.map((k, idx) => {
                  const canonical = k.split(':')[0];
                  if (canonical === 'k1') {
                    if (loaderFault === 'nullObj') return null;
                    if (loaderFault === 'keyFailure') {
                      return fieldFailure(new Error('loader-key-fail'));
                    }
                  }
                  return {
                    key: canonical,
                    next: buildDataChain(maxLoadedDepth, `loaded-${canonical}`, -1, null),
                  };
                }),
              );
            }
          };

          settleLoaders();

          if (burstMode === 'sameTurnHeapRace') {
            for (const bi of order) branchGates[bi].resolve();
            await turn();
          } else {
            for (const bi of order) {
              branchGates[bi].resolve();
              await turn();
              settleLoaders();
            }
          }

          for (let bi = 0; bi < depths.length; bi++) {
            cancelGates[bi].resolve(`ok-${bi}`);
          }
          await turn();
          settleLoaders();

          const settled = await byNextTurn(execPromise);
          assert.notEqual(settled, pending, 'Execution stalled');
          return settled;
        });

        if (burstMode === 'sameTurnHeapRace' && interruption === 'none') {
          const observedDepths = leafOrder.map(x => x.depth);
          for (let i = 1; i < observedDepths.length; i++) {
            assert.ok(
              observedDepths[i - 1] <= observedDepths[i],
              `Overflow min-heap dispatched out of depth order: ${observedDepths.join(', ')}`,
            );
          }
        }

        if (interruption === 'abortMid') {
          observe('aborted', result.errors?.length ?? 0);
          assert.equal(result.data, null);
          assert.ok(result.errors?.length >= 1);
          for (const sig of capturedSignals) assert.equal(sig.aborted, true);
          for (const { branch, signal } of sharedBatchSignals) {
            const expectedAbort =
              branch === 0 && (batchRowGates.size > 0 || (required && batchFault === 'syncFail'));
            assert.equal(signal.aborted, expectedAbort);
          }
          return;
        }

        if (interruption === 'deadlineMid') {
          observe('deadline', result.errors?.length ?? 0);
          assert.ok(result.errors?.some(e => e.extensions?.code === 'OPERATION_TIMEOUT'));
          return;
        }

        if (interruption === 'cancelB1') {
          observe('siblingCancel', result.data?.b1);
          assert.equal(result.data?.b1, null, 'Cancelled sibling b1 must be null');
          if (!(required && loaderFault === 'batchReject')) {
            assert.ok(result.data?.b2 !== null, 'Independent sibling b2 must survive cancelB1');
          }
        } else if (loaderFault !== 'none') {
          observe('loaderFail', loaderFault);
        } else {
          observe('completed', depthProfile);
        }

        const oracleRoot = buildRoot(true);
        const oracleResult = await api.execute({
          schema,
          document,
          root: oracleRoot,
          plainResolvers: {
            'Branch.cancel': parent =>
              interruption === 'cancelB1' && parent.branch === 1 ? null : `ok-${parent.branch}`,
            'Item.batchTag': parent => {
              if (parent.branch === 0 && parent.row === 1) {
                if (batchFault === 'syncFail' || batchFault === 'rowPromiseNull') return null;
                if (batchFault === 'rowPromiseReject') throw new Error('batch-row-boom');
              }
              return `tag-${parent.id}`;
            },
            'Item.loaded': parent => {
              const canonical = parent.key.split(':')[0];
              if (loaderFault === 'batchReject') throw new Error('loader-batch-boom');
              if (canonical === 'k1') {
                if (loaderFault === 'nullObj') return null;
                if (loaderFault === 'keyFailure') throw new Error('loader-key-fail');
              }
              return {
                key: canonical,
                next: buildDataChain(maxLoadedDepth, `loaded-${canonical}`, -1, null),
              };
            },
          },
        });

        assert.deepEqual(
          normalize(result.data),
          normalize(oracleResult.data),
          `Data mismatch vs plain oracle (depthProfile=${depthProfile}, batchFault=${batchFault}, loaderFault=${loaderFault}, interruption=${interruption}, required=${required})`,
        );

        const actualErrorSet = new Set(errorPaths(result).map(p => JSON.stringify(p)));
        const oracleErrorSet = new Set(errorPaths(oracleResult).map(p => JSON.stringify(p)));
        assert.equal(
          actualErrorSet.size > 0,
          oracleErrorSet.size > 0,
          `Error presence mismatch vs plain oracle:\nactual=${JSON.stringify([...actualErrorSet])}\noracle=${JSON.stringify([...oracleErrorSet])}`,
        );
        if (!required || (interruption === 'none' && (batchFault === 'none' || loaderFault === 'none'))) {
          assert.deepEqual(
            actualErrorSet,
            oracleErrorSet,
            `Error path set mismatch vs plain oracle:\nactual=${JSON.stringify([...actualErrorSet])}\noracle=${JSON.stringify([...oracleErrorSet])}`,
          );
        }
      } finally {
        clock?.restore();
        batchGate.resolve();
        for (const { gate } of batchRowGates.values()) gate.resolve('cleanup');
        for (const g of branchGates) g.resolve();
        for (const g of cancelGates) g.resolve('ok');
        for (const { gate } of loaderBatches) gate.resolve([]);
      }
    },
  });
}

// @ref LLP 0009#executor
// @ref LLP 0018#execution-and-delivery
function completeObjectArrayFallbackFuzz(property) {
  const api = createGraphQL();
  const makeSdl = (listNonNull, itemNonNull) => `
    interface Entry { id: Int! label: String! }
    type ItemA implements Entry { id: Int! label: String! extra: String }
    type ItemB implements Entry { id: Int! label: String! code: Int }
    type Box {
      concrete: [ItemA${itemNonNull ? '!' : ''}]${listNonNull ? '!' : ''}
      abstractList: [Entry${itemNonNull ? '!' : ''}]${listNonNull ? '!' : ''}
    }
    type Query { box: Box }
  `;

  const schemaCache = new Map();
  function getSchema(listNonNull, itemNonNull) {
    const key = `${listNonNull}:${itemNonNull}`;
    if (!schemaCache.has(key)) {
      schemaCache.set(key, api.schemaFromSDL(makeSdl(listNonNull, itemNonNull)));
    }
    return schemaCache.get(key);
  }

  const elementArbitrary = fc.array(
    fc.constantFrom(
      'objA',
      'objB',
      'nullVal',
      'asyncOk',
      'asyncNull',
      'asyncReject',
      'fieldFail',
      'lazyOk',
      'lazyFail',
      'returnedErr',
      'nonObjectSource',
      'badAbstractType',
    ),
    { minLength: 1, maxLength: 6 },
  );

  const examples = [
    {
      listKind: 'concrete',
      containerKind: 'array',
      listNonNull: false,
      itemNonNull: true,
      explicitAbstract: false,
      returnedErrorMode: false,
      limitHit: false,
      elements: ['objA', 'asyncOk', 'nullVal', 'objA'],
    },
    {
      listKind: 'concrete',
      containerKind: 'sparseArray',
      listNonNull: false,
      itemNonNull: false,
      explicitAbstract: false,
      returnedErrorMode: false,
      limitHit: false,
      elements: ['objA', 'nullVal', 'asyncReject', 'fieldFail'],
    },
    {
      listKind: 'concrete',
      containerKind: 'customIterArray',
      listNonNull: true,
      itemNonNull: true,
      explicitAbstract: false,
      returnedErrorMode: false,
      limitHit: false,
      elements: ['objA', 'lazyOk', 'nonObjectSource'],
    },
    {
      listKind: 'abstract',
      containerKind: 'array',
      listNonNull: false,
      itemNonNull: false,
      explicitAbstract: true,
      returnedErrorMode: false,
      limitHit: false,
      elements: ['objA', 'objB', 'asyncOk', 'badAbstractType'],
    },
    {
      listKind: 'abstract',
      containerKind: 'array',
      listNonNull: false,
      itemNonNull: true,
      explicitAbstract: false,
      returnedErrorMode: false,
      limitHit: false,
      elements: ['objA', 'returnedErr', 'lazyFail'],
    },
    {
      listKind: 'concrete',
      containerKind: 'array',
      listNonNull: false,
      itemNonNull: false,
      explicitAbstract: false,
      returnedErrorMode: true,
      limitHit: false,
      elements: ['objA', 'returnedErr', 'asyncOk'],
    },
    {
      listKind: 'concrete',
      containerKind: 'array',
      listNonNull: false,
      itemNonNull: false,
      explicitAbstract: false,
      returnedErrorMode: false,
      limitHit: true,
      elements: ['objA', 'objA', 'objA', 'objA', 'objA'],
    },
  ];

  property({
    name: 'completeObjectArray fallback, abstract, sparse, custom iterable and limit oracle parity',
    states: ['concreteFastOrFallback', 'sparseOrCustom', 'abstractList', 'limitHit', 'warmParity'],
    examples,
    arbitrary: fc.record({
      listKind: fc.constantFrom('concrete', 'abstract'),
      containerKind: fc.constantFrom('array', 'sparseArray', 'customIterArray'),
      listNonNull: fc.boolean(),
      itemNonNull: fc.boolean(),
      explicitAbstract: fc.boolean(),
      returnedErrorMode: fc.boolean(),
      limitHit: fc.boolean(),
      elements: elementArbitrary,
    }),
    draws: 48,
    async predicate(
      {
        listKind,
        containerKind,
        listNonNull,
        itemNonNull,
        explicitAbstract,
        returnedErrorMode,
        limitHit,
        elements,
      },
      observe,
    ) {
      const sdl = makeSdl(listNonNull, itemNonNull);
      const schema = getSchema(listNonNull, itemNonNull);
      const query =
        listKind === 'concrete'
          ? '{ box { concrete { id label extra } } }'
          : '{ box { abstractList { __typename id label ... on ItemA { extra } ... on ItemB { code } } } }';
      const document = api.parse(query);
      assert.deepEqual(api.validate(schema, document), []);

      const makeElemLoader = () =>
        createLoader({
          cache: true,
          batch: keys =>
            Promise.resolve().then(() =>
              keys.map(k =>
                k === 'fail'
                  ? fieldFailure(new Error('lazy-elem-fail'))
                  : { __typename: 'ItemA', id: Number(k), label: 'lazy-' + k, extra: 'lx' },
              ),
            ),
        });

      function materializeElement(kind, idx, loader) {
        const makeA = () => ({ __typename: 'ItemA', id: idx + 1, label: 'a-' + idx, extra: 'ex-' + idx });
        const makeB = () =>
          listKind === 'abstract'
            ? { __typename: 'ItemB', id: idx + 1, label: 'b-' + idx, code: idx * 10 }
            : makeA();

        switch (kind) {
          case 'objA':
            return makeA();
          case 'objB':
            return makeB();
          case 'nullVal':
            return null;
          case 'asyncOk':
            return Promise.resolve().then(() => makeA());
          case 'asyncNull':
            return Promise.resolve().then(() => null);
          case 'asyncReject':
            return Promise.resolve().then(() => {
              throw new Error('async-reject-' + idx);
            });
          case 'fieldFail':
            return fieldFailure(new Error('field-fail-' + idx));
          case 'lazyOk':
            return loader.load(String(idx + 1));
          case 'lazyFail':
            return loader.load('fail');
          case 'returnedErr':
            return new Error('returned-err-' + idx);
          case 'nonObjectSource':
            return idx + 100;
          case 'badAbstractType':
            return listKind === 'abstract'
              ? { __typename: 'UnknownType', id: idx + 1, label: 'bad' }
              : makeA();
          default:
            return makeA();
        }
      }

      function buildContainer(forOracle) {
        const loader = makeElemLoader();
        if (forOracle) {
          return {
            *[Symbol.iterator]() {
              for (let i = 0; i < elements.length; i++) {
                if (containerKind === 'sparseArray' && elements[i] === 'nullVal') {
                  yield undefined;
                } else {
                  yield materializeElement(elements[i], i, loader);
                }
              }
            },
          };
        }
        const raw = elements.map((kind, idx) => materializeElement(kind, idx, loader));
        if (containerKind === 'sparseArray') {
          const sparse = new Array(raw.length);
          for (let i = 0; i < raw.length; i++) {
            if (elements[i] !== 'nullVal') sparse[i] = raw[i];
          }
          return sparse;
        }
        if (containerKind === 'customIterArray') {
          const arr = raw.slice();
          arr[Symbol.iterator] = function* () {
            for (let i = 0; i < arr.length; i++) yield arr[i];
          };
          return arr;
        }
        return raw;
      }

      const plainResolvers = {
        'ItemA.id': src => (typeof src === 'number' ? src : (src.id ?? 0)),
        'ItemA.label': src => (typeof src === 'number' ? 'prim-' + src : (src.label ?? 'err-label')),
        'ItemA.extra': src => (typeof src === 'number' ? 'p' : (src.extra ?? null)),
        'ItemB.id': src => (typeof src === 'number' ? src : (src.id ?? 0)),
        'ItemB.label': src => (typeof src === 'number' ? 'prim-' + src : (src.label ?? 'err-label')),
        'ItemB.code': src => (typeof src === 'number' ? src : (src.code ?? null)),
      };

      const abstractResolvers =
        listKind === 'abstract' && explicitAbstract
          ? {
              Entry: src => {
                if (src && typeof src === 'object' && typeof src.__typename === 'string') {
                  return src.__typename === 'ItemB'
                    ? Promise.resolve('ItemB')
                    : src.__typename;
                }
                return 'ItemA';
              },
            }
          : undefined;

      const makeBoxRoot = forOracle =>
        listKind === 'concrete'
          ? { box: { concrete: buildContainer(forOracle) } }
          : { box: { abstractList: buildContainer(forOracle) } };

      if (limitHit) {
        const [res, oracleRes] = await withoutUnhandledRejections(async () => {
          const makeRunner = forOracle =>
            api.createRunner({
              schema,
              plainResolvers: {
                ...plainResolvers,
                'Query.box': () => makeBoxRoot(forOracle).box,
              },
              abstractResolvers,
              security: {
                maskErrors: false,
                limits: { maxResponseNodes: 2 },
              },
            });
          const out = await makeRunner(false).run({ query });
          const oracleOut = await makeRunner(true).run({ query });
          return [out.result, oracleOut.result];
        });
        observe('limitHit', res.errors?.[0]?.extensions?.code);
        assert.ok(
          res.errors?.some(e => e.extensions?.code === 'OPERATION_LIMIT_EXCEEDED'),
          'Expected OPERATION_LIMIT_EXCEEDED under maxResponseNodes=2: ' + JSON.stringify(res),
        );
        assert.deepEqual(normalize(res.data), normalize(oracleRes.data), 'Limit hit data parity mismatch');
        return;
      }

      if (returnedErrorMode) {
        const shimSchema = shim.buildSchema(sdl);
        const shimDoc = shim.parse(query);
        for (const typeName of ['ItemA', 'ItemB']) {
          const t = shimSchema.getType(typeName);
          for (const [fName, field] of Object.entries(t.getFields())) {
            const coord = `${typeName}.${fName}`;
            if (plainResolvers[coord]) {
              field.resolve = src => plainResolvers[coord](src);
            }
          }
        }
        if (listKind === 'abstract' && explicitAbstract) {
          shimSchema.getType('Entry').resolveType = src => abstractResolvers.Entry(src);
        }

        const [actual, oracle] = await withoutUnhandledRejections(async () => {
          const a = await shim.execute({
            schema: shimSchema,
            document: shimDoc,
            rootValue: makeBoxRoot(false),
          });
          const o = await shim.execute({
            schema: shimSchema,
            document: shimDoc,
            rootValue: makeBoxRoot(true),
          });
          return [a, o];
        });

        observe('concreteFastOrFallback', 'shim');
        assert.deepEqual(normalize(actual.data), normalize(oracle.data), 'Shim data mismatch');
        assert.deepEqual(
          new Set(errorPaths(actual).map(p => JSON.stringify(p))),
          new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
          'Shim error path mismatch',
        );
        return;
      }

      const [cold, warm, oracle] = await withoutUnhandledRejections(async () => {
        const c = await api.execute({
          schema,
          document,
          root: makeBoxRoot(false),
          plainResolvers,
          abstractResolvers,
        });
        const w = await api.execute({
          schema,
          document,
          root: makeBoxRoot(false),
          plainResolvers,
          abstractResolvers,
        });
        const o = await api.execute({
          schema,
          document,
          root: makeBoxRoot(true),
          plainResolvers,
          abstractResolvers,
        });
        return [c, w, o];
      });

      if (listKind === 'abstract') observe('abstractList', explicitAbstract);
      else if (containerKind !== 'array') observe('sparseOrCustom', containerKind);
      else observe('concreteFastOrFallback', elements.length);
      observe('warmParity', true);

      assert.deepEqual(
        normalize(cold.data),
        normalize(oracle.data),
        `Cold data mismatch vs iterable oracle (${listKind}/${containerKind}/${elements.join(',')})`,
      );
      assert.deepEqual(
        normalize(warm.data),
        normalize(oracle.data),
        `Warm data mismatch vs iterable oracle (${listKind}/${containerKind}/${elements.join(',')})`,
      );
      assert.deepEqual(
        new Set(errorPaths(cold).map(p => JSON.stringify(p))),
        new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
        `Cold error paths mismatch vs oracle (${listKind}/${containerKind}/${elements.join(',')})`,
      );
      assert.deepEqual(
        new Set(errorPaths(warm).map(p => JSON.stringify(p))),
        new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
        `Warm error paths mismatch vs oracle (${listKind}/${containerKind}/${elements.join(',')})`,
      );
    },
  });
}

// @ref LLP 0009#executor
function directAndPrefixObjectBatchFuzz(property) {
  const api = createGraphQL();

  const makeSdl = (subNonNull, innerNonNull, itemNonNull) => `
    type Query { items: [Item${itemNonNull ? '!' : ''}] }
    type Item {
      id: Int!
      sub: Sub${subNonNull ? '!' : ''}
    }
    type Sub {
      tag: String!
      inner: Inner${innerNonNull ? '!' : ''}
    }
    type Inner {
      code: Int!
    }
  `;

  const rowOutcomeArb = fc.array(
    fc.constantFrom(
      'ok',
      'nullSub',
      'asyncOk',
      'asyncNull',
      'asyncReject',
      'throwSync',
      'fieldFail',
      'lazyOk',
      'innerNull',
      'innerThrow',
      'methodOrFn',
    ),
    { minLength: 2, maxLength: 6 },
  );

  const examples = [
    {
      surface: 'nativePlain',
      subNonNull: false,
      innerNonNull: true,
      itemNonNull: false,
      rows: ['ok', 'nullSub', 'asyncOk', 'innerNull', 'ok'],
    },
    {
      surface: 'nativeRich',
      subNonNull: true,
      innerNonNull: false,
      itemNonNull: false,
      rows: ['ok', 'throwSync', 'asyncReject', 'ok'],
    },
    {
      surface: 'nativeDefault',
      subNonNull: false,
      innerNonNull: false,
      itemNonNull: true,
      rows: ['ok', 'methodOrFn', 'fieldFail', 'lazyOk'],
    },
    {
      surface: 'shimDirect',
      subNonNull: false,
      innerNonNull: true,
      itemNonNull: false,
      rows: ['ok', 'nullSub', 'asyncOk', 'throwSync', 'innerThrow'],
    },
    {
      surface: 'shimDirect',
      subNonNull: true,
      innerNonNull: true,
      itemNonNull: true,
      rows: ['ok', 'ok', 'asyncNull', 'ok'],
    },
  ];

  property({
    name: 'completeDirectObjectBatch and completeObjectPrefixBatch fallback oracle parity',
    states: ['nativePlain', 'nativeRich', 'nativeDefault', 'shimDirect'],
    examples,
    arbitrary: fc.record({
      surface: fc.constantFrom('nativePlain', 'nativeRich', 'nativeDefault', 'shimDirect'),
      subNonNull: fc.boolean(),
      innerNonNull: fc.boolean(),
      itemNonNull: fc.boolean(),
      rows: rowOutcomeArb,
    }),
    draws: 48,
    async predicate({ surface, subNonNull, innerNonNull, itemNonNull, rows }, observe) {
      const sdl = makeSdl(subNonNull, innerNonNull, itemNonNull);
      const query = '{ items { id sub { tag inner { code } } } }';

      const subLoader = createLoader({
        cache: true,
        batch: keys =>
          Promise.resolve(
            keys.map(k => ({ tag: 'lazy-' + k, inner: { code: Number(k) + 100 } })),
          ),
      });

      function resolveSubValue(row, forOracle) {
        const okObj = { tag: 'sub-' + row.id, inner: { code: row.id * 10 }, rowKind: row.kind };
        switch (row.kind) {
          case 'ok':
          case 'innerNull':
          case 'innerThrow':
            return okObj;
          case 'nullSub':
            return null;
          case 'asyncOk':
            return Promise.resolve().then(() => okObj);
          case 'asyncNull':
            return Promise.resolve().then(() => null);
          case 'asyncReject':
            return Promise.resolve().then(() => {
              throw new Error('sub-async-reject-' + row.id);
            });
          case 'throwSync':
            throw new Error('sub-sync-throw-' + row.id);
          case 'fieldFail':
            return surface === 'shimDirect'
              ? new Error('sub-field-fail-' + row.id)
              : fieldFailure(new Error('sub-field-fail-' + row.id));
          case 'lazyOk':
            return surface === 'shimDirect'
              ? { tag: 'lazy-' + row.id, inner: { code: row.id + 100 }, rowKind: 'ok' }
              : forOracle
                ? Promise.resolve().then(() => ({
                    tag: 'lazy-' + row.id,
                    inner: { code: row.id + 100 },
                    rowKind: 'ok',
                  }))
                : lazy(subLoader, String(row.id));
          case 'methodOrFn':
            if (surface === 'nativeDefault') {
              return () => okObj;
            }
            return okObj;
          default:
            return okObj;
        }
      }

      function resolveInnerValue(sub) {
        if (sub.rowKind === 'innerNull') return null;
        if (sub.rowKind === 'innerThrow') throw new Error('inner-throw');
        return sub.inner;
      }

      const itemsData = rows.map((kind, i) => ({ id: i + 1, kind }));
      const asIterable = list => ({
        *[Symbol.iterator]() {
          for (const item of list) yield item;
        },
      });

      if (surface === 'shimDirect') {
        const shimSchema = shim.buildSchema(sdl);
        const shimDoc = shim.parse(query);
        const itemType = shimSchema.getType('Item');
        const subType = shimSchema.getType('Sub');

        const makeShimSchemaWith = forOracle => {
          const s = shim.buildSchema(sdl);
          s.getType('Item').getFields().sub.resolve = parent => resolveSubValue(parent, forOracle);
          s.getType('Sub').getFields().inner.resolve = parent => resolveInnerValue(parent);
          return s;
        };
        void itemType;
        void subType;

        const subjectSchema = makeShimSchemaWith(false);
        const oracleSchema = makeShimSchemaWith(true);

        const [cold, warm, oracle] = await withoutUnhandledRejections(async () => {
          const c = await shim.execute({
            schema: subjectSchema,
            document: shimDoc,
            rootValue: { items: itemsData },
          });
          const w = await shim.execute({
            schema: subjectSchema,
            document: shimDoc,
            rootValue: { items: itemsData },
          });
          const o = await shim.execute({
            schema: oracleSchema,
            document: shimDoc,
            rootValue: { items: asIterable(itemsData) },
          });
          return [c, w, o];
        });

        observe('shimDirect', rows.length);
        assert.deepEqual(normalize(cold.data), normalize(oracle.data), 'shimDirect cold data mismatch');
        assert.deepEqual(normalize(warm.data), normalize(oracle.data), 'shimDirect warm data mismatch');
        assert.deepEqual(
          new Set(errorPaths(cold).map(p => JSON.stringify(p))),
          new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
          'shimDirect cold error paths mismatch',
        );
        assert.deepEqual(
          new Set(errorPaths(warm).map(p => JSON.stringify(p))),
          new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
          'shimDirect warm error paths mismatch',
        );
        return;
      }

      const schema = api.schemaFromSDL(sdl);
      const document = api.parse(query);
      const requestedSignals = [];

      function buildNativeOpts(forOracle) {
        if (surface === 'nativeDefault') {
          const list = itemsData.map(row => {
            const obj = { id: row.id };
            Object.defineProperty(obj, 'sub', {
              enumerable: true,
              get() {
                const v = resolveSubValue(row, forOracle);
                return typeof v === 'function' ? v : v;
              },
            });
            return obj;
          });
          return {
            root: { items: forOracle ? asIterable(list) : list },
            plainResolvers: {
              'Sub.inner': sub => resolveInnerValue(sub),
            },
          };
        }
        if (surface === 'nativeRich') {
          return {
            root: { items: forOracle ? asIterable(itemsData) : itemsData },
            resolvers: {
              'Item.sub': (parent, _args, _ctx, field) => {
                if (!forOracle) {
                  requestedSignals.push({ id: parent.id, signal: field.signal, path: field.path() });
                }
                return resolveSubValue(parent, forOracle);
              },
            },
            plainResolvers: {
              'Sub.inner': sub => resolveInnerValue(sub),
            },
          };
        }
        return {
          root: { items: forOracle ? asIterable(itemsData) : itemsData },
          plainResolvers: {
            'Item.sub': parent => resolveSubValue(parent, forOracle),
            'Sub.inner': sub => resolveInnerValue(sub),
          },
        };
      }

      const [cold, warm, oracle] = await withoutUnhandledRejections(async () => {
        const c = await api.execute({ schema, document, ...buildNativeOpts(false) });
        const w = await api.execute({ schema, document, ...buildNativeOpts(false) });
        const o = await api.execute({ schema, document, ...buildNativeOpts(true) });
        return [c, w, o];
      });

      observe(surface, rows.length);
      assert.deepEqual(
        normalize(cold.data),
        normalize(oracle.data),
        `${surface} cold data mismatch (${rows.join(',')})`,
      );
      assert.deepEqual(
        normalize(warm.data),
        normalize(oracle.data),
        `${surface} warm data mismatch (${rows.join(',')})`,
      );
      assert.deepEqual(
        new Set(errorPaths(cold).map(p => JSON.stringify(p))),
        new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
        `${surface} cold error paths mismatch (${rows.join(',')})`,
      );
      assert.deepEqual(
        new Set(errorPaths(warm).map(p => JSON.stringify(p))),
        new Set(errorPaths(oracle).map(p => JSON.stringify(p))),
        `${surface} warm error paths mismatch (${rows.join(',')})`,
      );
    },
  });
}
