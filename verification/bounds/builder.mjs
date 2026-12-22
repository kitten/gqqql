// @ref LLP 0019#fields-scalar-shorthand-overloads-and-policies
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createBuilder, Kind, printSDL } from '@gqqql/builder';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { matrix } from '../harness/property.mjs';

const routes = [
  ['rest', undefined, 'plainResolvers'],
  ['three', undefined, 'plainResolvers'],
  ['four', undefined, 'resolvers'],
  ['three', true, 'plainResolvers'],
  ['rest', true, 'plainResolvers'],
  ['rest', false, 'resolvers'],
  ['three', false, 'resolvers'],
  ['four', false, 'resolvers'],
];

export function builderProperties({ property }) {
  const t = createBuilder();
  const document = parse('{ omitted: value explicit: value(n: null) supplied: value(n: 7) }');
  const fallbacks = ['missing', 'undefined', 'null', 'int', 'literal'];
  const routesAndDefaults = matrix({
    route: routes,
    fallback: fallbacks,
    shorthand: [false, true],
  });
  property({
    name: 'builder resolver arguments',
    states: ['plainResolvers', 'resolvers', 'calls', 'result'],
    examples: routesAndDefaults.examples.map(row => ({ ...row, n: 0 })),
    arbitrary: fc.record({
      route: fc.constantFrom(...routes),
      fallback: fc.constantFrom(...fallbacks),
      n: fc.integer(),
      shorthand: fc.boolean(),
    }),
    async predicate({ route: [arity, override, registry], fallback, n, shorthand }, observe) {
      const root = {};
      const context = {};
      const calls = [];
      function record(values) {
        const [parent, args, ctx, field] = values;
        calls.push({
          count: values.length,
          parent: parent === root,
          context: ctx === context,
          args: { ...args },
          key: field?.responseKey,
        });
        return Object.hasOwn(args, 'n') ? args.n : -1;
      }
      const resolve = {
        rest: (...values) => record(values),
        three: function (parent, args, ctx) {
          return record(arguments);
        },
        four: function (parent, args, ctx, field) {
          return record(arguments);
        },
      }[arity];
      // @ref LLP 0019#inputs-and-defaults
      const defaults = {
        missing: {},
        undefined: { default: undefined },
        null: { default: null },
        int: { default: n },
        literal: { defaultLiteral: { kind: Kind.Int, value: String(n) } },
      };
      const args = { n: t.arg({ type: t.int, ...defaults[fallback] }) };
      const options = {
        args,
        resolve,
        ...(override === undefined ? {} : { plainResolver: override }),
      };
      const query = t.object(t.objectRef()('Query'), {
        fields: f => ({ value: shorthand ? f.int(options) : f.field({ type: t.int, ...options }) }),
      });
      const bundle = t.schema({ query, types: [], root });
      const installed = Object.keys(bundle).filter(
        key => key.endsWith('Resolvers') || key === 'resolvers',
      );
      observe(registry, installed);
      assert.deepEqual(installed, [registry]);
      assert.equal(bundle[registry]['Query.value'], resolve);

      const result = await execute({ ...bundle, context, document });
      const absent = fallback === 'missing' || fallback === 'undefined';
      const omitted = absent ? {} : { n: fallback === 'null' ? null : n };
      const plain = registry === 'plainResolvers';
      observe('calls', calls);
      assert.deepEqual(
        calls,
        Object.entries({ omitted, explicit: { n: null }, supplied: { n: 7 } }).map(
          ([key, args]) => ({
            count: plain ? 3 : 4,
            parent: true,
            context: true,
            args,
            key: plain ? undefined : key,
          }),
        ),
      );
      observe('result', result.data);
      assert.equal(result.errors, undefined);
      assert.deepEqual(
        { ...result.data },
        { omitted: absent ? -1 : omitted.n, explicit: null, supplied: 7 },
      );
    },
  });

  // @ref LLP 0019#ref-domains-wrappers-and-output-shapes
  const copies = matrix({ copy: ['spread', 'inherit', 'descriptors'], wrapped: [false, true] });
  property({
    name: 'builder expression ownership',
    states: ['original', 'copy'],
    examples: copies.examples.flatMap(row => [0, 3].map(depth => ({ ...row, depth }))),
    arbitrary: fc.record({
      copy: fc.constantFrom('spread', 'inherit', 'descriptors'),
      wrapped: fc.boolean(),
      depth: fc.nat(8),
    }),
    predicate({ copy, wrapped, depth }, observe) {
      const original = wrapped ? t.nonNull(t.int) : t.int;
      const clone = {
        spread: () => ({ ...original }),
        inherit: () => Object.create(original),
        descriptors: () =>
          Object.create(
            Object.getPrototypeOf(original),
            Object.getOwnPropertyDescriptors(original),
          ),
      }[copy]();
      function lists(type) {
        for (let i = 0; i < depth; i++) type = [type];
        return type;
      }
      const type = lists(original);
      const args = { n: t.arg({ type }) };
      const query = t.object(t.objectRef()('Query'), {
        fields: f => ({ value: f.int({ args, resolve: () => 1 }) }),
      });
      const sdl = printSDL(t.schema({ query, types: [] }));
      const expected = '['.repeat(depth) + (wrapped ? 'Int!' : 'Int') + ']'.repeat(depth);
      observe('original', sdl);
      assert.equal(typeof sdl, 'string');
      assert.deepEqual(
        parseSchema(sdl),
        parseSchema('type Query { value(n: ' + expected + '): Int }'),
      );
      let error;
      try {
        t.arg({ type: lists(clone) });
      } catch (cause) {
        if (!(cause instanceof TypeError)) throw cause;
        error = cause.message;
      }
      observe('copy', error);
      assert.match(error ?? '', /original builder type expression/);
    },
  });
}
