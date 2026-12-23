import { buildTestSchema } from '../../../../verification/helpers/schema';
// @ref LLP 0016#decisions
import type { Document } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { operationCost } from '@gqqql/execution/internal';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { admissionBoundsOf, parseBounded } from '@gqqql/query-parser/internal';
import { inputPlan } from '@gqqql/values/internal';
import { CachedDocument } from '../document';
import { prepareRunner } from '../operation';
import { resolveSecurity } from '../security';
import { specifiedRules, type ValidationOptions, type ValidationRule } from '@gqqql/validation';
import { validate } from '@gqqql/validation/internal';
import { beforeEach, expect, test, vi } from 'vitest';
import { createRunner } from '../runner';

vi.mock('@gqqql/validation/internal', async importOriginal => {
  const original = await importOriginal<typeof import('@gqqql/validation/internal')>();
  return { ...original, validate: vi.fn(original.validate) };
});

const schema = buildTestSchema('type Query { hello: String }');
const query = '{ hello }';
const input = { query };

beforeEach(() => {
  vi.mocked(validate).mockClear();
});

test('a successful standard stamp is reused only for the exact schema', async () => {
  const parseCache = new Map<string, Document>();
  const runner = createRunner({ schema, parseCache });
  expect((await runner.run(input)).phase).toBe('execution');
  expect((await runner.run(input)).phase).toBe('execution');
  expect(validate).toHaveBeenCalledTimes(1);
  const document = parseCache.values().next().value!;
  expect(Object.isFrozen(document)).toBe(process.env.NODE_ENV === 'development');
  expect(Object.isFrozen(document.definitions[0])).toBe(process.env.NODE_ENV === 'development');

  const replacement = buildTestSchema('type Query { other: String }');
  const changed = createRunner({ schema: replacement, parseCache });
  expect((await changed.run(input)).phase).toBe('validation');
  expect(vi.mocked(validate).mock.lastCall?.[0]).toBe(replacement);
  expect(vi.mocked(validate).mock.lastCall?.[1]).not.toBe(document);
});

test('the default FIFO stamps the first AST', async () => {
  const runner = createRunner({ schema });
  const first = await runner.run(input);
  expect(first.phase).toBe('execution');
  const second = await runner.run(input);
  const third = await runner.run(input);
  expect(second.phase).toBe('execution');
  expect(third.operation).toBe(second.operation);
  expect(second.operation).toBe(first.operation);
  expect(Object.isFrozen(second.operation!.selectionSet.selections[0])).toBe(
    process.env.NODE_ENV === 'development',
  );
  expect(validate).toHaveBeenCalledTimes(1);
});

test('a completed stateful rule persists only on its admitted parent', async () => {
  const parseCache = new Map<string, Document>();
  await createRunner({ schema, parseCache }).run(input);
  let deny = false;
  const configured = createRunner({
    schema,
    parseCache,
    additionalRules: [
      context => {
        if (deny) context.report('Denied');
        return {};
      },
    ],
  });
  expect((await configured.run(input)).phase).toBe('execution');
  deny = true;
  expect((await configured.run(input)).phase).toBe('execution');
  expect(validate).toHaveBeenCalledTimes(2);
  expect((await configured.run({ query: query + ' ' })).result).toEqual({
    errors: [{ message: 'Denied' }],
  });
});

test('an unproved host AST is replaced by a bounded parse of the supplied source', async () => {
  const parseCache = new Map<string, Document>([['2:' + query, parse(query)]]);
  const runner = createRunner({ schema, parseCache });
  expect((await runner.run(input)).phase).toBe('execution');
  expect((await runner.run(input)).phase).toBe('execution');
  expect(validate).toHaveBeenCalledTimes(1);

  parseCache.set('2:' + query, parse('{ missing }'));
  expect((await runner.run(input)).phase).toBe('execution');
  expect(validate).toHaveBeenCalledTimes(2);
});

const policy = resolveSecurity(schema, undefined, false);
const MiB = 1024 * 1024;
const limit = 8 * MiB;
function padded(text: string, bytes: number) {
  const head = query + ' #' + text;
  return head + 'a'.repeat(bytes - new TextEncoder().encode(head).length);
}

test('stamps the parser root in place, preserving bounds and rejecting borrowed proofs', () => {
  const parser = vi.fn((source: string) => parseBounded(source, policy.limits, false, true));
  const read = CachedDocument.createParseFIFO(parser, policy);
  const document = read(query);
  expect(document).toBe(parser.mock.results[0].value);
  expect(read(query)).toBe(document);
  expect(parser).toHaveBeenCalledOnce();
  expect(admissionBoundsOf(document)).toBeDefined();
  expect(Object.isFrozen(document)).toBe(process.env.NODE_ENV === 'development');
  expect(Object.isFrozen(document.definitions)).toBe(process.env.NODE_ENV === 'development');
  expect(CachedDocument.provenDocument(document, query, policy)).toBe(true);
  expect(CachedDocument.provenDocument({ ...document }, query, policy)).toBe(false);
  expect(CachedDocument.provenDocument(Object.create(document), query, policy)).toBe(false);
  expect(CachedDocument.provenDocument(document, query + ' ', policy)).toBe(false);
  expect(
    CachedDocument.provenDocument(document, query, resolveSecurity(schema, undefined, false)),
  ).toBe(false);
});

test('remembers individual passes by function across subsets, schema changes and failures', () => {
  const document = CachedDocument.createParseFIFO(parse, policy)(query);
  const a = vi.fn(() => ({}));
  const b = vi.fn(() => ({}));
  const reject = vi.fn<ValidationRule>(context => {
    context.report('no');
    return {};
  });
  const check = (...rules: ValidationRule[]) =>
    CachedDocument.validateStandard(schema, document, policy, false, rules);
  expect(check(a)).toEqual([]);
  expect(check(a, b, reject)).toEqual([{ message: 'no' }]);
  expect(check(b, a)).toEqual([]);
  expect(check(b, reject)).toEqual([{ message: 'no' }]);
  expect(check(b)).toEqual([]);
  const other = buildTestSchema('type Query { hello: Int }');
  expect(CachedDocument.validateStandard(other, document, policy, false, [a])).toEqual([]);
  expect(check(a)).toEqual([]);
  expect(a).toHaveBeenCalledTimes(2);
  expect(b).toHaveBeenCalledOnce();
  expect(reject).toHaveBeenCalledTimes(2);
  const fresh = vi.fn(() => ({}));
  expect(check(fresh)).toEqual([]);
  expect(fresh).toHaveBeenCalledOnce();
  for (let i = 0; i < 2; i++) {
    CachedDocument.validateStandard(schema, { ...document }, policy, false, [a]);
    CachedDocument.validateStandard(
      schema,
      document,
      resolveSecurity(schema, undefined, false),
      false,
      [a],
    );
  }
  expect(a).toHaveBeenCalledTimes(6);
});

test('reuses enum input programs only after a validation hit', () => {
  const schema = buildTestSchema('enum State { A B } type Query { echo(s: State): State }');
  const enumValues = new Map([['State', new Map([['A', 'a']])]]);
  const query = '{ echo(s: A) }';
  const rule = vi.fn(() => ({}));
  for (const additionalRules of [undefined, [rule]]) {
    const runner = prepareRunner({ schema, enumValues, additionalRules });
    const prepare = () => {
      const parameters = { documentKey: query };
      const document = runner.readDocument(query, undefined);
      expect(runner.checkDocument(schema, document, parameters, undefined)).toEqual([]);
      return runner.executionRequest(schema, document, parameters, undefined)[inputPlan]!;
    };
    const first = prepare();
    const reused = prepare();
    expect(reused).not.toBe(first);
    expect(reused.enums).toBeDefined();
    expect(reused.enums).toBe(first.enums);
    expect(prepare()).toBe(reused);
  }
  expect(validate).toHaveBeenCalledTimes(2);
  expect(rule).toHaveBeenCalledOnce();
});

test('checks only scalar literals for a new registry and preserves an earlier success on rejection', () => {
  const graph = buildTestSchema('scalar Token type Query { hello(value: Token): String }');
  const security = resolveSecurity(graph, undefined, false);
  const document = CachedDocument.createParseFIFO(parse, security)('{ hello(value: "token") }');
  const accepted = new Map([['Token', { coerceLiteral: () => 'ok' }]]);
  const rejected = new Map([['Token', { coerceLiteral: () => undefined }]]);
  const check = (scalars: ValidationOptions['scalars']) =>
    CachedDocument.validateStandard(graph, document, security, false, undefined, {}, scalars);
  expect(check(accepted)).toEqual([]);
  expect(check(rejected)).toHaveLength(1);
  expect(vi.mocked(validate).mock.lastCall?.[2]?.rules).toEqual([
    specifiedRules.valuesOfCorrectType,
  ]);
  expect(check(accepted)).toEqual([]);
  expect(validate).toHaveBeenCalledTimes(2);
});

test('never stamps partial traversal, a thrown rule or a cutoff', () => {
  const bounded = resolveSecurity(schema, { limits: { maxValidationErrors: 1 } }, false);
  const document = CachedDocument.createParseFIFO(parse, bounded)(query);
  const check = (...rules: ValidationRule[]) =>
    CachedDocument.validateStandard(schema, document, bounded, false, rules);
  const a = vi.fn(() => ({}));
  const stop = vi.fn<ValidationRule>(() => ({ enter: () => 2 }));
  expect(() =>
    check(a, () => {
      throw new Error('failed');
    }),
  ).toThrow('failed');
  expect(
    check(a, context => {
      context.report('limit');
      return {};
    }),
  ).toHaveLength(1);
  expect(check(a, stop)).toEqual([]);
  expect(check(a, stop)).toEqual([]);
  expect(a).toHaveBeenCalledTimes(3);
  expect(stop).toHaveBeenCalledTimes(2);
});

test('accepts exactly 8 MiB, bypasses larger parses and releases the full charge on eviction', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const exact = padded('full', limit);
  const over = exact + 'a';
  const cached = read(exact);
  const oversized = read(over);
  expect(oversized.definitions).toHaveLength(1);
  expect(CachedDocument.provenDocument(oversized, over, policy)).toBe(false);
  expect(read(over)).not.toBe(oversized);
  expect(read(exact)).toBe(cached);
  const small = read(query);
  expect(read(query)).toBe(small);
  expect(read(exact)).not.toBe(cached);
});

test('charges UTF-8 once per resident, including two-, three- and four-byte characters', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const padding = padded('é漢😀', limit - query.length);
  const first = read(query);
  const second = read(padding);
  expect(read(query)).toBe(first);
  expect(read(padding)).toBe(second);
  const plusOne = query + ' ';
  read(plusOne);
  expect(read(padding)).not.toBe(second);
});

test('evicts as many oldest entries as needed without refreshing hits or leaving stale charges', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const [a, b, c, d, e] = [2, 2, 4, 3, 1].map((size, i) => padded(String(i), size * MiB));
  const first = read(a);
  const second = read(b);
  const third = read(c);
  expect(read(a)).toBe(first);
  const fourth = read(d);
  read(e);
  expect(read(c)).toBe(third);
  expect(read(d)).toBe(fourth);
  expect(read(a)).not.toBe(first);
  expect(read(b)).not.toBe(second);
});

test('bounds second chances and makes room for a new working set', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const old = Array.from({ length: 128 }, (_, i) => query + ' #old' + i);
  const next = Array.from({ length: 129 }, (_, i) => query + ' #new' + i);
  const previous = old.map(read);
  for (const doc of previous) {
    expect(CachedDocument.validateStandard(schema, doc, policy, true)).toEqual([]);
    expect(CachedDocument.validateStandard(schema, doc, policy, true)).toEqual([]);
  }
  old.forEach(read);
  for (let i = 0; i < 5; i++) next.forEach(read);
  const current = next.map(read);
  for (let i = 0; i < next.length; i++) expect(read(next[i])).toBe(current[i]);
  expect(read(old[0])).not.toBe(previous[0]);
});

test('falls back to the oldest entry after one pass over a fully reused cache', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const sources = Array.from({ length: 256 }, (_, i) => query + ' #' + i);
  const documents = sources.map(read);
  for (const doc of documents) {
    for (let i = 0; i < 2; i++) CachedDocument.validateStandard(schema, doc, policy, true);
  }
  const newcomer = read(query);
  expect(read(query)).toBe(newcomer);
  expect(read(sources[0])).not.toBe(documents[0]);
  expect(read(sources[1])).toBe(documents[1]);
  expect(read(query)).not.toBe(newcomer);
});

test('rotating reused entries preserves byte charges and skips entries too large to coexist', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const a = padded('é', 4 * MiB);
  const b = padded('漢', 4 * MiB);
  const first = read(a);
  const second = read(b);
  for (let i = 0; i < 2; i++) CachedDocument.validateStandard(schema, first, policy, true);
  read(query);
  expect(read(a)).toBe(first);
  expect(read(b)).not.toBe(second);
  read(padded('all', limit));
  expect(read(a)).not.toBe(first);
});

test('leaves a full cache untouched after syntax, Unicode or parser-limit rejection', () => {
  const limits = { maxSourceCodeUnits: limit, maxTokens: 3, maxSyntaxNesting: 1 };
  const read = CachedDocument.createParseFIFO(
    source => parseBounded(source, limits, false),
    policy,
  );
  const full = padded('ok', limit);
  const first = read(full);
  for (const source of ['{', query + '#\ud800', '{hello hello}', '{hello{hello}}', full + 'x']) {
    expect(() => read(source)).toThrow();
    expect(read(full)).toBe(first);
  }
});

test('unlimited and trusted runner parses retain document identity', () => {
  const limits = { maxSourceCodeUnits: Infinity, maxTokens: Infinity, maxSyntaxNesting: Infinity };
  const open = prepareRunner({ schema, security: { limits } });
  const trusted = prepareRunner({ schema, trustedDocuments: new Map([['safe', query]]) });
  for (const [read, key] of [
    [open.readDocument, query],
    [trusted.readDocument, 'safe'],
  ] as const) {
    const document = read(key, undefined);
    expect(read(key, undefined)).toBe(document);
  }
});

test('evicts at a one-byte aggregate overflow and leaves the next oldest resident intact', () => {
  const read = CachedDocument.createParseFIFO(parse, policy);
  const first = read(query);
  const tail = padded('next', limit - 2 * query.length);
  const second = read(tail);
  read(query + ' ');
  expect(read(tail)).toBe(second);
  expect(read(query)).not.toBe(first);
});

test('leaves eviction to host maps and never retains parses with caching disabled', async () => {
  const source = { query: padded('host', limit + 1) };
  const parseCache = new Map<string, Document>();
  const security = { limits: { maxSourceCodeUnits: Infinity } };
  const runner = createRunner({ schema, parseCache, security });
  const first = await runner.run(source);
  expect(first.phase).toBe('execution');
  expect((await runner.run(source)).operation).toBe(first.operation);
  expect(parseCache.size).toBe(1);
  const uncached = createRunner({ schema, parseCache: false });
  expect((await uncached.run(input)).operation).not.toBe((await uncached.run(input)).operation);
});

test('eviction and oversized bypass never revoke registration or replay admission', async () => {
  const trustedDocuments = new Map([
    ['small', query],
    ['full', padded('full', limit)],
    ['large', padded('large', limit + 1)],
  ]);
  const rule = vi.fn(() => ({}));
  const runner = createRunner({ schema, trustedDocuments, additionalRules: [rule] });
  rule.mockClear();
  async function operation(documentId: string) {
    const result = await runner.run({ documentId });
    expect(result.phase).toBe('execution');
    return result.operation;
  }
  const small = await operation('small');
  expect(await operation('large')).not.toBe(await operation('large'));
  expect(await operation('small')).toBe(small);
  await operation('full');
  expect(await operation('small')).not.toBe(small);
  expect(rule).not.toHaveBeenCalled();
});

test.each(['production', 'development'])(
  'guards deep parser output only in development (%s)',
  async mode => {
    vi.stubEnv('NODE_ENV', mode);
    vi.resetModules();
    const { CachedDocument } = await import('../document').finally(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });
    const document = parse(query);
    const operation = document.definitions[0];
    let selectionSet = operation.selectionSet;
    const leaf = selectionSet.selections[0];
    if (!('selectionSet' in leaf)) throw new Error('Expected a field');
    for (let depth = 0; depth < 10_000; depth++) {
      selectionSet = { ...selectionSet, selections: [{ ...leaf, selectionSet }] };
    }
    const root = { ...document, definitions: [{ ...operation, selectionSet }] };
    const read = CachedDocument.createParseFIFO(() => root, policy);
    expect(read(query)).toBe(root);
    expect(Object.isFrozen(leaf)).toBe(mode === 'development');
  },
);

test('uses a get/set cache with host-controlled retention', async () => {
  let retained: Document | undefined;
  const set = vi.fn((_key: string, document: Document) => {
    retained = document;
  });
  const runner = createRunner({ schema, parseCache: { get: () => retained, set } });
  const first = await runner.run(input);
  expect((await runner.run(input)).operation).toBe(first.operation);
  retained = undefined;
  expect((await runner.run(input)).operation).not.toBe(first.operation);
  expect(set).toHaveBeenCalledTimes(2);
});

test.each([
  [{}, true],
  [{ additionalRules: [() => ({})] }, true],
  [{ parseCache: false }, false],
] as const)(
  'retains trusted registration ASTs by default when caching is enabled (%o)',
  (options, cached) => {
    const schema = withIncrementalDirectives(
      buildTestSchema(`
      type Query { hello: String }
      type Mutation { write: String }
      type Subscription { events: String }
    `),
    );
    const trustedDocuments = new Map([
      ['read', query],
      ['write', 'mutation { write }'],
      ['both', 'query A { hello } query B { hello }'],
      ['sub', 'subscription { events }'],
      ['deferred', '{ ... @defer { hello } }'],
      ['conditional', 'query($show: Boolean!) { hello @include(if: $show) }'],
    ]);
    const runner = prepareRunner({ schema, trustedDocuments, ...options });
    for (const [index, id] of [...trustedDocuments.keys()].entries()) {
      const admitted = vi.mocked(validate).mock.calls[index][1];
      expect(runner.readDocument(id, undefined) === admitted, id).toBe(cached);
    }
    expect(validate).toHaveBeenCalledTimes(trustedDocuments.size);
  },
);

test('startup seeding fills the FIFO in registration order and requests can evict entries', () => {
  const sources = new Map([
    ['first', query],
    ['duplicate', query],
  ]);
  for (let i = 1; i <= 256; i++) sources.set(String(i), query + ' #' + i);
  const runner = prepareRunner({ schema, trustedDocuments: sources });
  const admitted = vi.mocked(validate).mock.calls.map(call => call[1]);
  expect(runner.readDocument('duplicate', undefined)).toBe(admitted[0]);
  expect(runner.readDocument('255', undefined)).toBe(admitted[256]);
  expect(runner.readDocument('256', undefined)).not.toBe(admitted[257]);
  expect(runner.readDocument('first', undefined)).not.toBe(admitted[0]);
  expect(validate).toHaveBeenCalledTimes(258);
});

test('startup seeding skips sources that would exceed the UTF-8 budget without evicting earlier entries', () => {
  const first = padded('é', limit - query.length + 1);
  const sources = new Map([
    ['first', first],
    ['overflow', query],
  ]);
  const runner = prepareRunner({ schema, trustedDocuments: sources });
  const admitted = vi.mocked(validate).mock.calls.map(call => call[1]);
  expect(runner.readDocument('first', undefined)).toBe(admitted[0]);
  expect(runner.readDocument('overflow', undefined)).not.toBe(admitted[1]);
  expect(runner.readDocument('first', undefined)).not.toBe(admitted[0]);
});

test('only the selected operation deadline enables a cost-only policy walk', () => {
  const schema = schemaFromSDL(parseSchema('type Query { hello: String }'), {
    fieldPolicies: { 'Query.hello': { costWeight: 3 } },
  });
  const runner = prepareRunner({
    schema,
    security: { deadlines: { mutationMs: 10, subscriptionEventMs: 20 } },
  });
  const document = runner.readDocument(query, undefined);
  const request = (deadline?: number, subscription = false) =>
    runner.executionRequest(
      schema,
      document,
      { documentKey: query },
      undefined,
      undefined,
      deadline,
      subscription,
    );
  expect(request()[operationCost]).toBeUndefined();
  expect(request(10)[operationCost]).toBe(Infinity);
  expect(request(undefined, true)[operationCost]).toBe(Infinity);
});
