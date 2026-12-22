// @ref LLP 0011#variable-and-argument-adaptation
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as g from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';

const scalars = [
  [g.GraphQLID, '42', 'IntValue'],
  [g.GraphQLID, '01', 'StringValue'],
  [g.GraphQLFloat, 0.5, 'FloatValue'],
  [g.GraphQLString, '# 🌍', 'StringValue'],
  [g.GraphQLBoolean, false, 'BooleanValue'],
  [g.GraphQLInt, -2, 'IntValue'],
];

export function shimValueProperties({ property }) {
  property({
    name: 'shim extra typed literals',
    states: ['kind', 'list', 'required', 'variable'],
    ...matrix({ scalar: Object.keys(scalars), depth: [1, 2, 9, 40] }),
    draws: 0,
    predicate({ scalar, depth }, observe) {
      const [type, value, kind] = scalars[scalar];
      const node = g.astFromValue(value, type);
      observe('kind', node.kind);
      assert.equal(node.kind, kind);
      assert.equal(g.valueFromAST(node, type), value);
      let wrapper = type;
      let items = value;
      let singleton = value;
      for (let i = 0; i < depth; i++) {
        wrapper = new g.GraphQLList(wrapper);
        items = i ? [items, [], null] : [value, null];
        singleton = [singleton];
      }
      const literal = g.astFromValue(items, wrapper);
      observe('list', literal?.kind);
      assert.equal(literal?.kind, g.Kind.LIST);
      let inner = literal;
      for (let i = 1; i < depth; i++) inner = inner.values[0];
      assert.deepEqual(
        inner.values.map(item => item.kind),
        [kind, g.Kind.NULL],
      );
      assert.deepEqual(g.valueFromAST(literal, wrapper), items);
      assert.deepEqual(g.valueFromAST(g.parseConstValue(g.print(literal)), wrapper), items);
      assert.deepEqual(g.valueFromAST(node, wrapper), singleton);
      const required = new g.GraphQLNonNull(wrapper);
      observe('required', String(required));
      assert.equal(g.astFromValue(null, required), null);
      assert.equal(g.astFromValue(undefined, wrapper), null);
      assert.equal(g.valueFromAST(g.parseValue('null'), required), undefined);
      const variable = g.parseValue('$v');
      observe('variable', variable.name.value);
      assert.equal(g.valueFromAST(variable, wrapper, { v: items }), items);
      assert.equal(g.valueFromAST(variable, required, { v: null }), undefined);
      assert.deepEqual(g.valueFromAST(g.parseValue('[$v]'), wrapper, {}), [null]);
      assert.equal(
        g.valueFromAST(g.parseValue('[$v]'), new g.GraphQLList(required), {}),
        undefined,
      );
    },
  });

  property({
    name: 'shim extra scalar variables',
    states: ['literal', 'ordinary', 'substituted'],
    examples: [false, true, -3.5, null, [[0, 1], []], { a: ['x', true, null] }],
    arbitrary: fc.array(
      fc.oneof(fc.integer(), fc.boolean(), fc.string({ maxLength: 12 }), fc.constant(null)),
      { maxLength: 7 },
    ),
    draws: 24,
    predicate(value, observe) {
      const expression = g.parseValue(
        '{ data: [$x, {nested: $x}, $missing], omit: $missing, tag: OK }',
      );
      const variables = Object.assign(Object.create({ missing: 4 }), { x: value });
      const scalar = new g.GraphQLScalarType({
        name: 'JSON',
        coerceInputLiteral(node) {
          observe('literal', node.kind);
          g.visit(node, { Variable: () => assert.fail('Variable in constant input') });
          return g.valueFromASTUntyped(node);
        },
      });
      const ordinary = g.valueFromASTUntyped(expression, variables);
      observe('ordinary', ordinary.tag);
      assert.equal(Object.getPrototypeOf(ordinary), null);
      assert.equal(ordinary.data[0], value);
      assert.equal(ordinary.data[1].nested, value);
      assert.equal(ordinary.data[2], undefined);
      const result = scalar.parseLiteral(expression, variables);
      observe('substituted', Object.keys(result));
      assert.deepEqual(JSON.parse(JSON.stringify(result)), {
        data: [value, { nested: value }, null],
        tag: 'OK',
      });
    },
  });

  property({
    name: 'shim extra variable projections',
    states: ['signature', 'arguments', 'directive', 'invalid'],
    ...matrix({
      supplied: [true, false],
      mapped: [true, false],
      optional: [true, false],
      skip: [true, false],
    }),
    draws: 0,
    predicate({ supplied, mapped, optional, skip }, observe) {
      const schema = g.buildSchema(`
        enum Color { RED BLUE }
        input Options { colors: [[Color]] n: Int = 7 }
        type Query { paint(o: Options!, x: Int = 3): Color }
      `);
      const { variableDefinitions, selectionSet } = g.parse(`
        query Q($o: Options! = { colors: [[RED]] }, $x: Int, $skip: Boolean!) {
          paint(o: $o, x: $x) @skip(if: $skip)
        }
      `).definitions[0];
      const color = schema.getType('Color');
      const marker = mapped ? { color: 'RED' } : 'RED';
      color.getValue('RED').value = marker;
      const inputs = {
        skip,
        ...(supplied && { o: { colors: [['BLUE', 'RED'], null] } }),
        ...(optional && { x: null }),
      };
      const result = g.getVariableValues(schema, variableDefinitions, inputs);
      assert.equal(result.errors, undefined);
      const { sources, coerced } = result.variableValues;
      observe('signature', Object.keys(sources));
      assert.equal(sources.o.value, inputs.o);
      assert.equal(sources.o.signature.default.literal, variableDefinitions[0].defaultValue);
      assert.equal(g.getNamedType(sources.o.signature.type), schema.getType('Options'));
      assert.equal(Object.hasOwn(sources.x, 'value'), optional);
      assert.equal(coerced.o.colors[0].at(-1), marker);
      assert.equal(coerced.o.n, 7);
      assert.equal(inputs.o?.colors[0][1], supplied ? 'RED' : undefined);
      const field = schema.getQueryType().getFields().paint;
      const node = selectionSet.selections[0];
      for (const values of [result.variableValues, coerced]) {
        const args = g.getArgumentValues(field, node, values);
        observe('arguments', args.x);
        assert.equal(Object.getPrototypeOf(args), null);
        assert.equal(args.o, coerced.o);
        assert.equal(args.x, optional ? null : 3);
        const directive = g.getDirectiveValues(g.GraphQLSkipDirective, node, values);
        observe('directive', directive.if);
        assert.deepEqual({ ...directive }, { if: skip });
        assert.equal(g.getDirectiveValues(g.GraphQLIncludeDirective, node, values), undefined);
      }
      const errors = g.getVariableValues(schema, variableDefinitions, {
        ...inputs,
        o: null,
      }).errors;
      observe('invalid', errors.length);
      assert.ok(errors[0] instanceof g.GraphQLError);
      assert.throws(() => g.getArgumentValues(field, node, {}), g.GraphQLError);
    },
  });
}
