// @ref LLP 0018#construction-and-scope
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { matrix } from '../harness/property.mjs';
import { limitCases } from '../helpers/runner-limits';

export function admissionProperties({ api, schema, settings, modes, property }) {
  const minima = {
    'batching.maxOperations': 1,
    'batching.maxConcurrency': 1,
    'deadlines.queryMs': 0,
    'deadlines.mutationMs': 0,
    'deadlines.subscriptionEventMs': 0,
    'introspection.maxDepth': 1,
    'introspection.maxListDepth': 1,
    'introspection.maxNestedListExpansion': 1,
    'introspection.maxSelfReferences': 0,
    'limits.maxAliasesPerOperation': 0,
    'limits.maxDepth': 1,
    'limits.maxDirectivesPerDocument': 0,
    'limits.maxDirectivesPerLocation': 0,
    'limits.maxExpandedSelections': 1,
    'limits.maxFieldErrors': 1,
    'limits.maxFieldMergeComparisons': 1,
    'limits.maxIncrementalDirectives': 0,
    'limits.maxIncrementalLabelCodeUnits': 1,
    'limits.maxListDepth': 1,
    'limits.maxNameCodeUnits': 1,
    'limits.maxNestedListExpansion': 1,
    'limits.maxOperationCost': 1,
    'limits.maxPendingIncremental': 0,
    'limits.maxQueryRootKeys': 1,
    'limits.maxMutationRootKeys': 1,
    'limits.maxResponseNodes': 1,
    'limits.maxSelfReferences': 0,
    'limits.maxSourceCodeUnits': 1,
    'limits.maxSyntaxNesting': 1,
    'limits.maxTokens': 1,
    'limits.maxValidationErrors': 1,
    'limits.maxVariableListDepth': 1,
  };

  assert.deepEqual(settings, Object.keys(minima).sort(), 'Unclassified or missing runner settings');
  const groups = new Set(['security', ...settings.map(key => key.split('.')[0])]);
  for (const group of groups) {
    property({
      name: group + ' options',
      states: ['invalid container', 'unknown key'],
      arbitrary: fc.oneof(
        fc.boolean(),
        fc.double(),
        fc.string(),
        fc.string().map(key => ({ ['?' + key]: 1 })),
      ),
      examples: [null, [], false, 0, '', { constructor: 1 }, { ['__proto__']: 1 }],
      predicate: (value, observe) => {
        const record = value !== null && typeof value === 'object' && !Array.isArray(value);
        const input = group === 'batching' && record ? { maxOperations: 1, ...value } : value;
        const options = group === 'batching' || group === 'security'
          ? { [group]: input }
          : { security: { [group]: input } };
        assert.throws(() => api.createRunner({ schema, ...options }), TypeError);
        observe(record ? 'unknown key' : 'invalid container', value);
      },
    });
  }

  for (const key of settings) {
    const [group, field] = key.split('.');
    const min = minima[key];
    const max = Number.MAX_SAFE_INTEGER;
    const values = fc.oneof(fc.double(), fc.maxSafeInteger(), fc.integer({ min: -8, max: 8 }));
    const endpoints = [
      -Infinity,
      -max,
      -1,
      -0,
      min - 1,
      min,
      min + 1,
      0.5,
      1.5,
      max - 1,
      max,
      max + 1,
      Infinity,
      NaN,
      null,
      '1',
      true,
    ];
    property({
      name: key,
      states: ['accepted', 'rejected'],
      arbitrary: values,
      examples: endpoints,
      predicate: (n, observe) => {
        const options =
          group === 'batching'
            ? { batching: { maxOperations: 3, [field]: n } }
            : { security: { [group]: { [field]: n } } };
        const create = () => api.createRunner({ schema, ...options });
        const valid =
          (Number.isSafeInteger(n) && n >= min) || (group !== 'batching' && n === Infinity);
        if (valid) create();
        else assert.throws(create, RangeError);
        observe(valid ? 'accepted' : 'rejected', n);
      },
    });
  }

  for (const { mode, trusted } of matrix({ mode: modes, trusted: [true, false] }).examples) {
    const valid = mode === 'deny' || mode === (trusted ? 'manifest' : 'bounded');
    property({
      name: 'introspection ' + mode + ' trusted ' + trusted,
      states: [valid ? 'accepted' : 'rejected'],
      arbitrary: fc.constant(mode),
      examples: [],
      draws: 1,
      predicate: (_, observe) => {
        const trustedDocuments = trusted ? new Map([['a', '{one}']]) : undefined;
        const create = () =>
          api.createRunner({ schema, security: { introspection: { mode } }, trustedDocuments });
        if (valid) create();
        else assert.throws(create, TypeError);
        observe(valid ? 'accepted' : 'rejected', { mode, trusted });
      },
    });
  }

  const cases = limitCases.flatMap(([key, limit, below, at, above, phase]) => {
    assert.ok(settings.includes('limits.' + key));
    return [below, at, above].map((query, index) => {
      assert.doesNotMatch(query, /["#]/);
      return { key, limit, query, expected: index === 2 ? phase : 'execution' };
    });
  });
  // @ref LLP 0018#reuse-proof
  property({
    name: 'cold and warm admission',
    states: ['cold', 'warm', 'admitted', 'limited'],
    arbitrary: fc.record({
      fixture: fc.constantFrom(...cases),
      slack: fc.nat(12),
      ignored: fc.constantFrom(' ', '\t', '\n', ','),
    }),
    examples: cases.map(fixture => ({ fixture, slack: 0, ignored: ' ' })),
    predicate: async ({ fixture, slack, ignored }, observe) => {
      const { key, limit, query, expected } = fixture;
      const value = expected === 'execution' ? limit + slack : Math.max(1, limit - slack);
      const input = { query: query.replaceAll(' ', ignored) };
      const runner = api.createRunner({ schema, security: { limits: { [key]: value } } });
      for (let i = 0; i < 2; i++) {
        const { phase, result } = await runner.run(input);
        observe(i ? 'warm' : 'cold', { key, phase });
        observe(phase === 'execution' ? 'admitted' : 'limited', phase);
        assert.equal(phase, expected);
        if (expected !== 'execution') {
          assert.ok(result.errors[0].message.includes(key));
          assert.equal(result.errors[0].extensions.code, 'OPERATION_LIMIT_EXCEEDED');
        }
      }
    },
  });

  // @ref LLP 0018#before-execution
  const roots = matrix({ kind: ['query', 'mutation'], delta: [-1, 0, 1], repeat: [false, true] });
  for (const observation of ['writes', 'admission']) {
    property({
      name: 'root ' + observation,
      states: ['cold', 'warm', 'invoked', 'skipped'],
      arbitrary: fc.tuple(roots.arbitrary, fc.integer({ min: 2, max: 12 })),
      examples: roots.examples.map(x => [x, 2]),
      predicate: async ([{ kind, delta, repeat }, limit], observe) => {
        const key = kind === 'query' ? 'maxQueryRootKeys' : 'maxMutationRootKeys';
        const count = limit + delta;
        const fields = Array.from({ length: count }, (_, i) => 'k' + i + ':one').join(' ');
        const query = kind + '{' + fields + (repeat ? ' ' + fields : '') + '}';
        let calls = 0;
        const runner = api.createRunner({
          schema,
          security: { limits: { [key]: limit } },
          plainResolvers: { 'Query.one': () => ++calls, 'Mutation.one': () => ++calls },
        });
        for (let i = 0; i < 2; i++) {
          calls = 0;
          const { result } = await runner.run({ query });
          observe(i ? 'warm' : 'cold', { calls, errors: Boolean(result.errors) });
          observe(calls ? 'invoked' : 'skipped', calls);
          if (observation === 'writes') assert.equal(calls, count > limit ? 0 : count);
          else assert.equal(Boolean(result.errors), count > limit);
        }
      },
    });
  }
}
