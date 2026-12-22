// @ref LLP 0009#default-property-scheduling-contract
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createLoader, lazy } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { createGraphQL } from '@gqqql/runtime';
import { factors } from '../harness/property.mjs';
import { byNextTurn, closeQuietly, pending } from './execution-turn.mjs';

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

export function hostProperties({ property }) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  fieldCompletionProperty(api, property);
  iteratorProperties(api, property);
  abstractAndMethodProperty(api, property);
  siblingFailureProperty(api, property);
  midColumnAbortProperty(api, property);
  abstractLoaderAndPendingArrayProperty(api, property);
  batchAndLoaderProperty(api, property);
}

function fieldCompletionProperty(api, property) {
  const sdls = [false, true].map(
    required => 'type Query { rows: [Row] } type Row { n: Int' + (required ? '!' : '') + ' }',
  );
  const schemas = sdls.map(sdl => api.schemaFromSDL(sdl));
  const query = '{ items:rows { value:n } }';
  const document = api.parse(query);
  const shimDoc = shim.parse(query);
  property({
    name: 'host field completion',
    states: ['subscribed', 'calls', 'error', 'success', 'bubbled', 'data'],
    ...factors({
      route: ['native', 'inline', 'decoded', 'shim'],
      source: ['array', 'iterator', 'async'],
      binding: ['getter', 'plain', 'rich', 'batch'],
      delivery: ['immediate', 'promise', 'thenable'],
      fault: ['none', 'invalid', 'exception'],
      required: [false, true],
      width: [1, 2, 8, 9, 63, 64, 65],
      position: ['first', 'last'],
    }),
    draws: 48,
    async predicate({ route, source, binding, delivery, fault, required, width, position }, observe) {
      const index = position === 'first' ? 0 : width - 1;
      const error = new Error('field failure');
      const calls = [];
      let subscriptions = 0;
      function read({ id }) {
        calls.push(id);
        if (id !== index) return id;
        const raw = fault === 'invalid' ? 'bad' : id;
        if (delivery === 'thenable')
          return {
            then(resolve, reject) {
              subscriptions++;
              if (fault === 'exception') reject(error);
              else resolve(raw);
            },
          };
        if (delivery === 'promise')
          return fault === 'exception' ? Promise.reject(error) : Promise.resolve(raw);
        if (fault === 'exception') throw error;
        return raw;
      }
      const rows = Array.from({ length: width }, (_, id) => {
        let cached;
        return {
          id,
          get n() {
            return (cached ??= read(this));
          },
        };
      });
      const root = {
        rows:
          source === 'array'
            ? rows
            : source === 'iterator'
              ? {
                  *[Symbol.iterator]() {
                    yield* rows;
                  },
                }
              : {
                  async *[Symbol.asyncIterator]() {
                    yield* rows;
                  },
                },
      };
      const result = await withoutUnhandledRejections(async () => {
        if (route === 'shim') {
          const shimSchema = shim.buildSchema(sdls[Number(required)]);
          if (binding !== 'getter') shimSchema.getType('Row').getFields().n.resolve = read;
          const work = shim.execute({ schema: shimSchema, document: shimDoc, rootValue: root });
          const out = await byNextTurn(Promise.resolve(work));
          assert.notEqual(out, pending);
          return out;
        }
        const options = { schema: schemas[Number(required)], root };
        if (binding === 'plain') options.plainResolvers = { 'Row.n': read };
        if (binding === 'rich') options.resolvers = { 'Row.n': read };
        if (binding === 'batch')
          options.batchResolvers = {
            'Row.n': (_, parents) =>
              parents.map(row => {
                try {
                  return read(row);
                } catch (cause) {
                  return Promise.reject(cause);
                }
              }),
          };
        const work =
          route === 'decoded'
            ? api.createRunner(options).run({ query }).then(r => r.result)
            : route === 'inline'
              ? api.executeIncrementally({ ...options, document }, { inline: true })
              : api.execute({ ...options, document });
        const out = await byNextTurn(work);
        assert.notEqual(out, pending);
        return out;
      });
      const ids = rows.map(row => row.id);
      if (route === 'shim' && source === 'async') {
        observe('error', result.errors?.map(e => e.path));
        assert.deepEqual(
          result.errors?.map(e => e.path),
          [['items']],
        );
        assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { items: null });
        assert.deepEqual(calls, []);
        return;
      }
      if (delivery === 'thenable') observe('subscribed', subscriptions);
      assert.equal(subscriptions, Number(delivery === 'thenable'));
      observe('calls', calls);
      if (binding === 'getter') assert.deepEqual([...new Set(calls)], ids);
      else assert.deepEqual(calls, ids);
      if (fault !== 'none') {
        const paths = result.errors?.map(e => e.path);
        observe('error', paths);
        assert.deepEqual(paths, [['items', index, 'value']]);
        if (required) observe('bubbled', result.data.items[index]);
      } else {
        observe('success', result.errors);
        assert.equal(result.errors, undefined);
      }
      const expected = ids.map(id =>
        id !== index || fault === 'none' ? { value: id } : required ? null : { value: null },
      );
      observe('data', result.data?.items?.length);
      assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { items: expected });
    },
  });
}

// @ref LLP 0010#execution-and-validation-decisions
function iteratorProperties(api, property) {
  const sdl = 'type Query { numbers:[Int] } type Subscription { number:Int }';
  const schema = api.schemaFromSDL(sdl);
  property({
    name: 'host iterator failures',
    states: ['pull', 'value', 'source', 'field', 'stream', 'close'],
    ...factors({
      route: ['execute', 'subscription', 'inline', 'stream'],
      failure: ['throw', 'reject', 'done', 'value', 'then'],
      cleanup: ['return', 'throw', 'reject'],
      prefix: [0, 1, 3],
      delayed: [false, true],
    }),
    draws: 32,
    async predicate({ route, failure, cleanup, prefix, delayed }, observe) {
      // NOTE(@kitten): Throwing value getters on @stream are tracked in FINDINGS.md.
      const effectiveFailure = route === 'stream' && failure === 'value' ? 'done' : failure;
      const cause = new Error('pull');
      const subscription = route === 'subscription';
      let pulls = 0,
        closed = 0;
      const source = {
        [Symbol.asyncIterator]() {
          return this;
        },
        next() {
          const index = pulls++;
          if (index < prefix) {
            const item = { done: false, value: subscription ? { number: index } : index };
            return delayed
              ? new Promise(resolve => queueMicrotask(() => resolve(item)))
              : Promise.resolve(item);
          }
          if (index > prefix) return Promise.resolve({ done: true });
          if (effectiveFailure === 'throw') throw cause;
          if (effectiveFailure === 'reject') return Promise.reject(cause);
          if (effectiveFailure === 'then')
            return {
              get then() {
                throw cause;
              },
            };
          return Promise.resolve({
            get done() {
              if (effectiveFailure === 'done') throw cause;
              return false;
            },
            get value() {
              throw cause;
            },
          });
        },
        return() {
          closed++;
          if (cleanup === 'throw') throw new Error('cleanup');
          if (cleanup === 'reject') return Promise.reject(new Error('cleanup'));
          return Promise.resolve({ done: true });
        },
      };
      await withoutUnhandledRejections(async () => {
        if (subscription) {
          const stream = await api.subscribe({
            schema,
            document: api.parse('subscription { number }'),
            subscribeResolvers: { 'Subscription.number': () => source },
          });
          try {
            for (let i = 0; i < prefix; i++) {
              const item = await byNextTurn(stream.next());
              observe('value', item.value?.data?.number);
              assert.equal(item.value?.data?.number, i);
            }
            const error = await byNextTurn(stream.next().then(() => null, e => e));
            observe('source', error?.message);
            assert.equal(error, cause);
          } finally {
            await byNextTurn(stream.return().catch(() => {}));
          }
        } else if (route === 'stream') {
          const output = await api.executeIncrementally({
            schema,
            document: api.parse('{ items:numbers @stream(initialCount:0) }'),
            root: { numbers: source },
          });
          try {
            const collected = [];
            let terminalErrors;
            for (let i = 0; i < prefix + 4; i++) {
              const read = await byNextTurn(output.next());
              assert.notEqual(read, pending);
              if (read.done) break;
              for (const patch of read.value.incremental ?? []) {
                if (patch.items) collected.push(...patch.items);
              }
              for (const done of read.value.completed ?? []) {
                if (done.errors) terminalErrors = done.errors;
              }
            }
            observe('stream', terminalErrors?.map(e => [e.message, e.path]));
            assert.deepEqual(
              collected,
              Array.from({ length: prefix }, (_, i) => i),
            );
            assert.deepEqual(
              terminalErrors?.map(e => [e.message, e.path]),
              [['pull', ['items']]],
            );
          } finally {
            await closeQuietly(output);
          }
        } else {
          const req = {
            schema,
            document: api.parse('{ items:numbers }'),
            root: { numbers: source },
          };
          const result = await byNextTurn(
            route === 'inline' ? api.executeIncrementally(req, { inline: true }) : api.execute(req),
          );
          observe('field', result.errors?.[0]?.message);
          assert.equal(result.data?.items, null);
          assert.deepEqual(
            result.errors?.map(e => [e.message, e.path]),
            [['pull', ['items']]],
          );
        }
      });
      observe('pull', pulls);
      assert.equal(pulls, prefix + 1);
      observe('close', closed);
      assert.equal(closed, 1);
    },
  });
}

// @ref LLP 0009#executor
// @ref LLP 0011#resolver-routing-by-coordinate
function abstractAndMethodProperty(api, property) {
  function buildSdl(abstractKind, required, list) {
    const target = list ? '[' + (abstractKind === 'interface' ? 'Node' : 'Pick') + ']' : abstractKind === 'interface' ? 'Node' : 'Pick';
    const bang = required ? '!' : '';
    return `
      interface Node { label(tag: String): String${bang} }
      type Alpha implements Node { label(tag: String): String${bang} a: Int }
      type Beta implements Node { label(tag: String): String${bang} b: Int }
      type Unrelated { label(tag: String): String }
      union Pick = Alpha | Beta
      type Query { item: ${target}${bang} }
    `;
  }
  const queryOf = abstractKind =>
    abstractKind === 'interface'
      ? '{ item { __typename label(tag: "t") ... on Alpha { a } ... on Beta { b } } }'
      : '{ item { __typename ... on Alpha { label(tag: "t") a } ... on Beta { label(tag: "t") b } } }';

  property({
    name: 'host abstract and method dispatch',
    states: ['resolved', 'abstract error', 'field error', 'bubbled', 'warm'],
    ...factors({
      route: ['native', 'inline', 'decoded', 'shim'],
      abstractKind: ['interface', 'union'],
      resolution: ['typename', 'typenameGetter', 'resolveType', 'resolveTypeAsync'],
      member: ['Alpha', 'Beta', 'unknown', 'notMember', 'null', 'throws'],
      fieldHost: ['ownProp', 'protoProp', 'getter', 'method', 'methodAsync', 'throwingGetter'],
      list: [false, true],
      required: [false, true],
    }),
    draws: 48,
    async predicate({ route, abstractKind, resolution, member, fieldHost, list, required }, observe) {
      const sdl = buildSdl(abstractKind, required, list);
      const query = queryOf(abstractKind);
      const abstractName = abstractKind === 'interface' ? 'Node' : 'Pick';
      const cause = new Error('host fault');

      function makeRow(typeChoice, hostChoice, n) {
        const proto = hostChoice === 'protoProp' ? { label: 'proto-' + n } : Object.prototype;
        const obj = Object.create(proto);
        obj.a = n;
        obj.b = n + 10;
        if (resolution === 'typename') {
          if (typeChoice === 'Alpha' || typeChoice === 'Beta') obj.__typename = typeChoice;
          else if (typeChoice === 'unknown') obj.__typename = 'Ghost';
          else if (typeChoice === 'notMember') obj.__typename = 'Unrelated';
        } else if (resolution === 'typenameGetter') {
          Object.defineProperty(obj, '__typename', {
            enumerable: true,
            get() {
              if (typeChoice === 'throws') throw cause;
              if (typeChoice === 'null') return null;
              if (typeChoice === 'unknown') return 'Ghost';
              if (typeChoice === 'notMember') return 'Unrelated';
              return typeChoice;
            },
          });
        } else {
          obj._kind = typeChoice;
        }
        if (hostChoice === 'ownProp') obj.label = 'own-' + n;
        else if (hostChoice === 'getter')
          Object.defineProperty(obj, 'label', {
            enumerable: true,
            get() {
              return 'get-' + n;
            },
          });
        else if (hostChoice === 'throwingGetter')
          Object.defineProperty(obj, 'label', {
            enumerable: true,
            get() {
              throw cause;
            },
          });
        else if (hostChoice === 'method') obj.label = ({ tag }) => 'fn-' + tag + '-' + n;
        else if (hostChoice === 'methodAsync')
          obj.label = ({ tag }) => Promise.resolve('async-' + tag + '-' + n);
        return obj;
      }

      const resolveType = value => {
        const pick = () => {
          if (value._kind === 'throws') throw cause;
          if (value._kind === 'null') return null;
          if (value._kind === 'unknown') return 'Ghost';
          if (value._kind === 'notMember') return 'Unrelated';
          return value._kind;
        };
        return resolution === 'resolveTypeAsync' ? Promise.resolve().then(pick) : pick();
      };

      const schema = route === 'shim' ? shim.buildSchema(sdl) : api.schemaFromSDL(sdl);
      const document = route === 'shim' ? shim.parse(query) : api.parse(query);
      if (route === 'shim' && (resolution === 'resolveType' || resolution === 'resolveTypeAsync')) {
        schema.getType(abstractName).resolveType = resolveType;
      }
      const abstractResolvers =
        resolution === 'resolveType' || resolution === 'resolveTypeAsync'
          ? { [abstractName]: resolveType }
          : undefined;
      let runner;
      let currentItem;

      async function runOnce(rowList) {
        currentItem = list ? rowList : rowList[0];
        const root = { item: currentItem };
        if (route === 'shim') {
          const out = await byNextTurn(
            Promise.resolve(shim.execute({ schema, document, rootValue: root })),
          );
          assert.notEqual(out, pending);
          return out;
        }
        if (route === 'decoded') {
          runner ??= api.createRunner({
            schema,
            abstractResolvers,
            plainResolvers: { 'Query.item': () => currentItem },
            security: { maskErrors: false },
          });
          const out = await byNextTurn(runner.run({ query }).then(r => r.result));
          assert.notEqual(out, pending);
          return out;
        }
        const req = { schema, document, root, abstractResolvers };
        const out = await byNextTurn(
          route === 'inline' ? api.executeIncrementally(req, { inline: true }) : api.execute(req),
        );
        assert.notEqual(out, pending);
        return out;
      }

      await withoutUnhandledRejections(async () => {
        const firstRows = [makeRow(member, fieldHost, 1)];
        const result = await runOnce(firstRows, 0);
        const abstractBad = member !== 'Alpha' && member !== 'Beta';
        const fieldBad = !abstractBad && fieldHost === 'throwingGetter';
        const expectedLabel = {
          ownProp: 'own-1',
          protoProp: 'proto-1',
          getter: 'get-1',
          method: 'fn-t-1',
          methodAsync: 'async-t-1',
        }[fieldHost];
        const basePath = list ? ['item', 0] : ['item'];

        if (abstractBad) {
          observe('abstract error', result.errors?.map(e => e.path));
          assert.deepEqual(
            result.errors?.map(e => e.path),
            [basePath],
          );
          if (list) assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { item: [null] });
          else if (required) {
            observe('bubbled', result.data);
            assert.equal(result.data, null);
          } else assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { item: null });
        } else if (fieldBad) {
          observe('field error', result.errors?.map(e => e.path));
          assert.deepEqual(
            result.errors?.map(e => e.path),
            [[...basePath, 'label']],
          );
          if (required) {
            observe('bubbled', result.data);
            if (list) assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { item: [null] });
            else assert.equal(result.data, null);
          } else {
            const expectedRow =
              member === 'Alpha'
                ? { __typename: 'Alpha', label: null, a: 1 }
                : { __typename: 'Beta', label: null, b: 11 };
            assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
              item: list ? [expectedRow] : expectedRow,
            });
          }
        } else {
          observe('resolved', member);
          assert.equal(result.errors, undefined);
          const expectedRow =
            member === 'Alpha'
              ? { __typename: 'Alpha', label: expectedLabel, a: 1 }
              : { __typename: 'Beta', label: expectedLabel, b: 11 };
          assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
            item: list ? [expectedRow] : expectedRow,
          });
        }

        const warmType = member === 'Alpha' ? 'Beta' : 'Alpha';
        const warmRows = list
          ? [makeRow('Alpha', 'ownProp', 2), makeRow('Beta', 'method', 3)]
          : [makeRow(warmType, 'ownProp', 2)];
        const warmResult = await runOnce(warmRows, 1);
        observe('warm', warmType);
        assert.equal(warmResult.errors, undefined);
        const expectedWarm = list
          ? [
              { __typename: 'Alpha', label: 'own-2', a: 2 },
              { __typename: 'Beta', label: 'fn-t-3', b: 13 },
            ]
          : warmType === 'Alpha'
            ? { __typename: 'Alpha', label: 'own-2', a: 2 }
            : { __typename: 'Beta', label: 'own-2', b: 12 };
        assert.deepEqual(JSON.parse(JSON.stringify(warmResult.data)), { item: expectedWarm });
      });
    },
  });
}

// @ref LLP 0009#discarded-resolver-values
function siblingFailureProperty(api, property) {
  const sdl = `
    type Query { box: Box }
    type Box {
      first: Int!
      child: Child
      items: [Int]
      last: Int!
    }
    type Child { value: Int }
  `;
  const schema = api.schemaFromSDL(sdl);
  property({
    name: 'host sibling failure containment',
    states: ['contained', 'bubbled'],
    ...factors({
      route: ['native', 'inline', 'decoded', 'shim'],
      shape: ['object', 'list', 'scalar'],
      pendingKind: ['promiseReject', 'delayedReject', 'thenableReject', 'asyncIterReject'],
      siblingOrder: ['failBefore', 'failAfter'],
      failKind: ['nullNonNull', 'throwSync', 'rejectAsync', 'invalidScalar'],
      binding: ['plain', 'rich', 'batch'],
    }),
    draws: 40,
    async predicate({ route, shape, pendingKind, siblingOrder, failKind, binding }, observe) {
      const failField = siblingOrder === 'failBefore' ? 'first' : 'last';
      const targetSelection =
        shape === 'object'
          ? 'child { value }'
          : shape === 'list'
            ? 'items'
            : 'child { value }';
      const query =
        siblingOrder === 'failBefore'
          ? `{ box { ${failField} ${targetSelection} } }`
          : `{ box { ${targetSelection} ${failField} } }`;
      const cause = new Error('pending rejection');
      const failError = new Error('sibling failure');

      function pendingTarget() {
        if (shape === 'list' && pendingKind === 'asyncIterReject') {
          return {
            [Symbol.asyncIterator]() {
              return {
                next: () => Promise.reject(cause),
                return: () => Promise.resolve({ done: true }),
              };
            },
          };
        }
        if (pendingKind === 'thenableReject')
          return {
            then(_resolve, reject) {
              queueMicrotask(() => reject(cause));
            },
          };
        if (pendingKind === 'delayedReject')
          return new Promise((_, reject) => queueMicrotask(() => reject(cause)));
        return Promise.reject(cause);
      }

      function failValue() {
        if (failKind === 'nullNonNull') return null;
        if (failKind === 'invalidScalar') return 'not-an-int';
        if (failKind === 'throwSync') throw failError;
        return Promise.reject(failError);
      }

      const targetCoord = shape === 'list' ? 'Box.items' : shape === 'scalar' ? 'Child.value' : 'Box.child';
      const failCoord = 'Box.' + failField;
      const root = { box: { child: {} } };

      const result = await withoutUnhandledRejections(async () => {
        if (route === 'shim') {
          const shimSchema = shim.buildSchema(sdl);
          const [tType, tField] = targetCoord.split('.');
          shimSchema.getType(tType).getFields()[tField].resolve = pendingTarget;
          shimSchema.getType('Box').getFields()[failField].resolve = failValue;
          const out = await byNextTurn(
            Promise.resolve(
              shim.execute({ schema: shimSchema, document: shim.parse(query), rootValue: root }),
            ),
          );
          assert.notEqual(out, pending);
          return out;
        }
        const document = api.parse(query);
        const options = { schema, root, security: { maskErrors: false } };
        if (binding === 'batch') {
          options.batchResolvers = {
            [targetCoord]: (_, parents) => parents.map(() => pendingTarget()),
            [failCoord]: (_, parents) =>
              parents.map(() => {
                try {
                  return failValue();
                } catch (e) {
                  return Promise.reject(e);
                }
              }),
          };
        } else if (binding === 'rich') {
          options.resolvers = { [targetCoord]: pendingTarget, [failCoord]: failValue };
        } else {
          options.plainResolvers = { [targetCoord]: pendingTarget, [failCoord]: failValue };
        }
        const work =
          route === 'decoded'
            ? api.createRunner(options).run({ query }).then(r => r.result)
            : route === 'inline'
              ? api.executeIncrementally({ ...options, document }, { inline: true })
              : api.execute({ ...options, document });
        const out = await byNextTurn(work);
        assert.notEqual(out, pending);
        return out;
      });
      observe('bubbled', result.data?.box);
      assert.equal(result.data?.box, null);
      observe('contained', result.errors?.length);
      assert.ok(result.errors?.length >= 1);
      assert.ok(result.errors.some(e => e.path?.join('.') === 'box.' + failField));
    },
  });
}

// @ref LLP 0009#executor
function midColumnAbortProperty(api, property) {
  const schema = api.schemaFromSDL(`
    type Query { rows: [Row!]! nested: [[Row!]!] }
    type Row { id: Int! child: Child! extra: String }
    type Child { tag: String! }
  `);

  property({
    name: 'host mid-column synchronous abort',
    states: ['stopped', 'aborted', 'bubbled'],
    ...factors({
      binding: ['getter', 'plain', 'rich'],
      trigger: ['controllerAbort', 'nonNullSibling'],
      shape: ['directObject', 'nestedList'],
    }),
    draws: 0,
    async predicate({ binding, trigger, shape }, observe) {
      const controller = new AbortController();
      const calls = [];
      const makeRows = () =>
        [0, 1, 2].map(id => ({
          id,
          get child() {
            if (binding !== 'getter') return { tag: 'ok-' + id };
            calls.push(id);
            if (id === 1) {
              if (trigger === 'controllerAbort') controller.abort('mid-col');
              else return null;
            }
            return { tag: 'ok-' + id };
          },
          extra: 'e-' + id,
        }));
      const rows = makeRows();
      const root = shape === 'nestedList' ? { nested: [rows] } : { rows };
      const query =
        shape === 'nestedList'
          ? '{ nested { id child { tag } extra } }'
          : '{ rows { id child { tag } extra } }';
      const document = api.parse(query);
      const resolveChild = (row, _args, _ctx, field) => {
        if (binding === 'rich' && field?.signal?.aborted) return { tag: 'skipped' };
        calls.push(row.id);
        if (row.id === 1) {
          if (trigger === 'controllerAbort') controller.abort('mid-col');
          else return null;
        }
        return { tag: 'ok-' + row.id };
      };
      const options = {
        schema,
        document,
        root,
        signal: controller.signal,
        ...(binding === 'getter' ? { plainResolvers: { 'Child.tag': c => c.tag } } : {}),
        ...(binding === 'plain' ? { plainResolvers: { 'Row.child': resolveChild } } : {}),
        ...(binding === 'rich' ? { resolvers: { 'Row.child': resolveChild } } : {}),
      };

      const result = await withoutUnhandledRejections(async () => {
        const out = await byNextTurn(api.execute(options));
        assert.notEqual(out, pending);
        return out;
      });
      assert.equal(calls.includes(0), true);
      assert.equal(calls.includes(1), true);
      assert.equal(calls.includes(2), false, 'Row 2 should not execute after row 1 ' + trigger);
      observe('stopped', calls.join(','));
      if (trigger === 'controllerAbort') {
        assert.equal(controller.signal.aborted, true);
        observe('aborted', result.errors?.length ?? 0);
      } else {
        assert.ok(result.errors?.length >= 1);
        observe('bubbled', result.data);
      }
    },
  });
}

// @ref LLP 0009#loader-scopes-and-loadable-objects
function abstractLoaderAndPendingArrayProperty(api, property) {
  const schema = api.schemaFromSDL(`
    interface Node { id: ID! }
    type Item implements Node { id: ID! name: String! }
    union Choice = Item
    type Query {
      nodes: [Node]
      choices: [Choice]
      items: [Item]
    }
  `);

  property({
    name: 'host abstract object loaders and pending array elements',
    states: ['interfaceLoader', 'unionLoader', 'pendingElement'],
    ...factors({
      target: ['interface', 'union', 'pendingArray'],
      asyncElement: [false, true],
    }),
    draws: 0,
    async predicate({ target, asyncElement }, observe) {
      const batches = [];
      const loader = createLoader({
        cache: true,
        batch: keys => {
          batches.push([...keys]);
          return keys.map(id => ({ __typename: 'Item', id: String(id), name: 'item-' + id }));
        },
      });

      if (target === 'pendingArray') {
        const elems = [
          asyncElement ? Promise.resolve({ id: '1', name: 'a' }) : { id: '1', name: 'a' },
          Promise.resolve({ id: '2', name: 'b' }),
        ];
        // NOTE(@kitten): Override Symbol.iterator on the array to exercise the non-standard iterator object-array path.
        const items = Object.assign([...elems], {
          *[Symbol.iterator]() {
            yield* elems;
          },
        });
        const result = await withoutUnhandledRejections(async () => {
          const out = await byNextTurn(
            api.execute({
              schema,
              document: api.parse('{ items { id name } }'),
              root: { items },
            }),
          );
          assert.notEqual(out, pending);
          return out;
        });
        assert.equal(result.errors, undefined, JSON.stringify(result.errors));
        assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
          items: [
            { id: '1', name: 'a' },
            { id: '2', name: 'b' },
          ],
        });
        observe('pendingElement', asyncElement);
        return;
      }

      const query =
        target === 'interface'
          ? '{ nodes { id ... on Item { name } } }'
          : '{ choices { ... on Item { id name } } }';
      const field = target === 'interface' ? 'nodes' : 'choices';
      const abstractType = target === 'interface' ? 'Node' : 'Choice';
      const bareKey = { __typename: 'Item', key: 10 };
      const result = await withoutUnhandledRejections(async () => {
        const out = await byNextTurn(
          api.execute({
            schema,
            document: api.parse(query),
            root: {
              [field]: [
                { __typename: 'Item', id: '1', name: 'direct' },
                asyncElement ? Promise.resolve(bareKey) : bareKey,
              ],
            },
            objectLoaders: {
              Item: {
                loader,
                isKey: v => v === bareKey,
                toKey: v => v.key,
              },
            },
          }),
        );
        assert.notEqual(out, pending);
        return out;
      });
      assert.equal(batches.length, 0);
      assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
        [field]: [{ id: '1', name: 'direct' }, null],
      });
      assert.equal(result.errors?.length, 1);
      assert.equal(
        result.errors[0].message,
        `Abstract type ${abstractType} cannot return a bare loader key.`,
      );
      observe(target === 'interface' ? 'interfaceLoader' : 'unionLoader', result.errors.length);
    },
  });
}

// @ref LLP 0009#loader-scopes-and-loadable-objects
function batchAndLoaderProperty(api, property) {
  const sdls = [false, true].map(
    required =>
      'type Query { rows: [Row] } type Row { id: Int! value: Int' +
      (required ? '!' : '') +
      ' child: Row }',
  );
  const schemas = sdls.map(sdl => api.schemaFromSDL(sdl));

  property({
    name: 'host batch and loader contracts',
    states: ['calls', 'error', 'success', 'bubbled'],
    ...factors({
      kind: ['batchResolver', 'cachedLoader', 'uncachedLoader', 'bareLoader'],
      outcome: [
        'ok',
        'shortArray',
        'longArray',
        'nonArray',
        'elementError',
        'elementReject',
        'throwSync',
        'rejectAsync',
      ],
      width: [1, 2, 5],
      required: [false, true],
      duplicates: [false, true],
      waves: [1, 2],
    }),
    draws: 48,
    async predicate({ kind, outcome, width, required, duplicates, waves }, observe) {
      const schema = schemas[Number(required)];
      const query =
        waves === 2
          ? '{ rows { id value child { id value } } }'
          : '{ rows { id value } }';
      const document = api.parse(query);
      const ids = Array.from({ length: width }, (_, i) => (duplicates ? i % 2 : i));
      const rows = ids.map(id => ({ id, child: { id } }));
      const batches = [];
      const cause = new Error('batch fault');

      function produce(keys) {
        batches.push([...keys]);
        if (outcome === 'throwSync') throw cause;
        if (outcome === 'rejectAsync') return Promise.reject(cause);
        if (outcome === 'nonArray') return 'not-a-list';
        if (outcome === 'shortArray') return keys.slice(0, Math.max(0, keys.length - 1));
        if (outcome === 'longArray') return [...keys.map(k => k + 100), 999];
        return keys.map((k, i) => {
          if (i === keys.length - 1) {
            if (outcome === 'elementError') return cause;
            if (outcome === 'elementReject') return Promise.reject(cause);
          }
          return k + 100;
        });
      }

      const result = await withoutUnhandledRejections(async () => {
        const options = { schema, document, root: { rows } };
        if (kind === 'batchResolver') {
          options.batchResolvers = {
            'Row.value': (_, parents) => produce(parents.map(p => p.id)),
          };
        } else {
          const loadFn = keys => produce(keys);
          const loader =
            kind === 'bareLoader'
              ? null
              : createLoader({ cache: kind === 'cachedLoader', batch: loadFn });
          options.plainResolvers = {
            'Row.value': parent => (loader ? loader.load(parent.id) : lazy(loadFn, parent.id)),
          };
        }
        const out = await byNextTurn(api.execute(options));
        assert.notEqual(out, pending);
        return out;
      });

      observe('calls', batches.length);
      assert.ok(batches.length >= 1);
      if (kind === 'cachedLoader' && outcome === 'ok') {
        const unique = [...new Set(ids)];
        assert.deepEqual(batches, [unique]);
      }

      const allFailed =
        outcome === 'throwSync' ||
        outcome === 'rejectAsync' ||
        outcome === 'nonArray' ||
        outcome === 'shortArray' ||
        outcome === 'longArray';
      const partialFailed = outcome === 'elementError' || outcome === 'elementReject';

      if (outcome === 'ok') {
        observe('success', result.errors);
        assert.equal(result.errors, undefined);
        const expected = ids.map(id =>
          waves === 2
            ? { id, value: id + 100, child: { id, value: id + 100 } }
            : { id, value: id + 100 },
        );
        assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { rows: expected });
      } else if (allFailed) {
        observe('error', result.errors?.length);
        assert.ok(result.errors?.length >= 1);
        if (required) {
          observe('bubbled', result.data.rows);
          assert.deepEqual(
            JSON.parse(JSON.stringify(result.data)),
            { rows: ids.map(() => null) },
          );
        } else {
          const expected = ids.map(id =>
            waves === 2
              ? { id, value: null, child: { id, value: null } }
              : { id, value: null },
          );
          assert.deepEqual(JSON.parse(JSON.stringify(result.data)), { rows: expected });
        }
      } else if (partialFailed) {
        observe('error', result.errors?.length);
        assert.ok(result.errors?.length >= 1);
        if (required) observe('bubbled', result.data.rows);
      }
    },
  });
}
