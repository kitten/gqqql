// @ref LLP 0010#execution-and-validation-decisions
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { getSelection } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { createGraphQL, graphqlTransportWs } from '@gqqql/runtime';
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { specifiedRules, validate } from '@gqqql/validation';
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

export function executionCombinationProperties({ property }) {
  incrementalMatrixProperty(property);
  fieldPolicyMatrixProperty(property);
  fragmentArgSelectionProperty(property);
  coercionHostMatrixProperty(property);
  mergeConflictMatrixProperty(property);
  shimExecutionHostMatrixProperty(property);
  runtimeHookFailureMatrixProperty(property);
}

function parseSseFrames(text) {
  return text
    .split('\n\n')
    .map(block => block.split('\n').find(line => line.startsWith('data: ')))
    .filter(Boolean)
    .map(line => JSON.parse(line.slice(6)));
}

function parseMultipartFrames(text, contentType) {
  const match = /boundary="?([^";]+)"?/i.exec(contentType ?? '');
  assert.ok(match, 'Missing multipart boundary: ' + contentType);
  const boundary = '--' + match[1];
  const parts = text.split(boundary).slice(1);
  const frames = [];
  for (const part of parts) {
    if (part.startsWith('--')) break;
    const split = part.indexOf('\r\n\r\n');
    if (split < 0) continue;
    const body = part.slice(split + 4).replace(/\r\n$/, '');
    if (body) frames.push(JSON.parse(body));
  }
  return frames;
}

function applyIncrementalFrames(frames) {
  assert.ok(frames.length >= 1, 'Expected at least one frame');
  const first = frames[0];
  const root = first.data ? structuredClone(first.data) : first.data;
  const active = new Map();
  const errors = [...(first.errors ?? [])];
  for (const entry of first.pending ?? []) active.set(entry.id, entry);
  for (const frame of frames.slice(1)) {
    for (const entry of frame.pending ?? []) active.set(entry.id, entry);
    for (const patch of frame.incremental ?? []) {
      const target = active.get(patch.id);
      assert.ok(target, 'Patch for unknown pending id ' + patch.id);
      if (patch.errors) errors.push(...patch.errors);
      let cursor = root;
      for (const segment of target.path) cursor = cursor?.[segment];
      if (patch.items) {
        const start = patch.subPath?.[0] ?? cursor.length;
        for (let i = 0; i < patch.items.length; i++) cursor[start + i] = patch.items[i];
      } else if (patch.data && cursor && typeof cursor === 'object') {
        Object.assign(cursor, structuredClone(patch.data));
      }
    }
    for (const done of frame.completed ?? []) {
      assert.ok(active.delete(done.id), 'Completed unknown pending id ' + done.id);
      if (done.errors) errors.push(...done.errors);
    }
  }
  assert.equal(active.size, 0, 'Uncompleted pending incremental deliveries');
  return { data: root, errors };
}

function incrementalMatrixProperty(property) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(`
    type Query { box: Box }
    type Mutation { box: Box }
    type Box {
      id: Int!
      note: String
      strict: String!
      extra: String
      items: [Item]
      strictItems: [Item!]
    }
    type Item { id: Int! detail: String required: String! }
  `);

  property({
    name: 'incremental directive and failure matrix',
    states: ['initial', 'assembled', 'failure', 'cancelled', 'closed'],
    ...factors({
      operation: ['query', 'mutation'],
      pattern: [
        'defer',
        'deferOmitted',
        'deferNullIf',
        'deferDisabled',
        'stream',
        'streamDisabled',
        'nestedDefer',
        'deferInStream',
        'streamInDefer',
        'siblingDefers',
      ],
      transport: ['direct', 'inline', 'sse', 'multipart'],
      source: ['array', 'syncIter', 'asyncIter'],
      failure: [
        'none',
        'deferredNullable',
        'deferredRequired',
        'streamItemNullable',
        'streamItemRequired',
        'streamSource',
        'earlyCancel',
      ],
      initialCount: [0, 1, 2],
    }),
    draws: 48,
    async predicate({ operation, pattern, transport, source, failure, initialCount }, observe) {
      const deferField = failure === 'deferredRequired' ? 'strict' : 'note';
      const itemField = failure === 'streamItemRequired' ? 'required' : 'detail';
      const listField = failure === 'streamItemRequired' ? 'strictItems' : 'items';
      const usesStream =
        pattern === 'stream' ||
        pattern === 'streamDisabled' ||
        pattern === 'deferInStream' ||
        pattern === 'streamInDefer';
      const streamActive = usesStream && pattern !== 'streamDisabled';
      const deferActive =
        pattern === 'defer' ||
        pattern === 'deferOmitted' ||
        pattern === 'nestedDefer' ||
        pattern === 'deferInStream' ||
        pattern === 'streamInDefer' ||
        pattern === 'siblingDefers';

      let body;
      switch (pattern) {
        case 'defer':
        case 'deferOmitted':
        case 'deferNullIf':
          body = `id ... @defer(if: $on, label: "D1") { ${deferField} }`;
          break;
        case 'deferDisabled':
          body = `id ... @defer(if: false, label: "D1") { ${deferField} }`;
          break;
        case 'stream':
          body = `id ${listField} @stream(if: $on, initialCount: ${initialCount}, label: "S1") { id ${itemField} }`;
          break;
        case 'streamDisabled':
          body = `id ${listField} @stream(if: false, initialCount: ${initialCount}, label: "S1") { id ${itemField} }`;
          break;
        case 'nestedDefer':
          body = `id ... @defer(label: "D1") { ${deferField} ... @defer(label: "D2") { extra } }`;
          break;
        case 'deferInStream':
          body = `id ${listField} @stream(initialCount: ${initialCount}, label: "S1") { id ... @defer(label: "D1") { ${itemField} } }`;
          break;
        case 'streamInDefer':
          body = `id ... @defer(label: "D1") { ${deferField} ${listField} @stream(initialCount: ${initialCount}, label: "S1") { id ${itemField} } }`;
          break;
        case 'siblingDefers':
          body = `id ... @defer(label: "D1") { ${deferField} } ... @defer(label: "D2") { extra }`;
          break;
      }
      const usesOn = pattern === 'defer' || pattern === 'stream';
      const nullableOn = pattern === 'deferOmitted' || pattern === 'deferNullIf';
      const varDecl = usesOn ? '($on: Boolean! = true)' : nullableOn ? '($on: Boolean)' : '';
      const variables = pattern === 'deferNullIf' ? { on: null } : undefined;
      const query = `${operation} Run${varDecl} { box { ${body} } }`;
      const document = api.parse(query);
      assert.deepEqual(api.validate(schema, document), []);

      let closed = 0;
      const itemCount = 3;
      const itemCause = new Error('item fault');
      const sourceCause = new Error('source fault');
      const rawItems = Array.from({ length: itemCount }, (_, i) => ({
        id: i,
        detail: () =>
          i === 2 && failure === 'streamItemNullable'
            ? Promise.reject(itemCause)
            : 'd-' + i,
        required: () =>
          i === 2 && failure === 'streamItemRequired'
            ? Promise.reject(itemCause)
            : 'r-' + i,
      }));

      function makeIterable() {
        if (source === 'array') return rawItems;
        const asyncMode = source === 'asyncIter';
        let i = 0;
        const iterator = {
          next() {
            if (i === 2 && failure === 'streamSource') {
              i++;
              if (asyncMode) return Promise.reject(sourceCause);
              throw sourceCause;
            }
            const step = i < rawItems.length ? { done: false, value: rawItems[i++] } : { done: true };
            return asyncMode ? Promise.resolve(step) : step;
          },
          return() {
            closed++;
            return asyncMode ? Promise.resolve({ done: true }) : { done: true };
          },
        };
        return { [asyncMode ? Symbol.asyncIterator : Symbol.iterator]: () => iterator };
      }

      const deferCause = new Error('defer fault');
      const box = {
        id: 7,
        note: () => (failure === 'deferredNullable' ? Promise.reject(deferCause) : 'ok-note'),
        strict: () => (failure === 'deferredRequired' ? Promise.reject(deferCause) : 'ok-strict'),
        extra: 'ok-extra',
        items: usesStream ? makeIterable() : [],
        strictItems: usesStream ? makeIterable() : [],
      };
      const root = { box };
      const controller = new AbortController();

      await withoutUnhandledRejections(async () => {
        if (failure === 'earlyCancel' && transport === 'direct' && (streamActive || deferActive)) {
          const out = await api.executeIncrementally({ schema, document, root, variables });
          if (operation === 'mutation') {
            assert.equal('next' in out, false, 'Mutations must inline nested incremental work');
            observe('initial', false);
            observe('cancelled', closed);
            return;
          }
          if ('next' in out) {
            try {
              const first = await byNextTurn(out.next());
              assert.notEqual(first, pending);
              observe('initial', first.value.hasNext);
              const done = await byNextTurn(out.return());
              assert.equal(done.done, true);
              observe('cancelled', closed);
            } finally {
              await closeQuietly(out);
            }
          } else {
            observe('initial', false);
            observe('cancelled', closed);
          }
          if (source !== 'array' && usesStream && pattern !== 'streamInDefer' && initialCount < itemCount) {
            observe('closed', closed);
            assert.equal(closed, 1);
          }
          return;
        }

        let frames;
        if (transport === 'inline') {
          const out = await byNextTurn(
            api.executeIncrementally({ schema, document, root, variables }, { inline: true }),
          );
          assert.notEqual(out, pending);
          frames = [out];
        } else if (transport === 'direct') {
          const out = await api.executeIncrementally({ schema, document, root, variables });
          if ('next' in out) {
            frames = [];
            try {
              for (let i = 0; i < 32; i++) {
                const read = await byNextTurn(out.next());
                assert.notEqual(read, pending);
                if (read.done) break;
                frames.push(read.value);
              }
            } finally {
              await closeQuietly(out);
            }
          } else {
            frames = [out];
          }
        } else {
          const accept = transport === 'sse' ? 'text/event-stream' : 'multipart/mixed';
          const runner = api.createRunner({
            schema,
            root,
            security: { maskErrors: false },
          });
          const response = await createFetchHandler(runner)(
            post(variables ? { query, variables } : { query }, accept, controller.signal),
          );
          const ct = response.headers.get('content-type') ?? '';
          const text = await byNextTurn(response.text());
          assert.notEqual(text, pending);
          frames = ct.startsWith('text/event-stream')
            ? parseSseFrames(text)
            : ct.startsWith('multipart/mixed')
              ? parseMultipartFrames(text, ct)
              : [JSON.parse(text)];
          const expectedStatus =
            transport !== 'sse' && frames.length === 1 && frames[0].errors?.length ? 294 : 200;
          assert.equal(response.status, expectedStatus);
        }

        observe('initial', frames.length);
        const assembled = applyIncrementalFrames(frames);

        const triggeredDeferNullIf = pattern === 'deferNullIf';
        const triggeredDeferFault =
          !triggeredDeferNullIf &&
          (failure === 'deferredNullable' || failure === 'deferredRequired') &&
          pattern !== 'stream' &&
          pattern !== 'streamDisabled' &&
          pattern !== 'deferInStream';
        const triggeredStreamItemFault =
          (failure === 'streamItemNullable' || failure === 'streamItemRequired') && usesStream;
        const triggeredSourceFault = failure === 'streamSource' && usesStream && source !== 'array';
        const hasFault =
          triggeredDeferNullIf ||
          triggeredDeferFault ||
          triggeredStreamItemFault ||
          triggeredSourceFault;

        if (!hasFault) {
          observe('assembled', assembled.errors.length);
          assert.deepEqual(assembled.errors, []);
          assert.equal(assembled.data.box.id, 7);
          if (usesStream) {
            assert.deepEqual(
              assembled.data.box[listField].map(row => row.id),
              [0, 1, 2],
            );
          }
        } else {
          observe('failure', assembled.errors.map(e => e.path));
          assert.ok(assembled.errors.length >= 1, 'Expected GraphQL error for fault ' + failure);
          if (triggeredDeferNullIf) {
            assert.equal(assembled.data.box, null);
            assert.equal(assembled.errors[0].message, 'Expected a non-null input value.');
            assert.deepEqual(assembled.errors[0].path, ['box']);
            assert.deepEqual(assembled.errors[0].extensions, { inputPath: ['if'] });
          }
          if (triggeredSourceFault) {
            const detachedStream =
              operation === 'query' &&
              transport !== 'inline' &&
              streamActive &&
              initialCount <= 2;
            if (source === 'asyncIter' || detachedStream) {
              observe('closed', closed);
              assert.equal(closed, 1);
            }
          }
        }
      });
    },
  });
}

// @ref LLP 0018#before-execution
// @ref LLP 0017#fragment-argument-semantics
function fieldPolicyMatrixProperty(property) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const schema = api.schemaFromSDL(
    `
    type Query { ping: Int scope: Scope }
    type Mutation { write: Int scope: Scope }
    interface Scope { rows(n: Int, ids: [ID!]): [Row] weight: Int }
    type Alpha implements Scope { rows(n: Int, ids: [ID!]): [Row] weight: Int }
    type Beta implements Scope { rows(n: Int, ids: [ID!]): [Row] weight: Int }
    type Row { id: Int }
  `,
    {
      fieldPolicies: {
        'Scope.rows': {
          pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 4 },
          bulkIds: { argument: 'ids', maxIds: 3 },
        },
        'Alpha.weight': { costWeight: 3 },
        'Beta.weight': { costWeight: 5 },
      },
    },
  );

  property({
    name: 'field policy and fragment argument cost matrix',
    states: ['admitted', 'cost rejected', 'input rejected', 'warm'],
    ...factors({
      operation: ['query', 'mutation'],
      spreadKind: ['direct', 'inline', 'fragmentArgs', 'nestedFragmentArgs', 'fragmentDefault'],
      policy: ['weight', 'pagination', 'bulkIds', 'combined'],
      size: ['omitted', 'null', 'zero', 'default', 'overMax', 'negative'],
      condition: ['always', 'includeTrue', 'includeFalse', 'skipTrue'],
      budget: ['exact', 'under', 'over'],
    }),
    draws: 48,
    async predicate({ operation, spreadKind, policy, size, condition, budget }, observe) {
      const active = condition === 'always' || condition === 'includeTrue';
      const directive =
        condition === 'always'
          ? ''
          : condition === 'includeTrue'
            ? ' @include(if: $flag)'
            : condition === 'includeFalse'
              ? ' @include(if: $flag)'
              : ' @skip(if: $flag)';
      const flagValue = condition === 'includeTrue' || condition === 'skipTrue';

      const sizeVal = {
        omitted: undefined,
        null: null,
        zero: 0,
        default: 2,
        overMax: 7,
        negative: -1,
      }[size];
      const idsArg = policy === 'bulkIds' || policy === 'combined';
      const idsVal = size === 'overMax' ? ['a', 'b', 'c', 'd'] : ['a', 'b'];

      const usesRows = policy !== 'weight';
      const usesN = usesRows && spreadKind !== 'fragmentDefault';
      const usesIds = idsArg;
      const fragUsesN = usesRows && (spreadKind === 'fragmentArgs' || spreadKind === 'nestedFragmentArgs');
      const fragDefaultN = usesRows && spreadKind === 'fragmentDefault';
      const rowsArgs =
        fragUsesN || fragDefaultN
          ? usesIds
            ? '(n: $fn, ids: $fids)'
            : '(n: $fn)'
          : usesIds
            ? '(n: $n, ids: $ids)'
            : '(n: $n)';

      const leafSelection =
        policy === 'weight'
          ? `weight${directive}`
          : policy === 'pagination'
            ? `rows${rowsArgs}${directive} { id }`
            : policy === 'bulkIds'
              ? `rows${rowsArgs}${directive} { id }`
              : `weight${directive} rows${rowsArgs}${directive} { id }`;

      let scopeSelection;
      let fragments = '';
      if (spreadKind === 'direct') {
        scopeSelection = leafSelection;
      } else if (spreadKind === 'inline') {
        scopeSelection = `... on Scope { ${leafSelection} }`;
      } else if (spreadKind === 'fragmentArgs') {
        const pass = [
          ...(fragUsesN ? ['fn: $n'] : []),
          ...(usesIds ? ['fids: $ids'] : []),
        ].join(', ');
        const decl = [
          ...(fragUsesN ? ['$fn: Int'] : []),
          ...(usesIds ? ['$fids: [ID!]'] : []),
        ].join(', ');
        scopeSelection = pass ? `...F(${pass})` : '...F';
        fragments = `fragment F${decl ? `(${decl})` : ''} on Scope { ${leafSelection} }`;
      } else if (spreadKind === 'nestedFragmentArgs') {
        const passOuter = [
          ...(fragUsesN ? ['on: $n'] : []),
          ...(usesIds ? ['oids: $ids'] : []),
        ].join(', ');
        const declOuter = [
          ...(fragUsesN ? ['$on: Int'] : []),
          ...(usesIds ? ['$oids: [ID!]'] : []),
        ].join(', ');
        const passInner = [
          ...(fragUsesN ? ['fn: $on'] : []),
          ...(usesIds ? ['fids: $oids'] : []),
        ].join(', ');
        const declInner = [
          ...(fragUsesN ? ['$fn: Int'] : []),
          ...(usesIds ? ['$fids: [ID!]'] : []),
        ].join(', ');
        scopeSelection = passOuter ? `...Outer(${passOuter})` : '...Outer';
        fragments =
          `fragment Outer${declOuter ? `(${declOuter})` : ''} on Scope { ...F${passInner ? `(${passInner})` : ''} } ` +
          `fragment F${declInner ? `(${declInner})` : ''} on Scope { ${leafSelection} }`;
      } else {
        const pass = usesIds ? '(fids: $ids)' : '';
        const decl = [
          ...(fragDefaultN ? ['$fn: Int = 3'] : []),
          ...(usesIds ? ['$fids: [ID!]'] : []),
        ].join(', ');
        scopeSelection = `...F${pass}`;
        fragments = `fragment F${decl ? `(${decl})` : ''} on Scope { ${leafSelection} }`;
      }

      const varDecls = [
        ...(usesN ? ['$n: Int'] : []),
        ...(usesIds ? ['$ids: [ID!]'] : []),
        ...(condition !== 'always' ? ['$flag: Boolean!'] : []),
      ].join(', ');
      const prefix = operation === 'mutation' ? 'write ' : 'ping ';
      const query = `${operation} Op${varDecls ? `(${varDecls})` : ''} { ${prefix}scope { ${scopeSelection} } } ${fragments}`;
      assert.deepEqual(api.validate(schema, api.parse(query)), []);

      const effectiveN =
        spreadKind === 'fragmentDefault'
          ? 3
          : sizeVal === undefined || sizeVal === null
            ? 2
            : Math.min(sizeVal, 4);
      const inputRejected =
        active &&
        policy !== 'weight' &&
        ((spreadKind !== 'fragmentDefault' && size === 'negative') || (idsArg && idsVal.length > 3));

      let total = 2;
      if (active) {
        if (policy === 'weight' || policy === 'combined') {
          total += 3 + 5;
        }
        if (policy !== 'weight') {
          const clamped = Math.max(0, effectiveN);
          const perBranch = Math.max(1, clamped) + clamped;
          total += 2 * perBranch;
        }
      }

      const maxOperationCost = budget === 'under' ? total - 1 : budget === 'exact' ? total : total + 5;
      let writes = 0;
      let scopeCalls = 0;
      const runner = api.createRunner({
        schema,
        security: { limits: { maxOperationCost } },
        plainResolvers: {
          'Query.ping': () => 1,
          'Mutation.write': () => ++writes,
          'Query.scope': () => {
            scopeCalls++;
            return { __typename: 'Alpha', weight: 1, rows: [] };
          },
          'Mutation.scope': () => {
            scopeCalls++;
            return { __typename: 'Beta', weight: 2, rows: [] };
          },
        },
      });

      const variables = {
        ...(sizeVal !== undefined && { n: sizeVal }),
        ...(idsArg && { ids: idsVal }),
        ...(condition !== 'always' && { flag: flagValue }),
      };

      for (const pass of [0, 1]) {
        writes = 0;
        scopeCalls = 0;
        const { phase, result } = await runner.run({ query, variables });
        if (pass === 1) observe('warm', phase);
        if (inputRejected) {
          observe('input rejected', result.errors?.[0]?.extensions?.code);
          assert.equal(phase, 'input');
          assert.equal(result.errors?.[0]?.extensions?.code, 'INPUT_LIMIT_EXCEEDED');
          assert.equal(writes, 0);
          assert.equal(scopeCalls, 0);
        } else if (budget === 'under') {
          observe('cost rejected', result.errors?.[0]?.extensions?.code);
          assert.equal(phase, 'input');
          assert.equal(result.errors?.[0]?.extensions?.code, 'OPERATION_LIMIT_EXCEEDED');
          assert.equal(writes, 0);
          assert.equal(scopeCalls, 0);
        } else {
          observe('admitted', phase);
          assert.equal(phase, 'execution');
          assert.equal(result.errors, undefined);
          assert.equal(writes, operation === 'mutation' ? 1 : 0);
          assert.equal(scopeCalls, 1);
        }
      }
    },
  });
}

// @ref LLP 0009#operation-recipes
// @ref LLP 0011#variable-and-argument-adaptation
// @ref LLP 0009#resolver-selections
function fragmentArgSelectionProperty(property) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const schema = api.schemaFromSDL(`
    type Query { box: Box }
    type Box {
      shown: String
      hidden: String
      num(v: Float): Float
    }
  `);

  property({
    name: 'fragment argument selection defaults and signed zero',
    states: ['omitted', 'explicit', 'signedZero', 'warm'],
    ...factors({
      onArg: ['omitted', 'true', 'false'],
      offArg: ['omitted', 'true', 'false'],
      signedZero: [false, true],
      reuse: [false, true],
    }),
    draws: 0,
    async predicate({ onArg, offArg, signedZero, reuse }, observe) {
      const args = [];
      if (onArg !== 'omitted') args.push('on: ' + onArg);
      if (offArg !== 'omitted') args.push('off: ' + offArg);
      const spread = args.length ? `...F(${args.join(', ')})` : '...F';
      const zeroSpreads = signedZero ? ' ...Z(v: 0.0) ...ZNeg(v: -0.0)' : '';
      const query = `
        query { box { ${spread}${zeroSpreads} } }
        fragment F($on: Boolean = true, $off: Boolean = false, $opt: Float) on Box {
          shown @include(if: $on)
          hidden @skip(if: $off)
          optNum: num(v: $opt)
        }
        ${
          signedZero
            ? `
          fragment Z($v: Float = 0.0) on Box { pos: num(v: $v) }
          fragment ZNeg($v: Float = 0.0) on Box { neg: num(v: $v) }
        `
            : ''
        }
      `;
      const document = api.parse(query);
      assert.deepEqual(api.validate(schema, document), []);

      const expectShown = onArg !== 'false';
      const expectHidden = offArg !== 'true';

      async function runOnce() {
        const seenSelection = {};
        const received = {};
        const result = await api.execute({
          schema,
          document,
          resolvers: {
            'Query.box': (_parent, _args, _ctx, field) => {
              const sel = getSelection(field);
              seenSelection.shown = sel.has('shown');
              seenSelection.hidden = sel.has('hidden');
              seenSelection.names = [...sel.names()];
              return {};
            },
            'Box.shown': () => 'yes',
            'Box.hidden': () => 'also',
            'Box.num': (_parent, fieldArgs, _ctx, field) => {
              received[field.responseKey] = fieldArgs.v;
              return fieldArgs.v;
            },
          },
        });
        assert.equal(result.errors, undefined, JSON.stringify(result.errors));
        assert.equal(seenSelection.shown, expectShown);
        assert.equal(seenSelection.hidden, expectHidden);
        assert.equal(result.data.box.shown, expectShown ? 'yes' : undefined);
        assert.equal(result.data.box.hidden, expectHidden ? 'also' : undefined);
        if (signedZero) {
          assert.equal(Object.is(received.pos, 0), true);
          assert.equal(Object.is(received.neg, -0), true);
          observe('signedZero', true);
        }
      }

      await runOnce();
      observe(onArg === 'omitted' || offArg === 'omitted' ? 'omitted' : 'explicit', true);
      if (reuse) {
        await runOnce();
        observe('warm', true);
      }
    },
  });
}

function coercionHostMatrixProperty(property) {
  const api = createGraphQL();
  const sdl = `
    enum Color { RED BLUE }
    input Box { n: Int! opt: Int = 5 }
    input Choice @oneOf { a: Int b: String }
    type Query {
      scalar(v: Int!): Int
      en(v: Color!): Color
      list(v: [Int!]!): [Int]
      nested(v: [[Int!]!]!): [[Int]]
      obj(v: Box!): Int
      one(v: Choice!): String
    }
  `;
  const nativeSchema = api.schemaFromSDL(sdl);
  const shimSchema = shim.buildSchema(sdl);

  property({
    name: 'coercion host and input matrix',
    states: ['accepted', 'rejected', 'warm'],
    ...factors({
      surface: ['native', 'decoded', 'shim'],
      inputShape: ['scalar', 'enum', 'list', 'nestedList', 'inputObject', 'oneOf'],
      origin: ['variable', 'literal', 'defaultValue'],
      hostKind: ['plain', 'nullProto', 'getter', 'singletonList'],
      validity: ['valid', 'nullValue', 'wrongType', 'missingRequired', 'extraField'],
      warm: [false, true],
    }),
    draws: 48,
    async predicate({ surface, inputShape, origin, hostKind, validity, warm }, observe) {
      const typeName = {
        scalar: 'Int!',
        enum: 'Color!',
        list: '[Int!]!',
        nestedList: '[[Int!]!]!',
        inputObject: 'Box!',
        oneOf: 'Choice!',
      }[inputShape];
      const fieldName = {
        scalar: 'scalar',
        enum: 'en',
        list: 'list',
        nestedList: 'nested',
        inputObject: 'obj',
        oneOf: 'one',
      }[inputShape];

      function makeValidValue() {
        switch (inputShape) {
          case 'scalar':
            return 7;
          case 'enum':
            return 'RED';
          case 'list':
            return hostKind === 'singletonList' ? 7 : [7, 8];
          case 'nestedList':
            return hostKind === 'singletonList' ? 7 : [[7], [8, 9]];
          case 'inputObject':
            return { n: 7 };
          case 'oneOf':
            return { a: 7 };
        }
      }

      function expectedCoerced() {
        switch (inputShape) {
          case 'scalar':
            return 7;
          case 'enum':
            return 'RED';
          case 'list':
            return hostKind === 'singletonList' ? [7] : [7, 8];
          case 'nestedList':
            return hostKind === 'singletonList' ? [[7]] : [[7], [8, 9]];
          case 'inputObject':
            return { n: 7, opt: 5 };
          case 'oneOf':
            return { a: 7 };
        }
      }

      function makeInvalidValue() {
        if (validity === 'nullValue') return null;
        if (validity === 'missingRequired') {
          if (inputShape === 'inputObject') return { opt: 2 };
          if (inputShape === 'oneOf') return {};
          return undefined;
        }
        if (validity === 'extraField') {
          if (inputShape === 'inputObject') return { n: 7, nope: 1 };
          if (inputShape === 'oneOf') return { a: 7, b: 'x' };
          return 'bad';
        }
        switch (inputShape) {
          case 'scalar':
            return 'not-int';
          case 'enum':
            return 'GREEN';
          case 'list':
            return [7, 'bad'];
          case 'nestedList':
            return [[7], ['bad']];
          case 'inputObject':
            return { n: 'bad' };
          case 'oneOf':
            return { a: 'bad' };
        }
      }

      function wrapHost(raw) {
        if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
        if (hostKind === 'nullProto') return Object.assign(Object.create(null), raw);
        if (hostKind === 'getter') {
          const obj = {};
          for (const [k, v] of Object.entries(raw)) {
            Object.defineProperty(obj, k, { enumerable: true, get: () => v });
          }
          return obj;
        }
        return raw;
      }

      function literalText(valid) {
        if (valid) {
          switch (inputShape) {
            case 'scalar':
              return '7';
            case 'enum':
              return 'RED';
            case 'list':
              return hostKind === 'singletonList' ? '7' : '[7, 8]';
            case 'nestedList':
              return hostKind === 'singletonList' ? '7' : '[[7], [8, 9]]';
            case 'inputObject':
              return '{ n: 7 }';
            case 'oneOf':
              return '{ a: 7 }';
          }
        }
        if (validity === 'nullValue') return 'null';
        if (validity === 'missingRequired') {
          if (inputShape === 'inputObject') return '{ opt: 2 }';
          if (inputShape === 'oneOf') return '{}';
          return 'null';
        }
        if (validity === 'extraField') {
          if (inputShape === 'inputObject') return '{ n: 7, nope: 1 }';
          if (inputShape === 'oneOf') return '{ a: 7, b: "x" }';
          return '"bad"';
        }
        return inputShape === 'enum' ? 'GREEN' : '"bad"';
      }

      let query;
      let variables;
      const shouldPass = validity === 'valid';

      if (origin === 'literal') {
        query = `{ ${fieldName}(v: ${literalText(shouldPass)}) }`;
        variables = undefined;
      } else if (origin === 'defaultValue') {
        query = `query Q($v: ${typeName} = ${literalText(true)}) { ${fieldName}(v: $v) }`;
        const val = shouldPass ? undefined : makeInvalidValue();
        variables =
          val === undefined && shouldPass
            ? {}
            : val === undefined
              ? { v: null }
              : hostKind === 'nullProto'
                ? Object.assign(Object.create(null), { v: wrapHost(val) })
                : { v: wrapHost(val) };
      } else {
        query = `query Q($v: ${typeName}) { ${fieldName}(v: $v) }`;
        const val = shouldPass ? makeValidValue() : makeInvalidValue();
        if (val === undefined) {
          variables = {};
        } else if (hostKind === 'getter') {
          variables = {};
          const wrapped = wrapHost(val);
          Object.defineProperty(variables, 'v', { enumerable: true, get: () => wrapped });
        } else if (hostKind === 'nullProto') {
          variables = Object.assign(Object.create(null), { v: wrapHost(val) });
        } else {
          variables = { v: wrapHost(val) };
        }
      }

      const seen = [];
      const resolver = (_, args) => {
        seen.push(structuredClone(args.v));
        if (inputShape === 'inputObject') return args.v.n + args.v.opt;
        if (inputShape === 'oneOf') return 'a:' + args.v.a;
        return args.v;
      };

      const decodedRunner =
        surface === 'decoded'
          ? api.createRunner({
              schema: nativeSchema,
              plainResolvers: { ['Query.' + fieldName]: resolver },
            })
          : undefined;
      const doc = surface === 'shim' ? shim.parse(query) : api.parse(query);
      if (surface === 'shim') {
        shimSchema.getType('Query').getFields()[fieldName].resolve = resolver;
      }

      async function runPass(vars) {
        if (surface === 'decoded') return (await decodedRunner.run({ query, variables: vars })).result;
        if (surface === 'shim') {
          if (origin === 'literal') {
            const errs = shim.validate(shimSchema, doc);
            if (errs.length) return { errors: errs };
          }
          return shim.execute({ schema: shimSchema, document: doc, variableValues: vars });
        }
        if (origin === 'literal') {
          const errs = api.validate(nativeSchema, doc);
          if (errs.length) return { errors: errs };
        }
        return api.execute({
          schema: nativeSchema,
          document: doc,
          variables: vars,
          plainResolvers: { ['Query.' + fieldName]: resolver },
        });
      }

      const first = await runPass(variables);
      if (shouldPass) {
        observe('accepted', surface);
        assert.equal(first.errors, undefined);
        assert.deepEqual(seen, [expectedCoerced()]);
      } else {
        observe('rejected', surface);
        assert.ok(first.errors?.length >= 1, 'Expected rejection for ' + validity);
        assert.deepEqual(seen, []);
      }

      if (warm && origin !== 'literal') {
        seen.length = 0;
        const warmVars = { v: makeValidValue() };
        const second = await runPass(warmVars);
        observe('warm', surface);
        assert.equal(second.errors, undefined);
        assert.deepEqual(seen, [expectedCoerced()]);
      }
    },
  });
}

// @ref LLP 0008#field-merge-scope-visitation
function mergeConflictMatrixProperty(property) {
  const api = createGraphQL();
  const sdl = `
    interface Node {
      id(a: Int, b: String): String
      other: String
      sub: Sub
    }
    type Alpha implements Node {
      id(a: Int, b: String): String
      other: String
      sub: Sub
      extra: String
      strict: String!
      list: [String]
    }
    type Beta implements Node {
      id(a: Int, b: String): String
      other: String
      sub: Sub
      extra: Int
      strict: String
      list: String
    }
    union Pick = Alpha | Beta
    type Sub { text: String num: Int next: Sub }
    type Query { node: Node pick: Pick }
  `;
  const nativeSchema = api.schemaFromSDL(sdl);
  const shimSchema = shim.buildSchema(sdl);

  property({
    name: 'validation merge conflict matrix',
    states: ['merged', 'conflict'],
    ...factors({
      leftScope: ['interface', 'concreteA', 'concreteB'],
      rightScope: ['interface', 'concreteA', 'concreteB'],
      wrapper: ['direct', 'inline', 'named', 'nestedNamed'],
      conflictKind: [
        'none',
        'differentField',
        'differentArgValue',
        'missingArg',
        'reorderedArgs',
        'differentScalarType',
        'differentNullability',
        'differentListWrap',
        'subselectionConflict',
      ],
      depth: [0, 1],
      surface: ['native', 'nativeSingleRule', 'shim'],
    }),
    draws: 48,
    predicate({ leftScope, rightScope, wrapper, conflictKind, depth, surface }, observe) {
      const typeOf = scope =>
        scope === 'interface' ? 'Node' : scope === 'concreteA' ? 'Alpha' : 'Beta';
      const leftType = typeOf(leftScope);
      const rightType = typeOf(rightScope);
      const sameObjectPossible =
        leftScope === rightScope || leftScope === 'interface' || rightScope === 'interface';

      const concreteOnly =
        conflictKind === 'differentScalarType' ||
        conflictKind === 'differentNullability' ||
        conflictKind === 'differentListWrap';
      const effLeft = concreteOnly && leftScope === 'interface' ? 'Alpha' : leftType;
      const effRight = concreteOnly && rightScope === 'interface' ? 'Beta' : rightType;
      const canCoexist =
        effLeft === effRight || effLeft === 'Node' || effRight === 'Node';

      let leftField;
      let rightField;
      switch (conflictKind) {
        case 'none':
          leftField = 'k: id(a: 1, b: "x")';
          rightField = 'k: id(a: 1, b: "x")';
          break;
        case 'reorderedArgs':
          leftField = 'k: id(a: 1, b: "x")';
          rightField = 'k: id(b: "x", a: 1)';
          break;
        case 'differentField':
          leftField = 'k: id(a: 1, b: "x")';
          rightField = 'k: other';
          break;
        case 'differentArgValue':
          leftField = 'k: id(a: 1, b: "x")';
          rightField = 'k: id(a: 2, b: "x")';
          break;
        case 'missingArg':
          leftField = 'k: id(a: 1, b: "x")';
          rightField = 'k: id(a: 1)';
          break;
        case 'differentScalarType':
          leftField = 'k: extra';
          rightField = 'k: extra';
          break;
        case 'differentNullability':
          leftField = 'k: strict';
          rightField = 'k: strict';
          break;
        case 'differentListWrap':
          leftField = 'k: list';
          rightField = 'k: list';
          break;
        case 'subselectionConflict':
          leftField = 'k: sub { leaf: text }';
          rightField = 'k: sub { leaf: num }';
          break;
      }

      const nest = field =>
        depth === 0 ? field : `sub { ${field.replace('k: ', 'k: ')} }`;
      const bodyLeft =
        depth === 1 && conflictKind === 'subselectionConflict'
          ? 'sub { next { leaf: text } }'
          : leftField;
      const bodyRight =
        depth === 1 && conflictKind === 'subselectionConflict'
          ? 'sub { next { leaf: num } }'
          : rightField;
      void nest;

      const wrap = (type, body, id) => {
        if (wrapper === 'direct' && type === 'Node') return body;
        if (wrapper === 'inline' || wrapper === 'direct') return `... on ${type} { ${body} }`;
        if (wrapper === 'named') return `...F${id}`;
        return `...Wrap${id}`;
      };

      const frags = [];
      if (wrapper === 'named' || wrapper === 'nestedNamed') {
        frags.push(`fragment F1 on ${effLeft} { ${bodyLeft} }`);
        frags.push(`fragment F2 on ${effRight} { ${bodyRight} }`);
      }
      if (wrapper === 'nestedNamed') {
        frags.push(`fragment Wrap1 on ${effLeft} { ...F1 }`);
        frags.push(`fragment Wrap2 on ${effRight} { ...F2 }`);
      }

      const source = `{ node { ${wrap(effLeft, bodyLeft, 1)} ${wrap(effRight, bodyRight, 2)} } } ${frags.join(' ')}`;

      const shapeConflict =
        (concreteOnly && effLeft !== effRight) || conflictKind === 'subselectionConflict';
      const fieldOrArgConflict =
        (conflictKind === 'differentField' ||
          conflictKind === 'differentArgValue' ||
          conflictKind === 'missingArg') &&
        canCoexist;
      const expectedConflict = shapeConflict || fieldOrArgConflict;
      void sameObjectPossible;

      const errors =
        surface === 'shim'
          ? shim.validate(shimSchema, shim.parse(source))
          : surface === 'nativeSingleRule'
            ? validate(nativeSchema, api.parse(source), {
                rules: [specifiedRules.fieldSelectionMerging],
              })
            : api.validate(nativeSchema, api.parse(source));

      observe(expectedConflict ? 'conflict' : 'merged', errors.length);
      assert.equal(
        errors.length > 0,
        expectedConflict,
        `${surface} mismatch for ${effLeft}/${effRight}/${conflictKind}: ${JSON.stringify(errors)}`,
      );
    },
  });
}

// @ref LLP 0011#resolver-routing-by-coordinate
function shimExecutionHostMatrixProperty(property) {
  const sdl = `
    interface Item { value: Int }
    type Alpha implements Item { value: Int tag: String }
    type Beta implements Item { value: Int tag: String }
    type Query { item: Item required: Int! }
    type Subscription { tick: Item }
  `;

  property({
    name: 'shim execution and subscription host matrix',
    states: ['sync', 'sync rejected', 'async', 'subscription', 'error'],
    ...factors({
      entry: ['execute', 'executeSync', 'graphql', 'graphqlSync', 'subscribe'],
      resolverSource: ['schemaField', 'requestFieldResolver', 'defaultProperty', 'defaultMethod', 'defaultGetter'],
      abstractMode: ['typename', 'typeResolverArg', 'schemaResolveType', 'isTypeOf'],
      timing: ['sync', 'promise', 'thenable'],
      fault: ['none', 'resolverThrow', 'invalidScalar', 'nonNullNull'],
    }),
    draws: 48,
    async predicate({ entry, resolverSource, abstractMode, timing, fault }, observe) {
      const schema = shim.buildSchema(sdl);
      const cause = new Error('shim host fault');
      const makeValue = () => {
        if (fault === 'resolverThrow') {
          if (timing === 'promise') return Promise.reject(cause);
          if (timing === 'thenable')
            return {
              then(_r, reject) {
                reject(cause);
              },
            };
          throw cause;
        }
        const raw = fault === 'invalidScalar' ? 'bad' : 42;
        if (timing === 'promise') return Promise.resolve(raw);
        if (timing === 'thenable')
          return {
            then(resolve) {
              resolve(raw);
            },
          };
        return raw;
      };

      const itemObj = { tag: 'a', _kind: 'Alpha' };
      if (abstractMode === 'typename') itemObj.__typename = 'Alpha';
      if (resolverSource === 'defaultProperty') itemObj.value = fault === 'resolverThrow' && timing === 'sync' ? 'bad' : undefined;
      if (resolverSource === 'defaultProperty') {
        if (fault === 'resolverThrow') {
          if (timing === 'sync') {
            Object.defineProperty(itemObj, 'value', {
              enumerable: true,
              get() {
                throw cause;
              },
            });
          } else {
            itemObj.value = makeValue();
          }
        } else {
          itemObj.value = makeValue();
        }
      } else if (resolverSource === 'defaultMethod') {
        itemObj.value = () => makeValue();
      } else if (resolverSource === 'defaultGetter') {
        let cached;
        Object.defineProperty(itemObj, 'value', {
          enumerable: true,
          get() {
            return (cached ??= makeValue());
          },
        });
      }

      if (resolverSource === 'schemaField') {
        schema.getType('Alpha').getFields().value.resolve = () => makeValue();
      }
      if (abstractMode === 'schemaResolveType') {
        schema.getType('Item').resolveType = obj =>
          timing === 'promise' ? Promise.resolve(obj._kind) : obj._kind;
      } else if (abstractMode === 'isTypeOf') {
        schema.getType('Alpha').isTypeOf = obj =>
          timing === 'promise' ? Promise.resolve(obj._kind === 'Alpha') : obj._kind === 'Alpha';
        schema.getType('Beta').isTypeOf = obj => obj._kind === 'Beta';
      }

      const typeResolver =
        abstractMode === 'typeResolverArg'
          ? obj => (timing === 'promise' ? Promise.resolve(obj._kind) : obj._kind)
          : undefined;
      const fieldResolver =
        resolverSource === 'requestFieldResolver'
          ? (source, _args, _ctx, info) =>
              info.fieldName === 'value' ? makeValue() : source?.[info.fieldName]
          : undefined;

      await withoutUnhandledRejections(async () => {
        if (entry !== 'subscribe') {
          const query =
            fault === 'nonNullNull'
              ? '{ required item { __typename value } }'
              : '{ item { __typename value ... on Alpha { tag } } }';
          const doc = shim.parse(query);
          const rootValue = {
            item: itemObj,
            required: null,
          };
          const syncEntry = entry === 'executeSync' || entry === 'graphqlSync';
          const textEntry = entry === 'graphql' || entry === 'graphqlSync';
          const args = textEntry
            ? { schema, source: query, rootValue, fieldResolver, typeResolver }
            : { schema, document: doc, rootValue, fieldResolver, typeResolver };
          const invoke = () => shim[entry](args);
          const expectsAsync = timing !== 'sync';
          if (syncEntry) {
            if (expectsAsync) {
              let threw = false;
              let out;
              try {
                out = invoke();
              } catch (err) {
                threw = true;
                observe('sync rejected', err.message);
                assert.match(err.message, /synchronous|Promise/i);
              }
              if (!threw) {
                observe('error', out.errors?.length);
                assert.ok(out.errors?.length >= 1);
              }
              return;
            }
            const out = invoke();
            observe('sync', out.errors?.length ?? 0);
            if (fault === 'none') {
              assert.equal(out.errors, undefined);
              assert.deepEqual(JSON.parse(JSON.stringify(out.data)), {
                item: { __typename: 'Alpha', value: 42, tag: 'a' },
              });
            } else {
              assert.ok(out.errors?.length >= 1);
            }
            return;
          }

          const out = await byNextTurn(Promise.resolve(invoke()));
          assert.notEqual(out, pending);
          observe(timing === 'sync' ? 'sync' : 'async', out.errors?.length ?? 0);
          if (fault === 'none') {
            assert.equal(out.errors, undefined);
            assert.deepEqual(JSON.parse(JSON.stringify(out.data)), {
              item: { __typename: 'Alpha', value: 42, tag: 'a' },
            });
          } else {
            observe('error', out.errors?.map(e => e.path));
            assert.ok(out.errors?.length >= 1);
          }
          return;
        }

        const doc = shim.parse('subscription { tick { __typename value ... on Alpha { tag } } }');
        let yielded = 0;
        const subscribeFieldResolver = () => {
          if (fault === 'nonNullNull') return 'not-an-async-iterable';
          return {
            [Symbol.asyncIterator]() {
              return {
                async next() {
                  if (yielded++ === 0) return { done: false, value: { tick: itemObj } };
                  return { done: true };
                },
                async return() {
                  return { done: true };
                },
              };
            },
          };
        };

        const args = {
          schema,
          document: doc,
          fieldResolver,
          typeResolver,
          subscribeFieldResolver,
        };
        const out = await byNextTurn(Promise.resolve(shim.subscribe(args)));
        assert.notEqual(out, pending);
        if (fault === 'nonNullNull') {
          observe('error', out.errors?.length);
          assert.ok(out.errors?.length >= 1);
          return;
        }
        assert.equal(typeof out[Symbol.asyncIterator], 'function');
        try {
          const first = await byNextTurn(out.next());
          assert.notEqual(first, pending);
          observe('subscription', first.value.errors?.length ?? 0);
          if (fault === 'none') {
            assert.equal(first.value.errors, undefined);
            assert.deepEqual(JSON.parse(JSON.stringify(first.value.data)), {
              tick: { __typename: 'Alpha', value: 42, tag: 'a' },
            });
          } else {
            assert.ok(first.value.errors?.length >= 1);
          }
        } finally {
          await closeQuietly(out);
        }
      });
    },
  });
}

// @ref LLP 0016#decisions
// @ref LLP 0018#execution-and-delivery
function runtimeHookFailureMatrixProperty(property) {
  const api = createGraphQL();
  const schema = api.schemaFromSDL(`
    type Query { ok: Int fail: Int }
    type Mutation { write: Int }
  `);

  property({
    name: 'runtime hook and transport failure matrix',
    states: ['ok', 'masked', 'unmasked', 'hook rejected', 'ws'],
    ...factors({
      transport: ['decoded', 'fetchPost', 'fetchGet', 'fetchBatch', 'ws'],
      operation: ['queryOk', 'queryFieldError', 'mutation', 'invalidSyntax', 'invalidValidation'],
      hookFault: [
        'none',
        'contextThrow',
        'contextReject',
        'onOperationThrow',
        'formatErrorThrow',
        'formatResultThrow',
      ],
      masking: [true, false],
      trusted: [false, true],
    }),
    draws: 48,
    async predicate({ transport, operation, hookFault, masking, trusted }, observe) {
      const secret = 'PRIVATE-SECRET-DETAIL';
      const hookError = new Error('hook:' + secret);
      const fieldError = new Error('field:' + secret);
      let writes = 0;

      const query = {
        queryOk: '{ ok }',
        queryFieldError: '{ fail }',
        mutation: 'mutation { write }',
        invalidSyntax: '{',
        invalidValidation: '{ missing }',
      }[operation];

      const validOp = operation === 'queryOk' || operation === 'queryFieldError' || operation === 'mutation';
      const useTrusted = trusted && validOp;
      const trustedDocuments = useTrusted ? new Map([['doc1', query]]) : undefined;

      const config = {
        schema,
        trustedDocuments,
        batching: { maxOperations: 4 },
        security: { maskErrors: masking },
        plainResolvers: {
          'Query.ok': () => 1,
          'Query.fail': () => {
            throw fieldError;
          },
          'Mutation.write': () => ++writes,
        },
        createContext:
          hookFault === 'contextThrow'
            ? () => {
                throw hookError;
              }
            : hookFault === 'contextReject'
              ? () => Promise.reject(hookError)
              : undefined,
        onOperation:
          hookFault === 'onOperationThrow'
            ? () => {
                throw hookError;
              }
            : undefined,
        formatError:
          hookFault === 'formatErrorThrow'
            ? () => {
                throw hookError;
              }
            : undefined,
        formatResult:
          hookFault === 'formatResultThrow'
            ? () => {
                throw hookError;
              }
            : undefined,
      };

      const body = useTrusted ? { documentId: 'doc1' } : { query };
      const reachesOp = validOp && !(transport === 'fetchGet' && operation === 'mutation');
      const isMethod405 = transport === 'fetchGet' && operation === 'mutation';
      const producesError =
        !validOp ||
        operation === 'queryFieldError' ||
        isMethod405 ||
        (reachesOp && (hookFault === 'contextThrow' || hookFault === 'contextReject'));
      const willTriggerFormatError =
        hookFault === 'formatErrorThrow' && producesError && !isMethod405;
      const willTriggerFormatResult = hookFault === 'formatResultThrow';
      const willTriggerOnOp = hookFault === 'onOperationThrow' && reachesOp;
      const expectsRejection = willTriggerFormatError || willTriggerFormatResult || willTriggerOnOp;

      await withoutUnhandledRejections(async () => {
        if (transport === 'ws') {
          const messages = [];
          const closes = [];
          const wsConfig = {
            schema,
            trustedDocuments,
            security: { maskErrors: masking },
            plainResolvers: config.plainResolvers,
            onOperation: config.onOperation,
            onConnectionInit:
              hookFault === 'contextThrow'
                ? () => {
                    throw hookError;
                  }
                : hookFault === 'contextReject'
                  ? () => Promise.reject(hookError)
                  : undefined,
          };
          const attach = api.createWebSocketRunner(wsConfig);
          const socket = attach({
            protocol: graphqlTransportWs,
            send(text) {
              messages.push(JSON.parse(text));
            },
            close(code) {
              closes.push(code);
            },
          });
          try {
            await socket.receive(JSON.stringify({ type: 'connection_init' }));
            await socket.receive(
              JSON.stringify({ type: 'subscribe', id: 'op-1', payload: body }),
            );
            await turn();
            observe('ws', { count: messages.length, closed: closes.length });
            const serialized = JSON.stringify(messages);
            if (masking) {
              assert.ok(!serialized.includes(secret), 'Secret leaked over WebSocket: ' + serialized);
            }
            if (hookFault === 'contextThrow' || hookFault === 'contextReject' || hookFault === 'onOperationThrow') {
              assert.equal(writes, 0);
            }
          } finally {
            socket.closed();
          }
          return;
        }

        const runner = api.createRunner(config);
        if (transport === 'decoded') {
          if (expectsRejection) {
            await assert.rejects(runner.run(body), err => err === hookError);
            observe('hook rejected', hookFault);
            if (willTriggerOnOp) assert.equal(writes, 0);
            return;
          }
          const { result } = await runner.run(body);
          const serialized = JSON.stringify(result);
          if (producesError) {
            observe(masking ? 'masked' : 'unmasked', result.errors?.length);
            assert.ok(result.errors?.length >= 1);
            if (masking) assert.ok(!serialized.includes(secret));
            else if (
              operation === 'queryFieldError' ||
              (reachesOp && (hookFault === 'contextThrow' || hookFault === 'contextReject'))
            ) {
              assert.ok(serialized.includes(secret));
            }
          } else {
            observe('ok', result.data);
            assert.equal(result.errors, undefined);
          }
          return;
        }

        const handle = createFetchHandler(
          runner,
          transport === 'fetchBatch' ? { batching: true } : undefined,
        );
        const req =
          transport === 'fetchGet'
            ? new Request(
                'https://example.invalid/graphql?' +
                  new URLSearchParams(
                    useTrusted ? { documentId: 'doc1' } : { query },
                  ),
                { headers: { 'graphql-require-preflight': '1' } },
              )
            : post(
                transport === 'fetchBatch' ? [body] : body,
                transport === 'fetchBatch'
                  ? 'application/json'
                  : 'application/graphql-response+json',
              );

        if (expectsRejection) {
          const response = await handle(req);
          const text = await response.text();
          observe('hook rejected', response.status);
          assert.equal(response.status, 500);
          assert.ok(!text.includes(secret), 'Secret leaked on HTTP 500: ' + text);
          if (willTriggerOnOp) assert.equal(writes, 0);
          return;
        }
        const response = await handle(req);
        const text = await response.text();
        if (producesError) {
          observe(masking ? 'masked' : 'unmasked', response.status);
          if (masking) assert.ok(!text.includes(secret), 'Secret leaked over HTTP: ' + text);
        } else {
          observe('ok', response.status);
          assert.equal(response.status, 200);
        }
      });
    },
  });
}
