// @ref LLP 0011#shapes-at-the-boundary-decided
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Kind } from '@gqqql/ast';
import * as shim from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';

export function shimProperties({ api, property }) {
  property({
    name: 'shim required AST lists',
    states: ['definitions', 'selections', 'fields', 'round trip'],
    examples: [[], [0], [0, 1, 3], [2, 0]],
    arbitrary: fc.array(fc.nat(5), { maxLength: 5 }),
    predicate(widths, observe) {
      const definitions = widths.map((width, i) => {
        const fields = Array.from({ length: width }, (_, j) => 'a' + j + ': value');
        const [operation] = api.parse(`query Q${i} { ${fields.join(' ') || 'value'} }`).definitions;
        if (width) return operation;
        return { ...operation, selectionSet: { kind: Kind.SelectionSet, selections: [] } };
      });
      const native = { kind: Kind.Document, definitions };
      const document = shim.fromNativeDocument(native);
      observe('definitions', document.definitions?.length);
      assert.equal(document.kind, shim.Kind.DOCUMENT);
      assert.ok(Array.isArray(document.definitions));
      assert.equal(document.definitions.length, widths.length);
      for (const [i, operation] of document.definitions.entries()) {
        const { selections } = operation.selectionSet;
        observe('selections', selections?.length);
        assert.equal(operation.name.value, 'Q' + i);
        assert.ok(Array.isArray(selections));
        assert.equal(selections.length, widths[i]);
        for (const [j, field] of selections.entries()) {
          observe('fields', field.name.value);
          assert.equal(field.name.value, 'value');
          assert.equal(field.alias.value, 'a' + j);
          assert.equal(field.arguments, undefined);
          assert.equal(field.directives, undefined);
        }
      }
      const restored = shim.toNativeDocument(document);
      observe('round trip', restored.definitions.length);
      assert.deepEqual(restored, native);
    },
  });

  const sources = matrix({ newline: ['', '\n', '\r', '\r\n'], explicit: [true, false] });
  property({
    name: 'shim schema syntax ownership',
    states: ['rejected', 'source', 'locations', 'excerpt', 'response', 'relocated'],
    examples: [
      { flags: { newline: '', explicit: true }, spaces: 0, offset: 1 },
      ...sources.examples.map(flags => ({ flags, spaces: 2, offset: 5 })),
    ],
    arbitrary: fc.record({
      flags: sources.arbitrary,
      spaces: fc.nat(20),
      offset: fc.integer({ min: 1, max: 30 }),
    }),
    predicate({ flags: { newline, explicit }, spaces, offset }, observe) {
      const prefix = newline ? '# 🚀' + newline : '';
      const line = ' '.repeat(spaces) + 'type Query { value: ';
      const text = prefix + line + '}';
      const source = new shim.Source(text, 'schema', { line: offset, column: offset });
      let error;
      assert.throws(
        () => shim.buildSchema(explicit ? source : text),
        failure => {
          error = failure;
          observe('rejected', failure.name);
          return failure instanceof shim.GraphQLError && /^Syntax Error:/.test(failure.message);
        },
      );
      observe('source', error.positions);
      if (explicit) assert.equal(error.source, source);
      assert.equal(error.source?.body, text);
      assert.deepEqual(error.positions, [prefix.length + line.length]);
      const locations = [{ line: newline ? 2 : 1, column: line.length + 1 }];
      observe('locations', error.locations);
      assert.deepEqual(error.locations, locations);
      const origin = explicit ? offset : 1;
      const row = origin + (newline ? 1 : 0);
      const column = line.length + (newline ? 1 : origin);
      const excerpt = error.toString();
      observe('excerpt', excerpt);
      assert.ok(excerpt.includes(`${explicit ? 'schema' : 'GraphQL request'}:${row}:${column}\n`));
      const response = JSON.parse(JSON.stringify(error));
      observe('response', response);
      assert.deepEqual(response, { message: error.message, locations });
      const replacement = [{ line: row, column }];
      assert.equal(Reflect.set(error, 'locations', replacement), true);
      const path = ['schemas', offset];
      const located = shim.locatedError(error, undefined, path);
      observe('relocated', located.toJSON());
      assert.equal(located.originalError, error);
      assert.equal(located.cause, error);
      assert.equal(located.source, error.source);
      assert.equal(located.locations, replacement);
      assert.deepEqual(located.toJSON(), { message: error.message, locations: replacement, path });
    },
  });

  // @ref LLP 0011#dispatch-for-specified-validation-rules
  const passes = matrix({ count: [1, 63, 64, 65], foreign: [false, true] });
  property({
    name: 'shim scalar rule replacement',
    states: ['primed', 'live hook', 'additional rule', 'recovered'],
    examples: passes.examples,
    arbitrary: fc.record({ count: fc.integer({ min: 1, max: 72 }), foreign: fc.boolean() }),
    predicate({ count, foreign }, observe) {
      const schema = shim.buildSchema('scalar Token type Query { f(tokens: [Token!]): Int }');
      const scalar = schema.getType('Token');
      const expected = Array.from({ length: count }, (_, i) => String(i));
      const parsed = shim.parse(`{ f(tokens: [${expected.join(' ')}]) missing }`);
      const document = foreign ? { ...parsed } : parsed;
      const rules = [shim.ValuesOfCorrectTypeRule];
      const calls = [];
      scalar.parseLiteral = node => {
        calls.push(node.value);
        return node.value;
      };
      const initial = shim.validate(schema, document, rules);
      observe('primed', calls.slice());
      assert.deepEqual(initial, []);
      assert.deepEqual(calls, expected);

      const rejected = new shim.GraphQLError('rejected token');
      const accept = scalar.parseLiteral;
      scalar.parseLiteral = node => {
        const value = accept(node);
        if (value === expected.at(-1)) throw rejected;
        return value;
      };
      calls.length = 0;
      const live = shim.validate(schema, document, rules);
      observe('live hook', calls.slice());
      assert.deepEqual(calls, expected);
      assert.equal(live.length, 1);
      assert.equal(live[0], rejected);

      scalar.parseLiteral = accept;
      calls.length = 0;
      const errors = shim.validate(schema, document, [...rules, shim.FieldsOnCorrectTypeRule]);
      observe(
        'additional rule',
        errors.map(error => error.message),
      );
      assert.deepEqual(calls, expected);
      assert.equal(errors.length, 1);
      assert.match(errors[0].message, /missing/);
      calls.length = 0;
      const recovered = shim.validate(schema, document, rules);
      observe('recovered', calls);
      assert.deepEqual(recovered, []);
      assert.deepEqual(calls, expected);
    },
  });

  // @ref LLP 0011#resolver-routing-by-coordinate
  const routes = matrix({ foreign: [false, true], named: [false, true], fallback: [false, true] });
  property({
    name: 'shim abstract resolver routing',
    states: ['validated', 'dispatch', 'result'],
    examples: [
      { flags: { foreign: false, named: false, fallback: false }, names: ['A'] },
      ...routes.examples.map(flags => ({ flags, names: ['A', 'B', 'A'] })),
    ],
    arbitrary: fc.record({
      flags: routes.arbitrary,
      names: fc.array(fc.constantFrom('A', 'B'), { minLength: 1, maxLength: 6 }),
    }),
    predicate({ flags: { foreign, named, fallback }, names }, observe) {
      const schema = shim.buildSchema(`
        interface Node { id: Int }
        type A implements Node { id: Int }
        type B implements Node { id: Int }
        type Query { node: Node }
      `);
      schema.getQueryType().getFields().node.resolve = root => root.node;
      const selections = 'kind: __typename answer: id';
      const parsed = shim.parse(
        named
          ? `{ item: node { ...F } } fragment F on Node { ${selections} }`
          : `{ item: node { ... on Node { ${selections} } } }`,
      );
      const document = foreign ? { ...parsed } : parsed;
      const errors = shim.validate(schema, document);
      observe('validated', errors.length);
      assert.deepEqual(errors, []);
      for (const [round, name] of names.entries()) {
        const calls = [];
        const rootValue = { node: { __typename: name } };
        const contextValue = { round };
        const resolve = route => (parent, args, context, info) => {
          calls.push({
            route,
            parent: parent === rootValue.node,
            context: context === contextValue,
            coordinate: info.parentType.name + '.' + info.fieldName,
            path: [info.path.prev.key, info.path.key],
            operation: info.operation === document.definitions[0],
          });
          return round;
        };
        const installed = !fallback || round === 0;
        schema.getType(name).getFields().id.resolve = installed ? resolve('field') : undefined;
        const result = shim.executeSync({
          schema,
          document,
          rootValue,
          contextValue,
          fieldResolver: resolve('fallback'),
        });
        observe('dispatch', calls);
        assert.deepEqual(calls, [
          {
            route: installed ? 'field' : 'fallback',
            parent: true,
            context: true,
            coordinate: name + '.id',
            path: ['item', 'answer'],
            operation: true,
          },
        ]);
        observe('result', result.data?.item);
        assert.equal(result.errors, undefined);
        assert.deepEqual({ ...result.data.item }, { kind: name, answer: round });
      }
    },
  });
}
