// @ref LLP 0004#compatibility-boundaries
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as shim from '@gqqql/graphql-js';
import { createGraphQL } from '@gqqql/runtime';
import { schemaFromSDL } from '@gqqql/schema';
import { matrix } from '../harness/property.mjs';

const causes = {
  error: () => Object.assign(new Error('detail'), { extensions: { source: 'error' } }),
  record: () => ({ message: 'detail', extensions: { source: 'private' } }),
  function: () =>
    Object.assign(function callable() {}, { toString: () => assert.fail('coercion') }),
  null: () => null,
  missing: () => undefined,
  number: () => 37,
  string: () => 'detail',
};

export function compatibilityProperties({ api, property }) {
  // @ref LLP 0011#shapes-at-the-boundary-decided
  property({
    name: 'error extension precedence',
    states: ['constructed', 'serialized'],
    ...matrix({ kind: Object.keys(causes), original: [false, true], explicit: [false, true] }),
    predicate({ kind, original, explicit }, observe) {
      const cause = causes[kind]();
      const originalError = original
        ? Object.assign(new Error('original'), { extensions: { source: 'original' } })
        : undefined;
      const extensions = explicit ? { source: 'explicit' } : undefined;
      const error = new shim.GraphQLError('failed', { cause, originalError, extensions });
      const owner = originalError ?? (cause instanceof Error ? cause : undefined);
      const expected = extensions ?? owner?.extensions;
      observe('constructed', kind);
      assert.equal(error.originalError, owner);
      assert.equal(error.cause, cause === undefined ? originalError : cause);
      if (expected) assert.equal(error.extensions, expected);
      const wire = JSON.parse(JSON.stringify(error));
      observe('serialized', wire);
      assert.deepEqual(wire, { message: 'failed', ...(expected && { extensions: expected }) });
    },
  });

  property({
    name: 'located failure ownership',
    states: ['located', 'execution'],
    ...matrix({ kind: Object.keys(causes), promised: [false, true] }),
    async predicate({ kind, promised }, observe) {
      const cause = causes[kind]();
      const located = shim.locatedError(cause, undefined, ['alias']);
      observe('located', kind);
      assert.deepEqual(located.path, ['alias']);
      assert.ok(located.originalError instanceof Error);
      if (cause instanceof Error) assert.equal(located.originalError, cause);
      else {
        assert.equal(located.originalError.cause, cause);
        assert.deepEqual({ ...located.extensions }, {});
      }
      const result = await shim.execute({
        schema: shim.buildSchema('type Query { value: Int }'),
        document: shim.parse('{ alias: value }'),
        rootValue: {
          value() {
            if (promised) return Promise.reject(cause);
            throw cause;
          },
        },
      });
      observe('execution', result.errors?.length);
      assert.equal(result.errors?.length, 1);
      const [error] = result.errors;
      assert.deepEqual(error.path, ['alias']);
      assert.ok(error.originalError instanceof Error);
      assert.equal(result.data.alias, null);
      if (!(cause instanceof Error)) assert.equal(error.toJSON().extensions?.source, undefined);
    },
  });

  // @ref LLP 0017#profile-boundaries
  const enabled = createGraphQL({ features: { incrementalDelivery: true } });
  const directives = {
    defer: [
      '(if: Boolean! = true, label: String) on FRAGMENT_SPREAD | INLINE_FRAGMENT',
      '{ ... @defer { q } }',
    ],
    stream: [
      '(if: Boolean! = true, label: String, initialCount: Int! = 0) on FIELD',
      '{ q @stream }',
    ],
  };
  property({
    name: 'schema profile imports',
    states: ['enabled', 'disabled'],
    ...matrix({ directive: Object.keys(directives), foreign: [false, true], first: [false, true] }),
    predicate({ directive, foreign, first }, observe) {
      const [signature, text] = directives[directive];
      const source = 'type Query { q: [Int] } directive @' + directive + signature;
      const base = schemaFromSDL(api.parseSchema(source));
      const schema = foreign ? { ...base } : base;
      for (const active of [first, !first, first]) {
        observe(active ? 'enabled' : 'disabled', directive);
        if (active) {
          assert.deepEqual(enabled.validateSchema(schema), []);
          assert.deepEqual(enabled.validate(schema, enabled.parse(text)), []);
        } else {
          assert.throws(() => api.validateSchema(schema), /disabled/);
          assert.throws(() => api.validate(schema, api.parse(text)), /disabled/);
        }
      }
    },
  });

  // @ref LLP 0010#scope
  const spread = matrix({ root: [false, true], nested: [false, true], guarded: [false, true] });
  property({
    name: 'shared incremental validation',
    states: ['shared', 'ordered', 'capped'],
    examples: spread.examples.map(flags => ({ flags, count: 12 })),
    arbitrary: fc.record({ flags: spread.arbitrary, count: fc.integer({ min: 8, max: 32 }) }),
    predicate({ flags: { root, nested, guarded }, count }, observe) {
      const schema = shim.buildSchema(
        'type Query { values: [Int] } type Subscription { event: Query }',
      );
      const rules = shim.specifiedRules.filter(rule => rule.name === 'IncrementalDeliveryRule');
      assert.equal(rules.length, 1);
      const suffix = (root ? ' @defer' : '') + (guarded ? ' @skip(if: true)' : '');
      const operations = Array.from(
        { length: count },
        (_, i) => 'subscription S' + i + ' { ...F' + suffix + ' }',
      );
      const fragment =
        'fragment F on Subscription { event { values' + (nested ? ' @stream' : '') + ' } }';
      const document = shim.parse([...operations, fragment].join(' '));
      const set = shim.toNativeDocument(document).definitions.at(-1).selectionSet;
      const field = Object.getOwnPropertyDescriptor(set, 'selections');
      let reads = 0;
      Object.defineProperty(set, 'selections', {
        get() {
          reads++;
          return field.value;
        },
      });
      let actual;
      try {
        actual = shim.validate(schema, document, rules).map(error => error.message);
      } finally {
        Object.defineProperty(set, 'selections', field);
      }
      observe('shared', reads);
      assert.ok(reads > 0 && reads < count);
      const perOperation = [];
      if (root)
        perOperation.push(
          'Directive @defer cannot be used on a mutation or subscription root selection.',
        );
      if (nested && !guarded)
        perOperation.push('Directive @stream must be disabled in a subscription.');
      const expected = operations.flatMap(() => perOperation);
      observe('ordered', actual.length);
      assert.deepEqual(actual, expected);
      const limited = shim
        .validate(schema, document, rules, { maxErrors: 3 })
        .map(error => error.message);
      observe('capped', limited.length);
      assert.deepEqual(
        limited,
        expected.length > 3
          ? [
              ...expected.slice(0, 3),
              'Too many validation errors, error limit reached. Validation aborted.',
            ]
          : expected,
      );
    },
  });
}
