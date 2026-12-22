// @ref LLP 0011#variable-and-argument-adaptation
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as g from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';

const literals = [
  ['Input', '{ id: 1 }', { id: 1, color: 'red' }],
  ['Input', '{ id: 2, color: null }', { id: 2, color: null }],
  ['Input', '{ id: 3, color: $missing }', { id: 3, color: 'red' }],
  ['Input', '{ id: 4, color: BLUE }', { id: 4, color: 'BLUE' }],
  ['Input', '{}', undefined],
  ['Input', '3', undefined],
  ['Input', '{ id: "string" }', undefined],
  ['Input', '{ id: null }', undefined],
  ['Input', '{ id: 1, color: "RED" }', undefined],
  ['Input', '{ id: 1, color: UNKNOWN }', undefined],
  ['Pick', '{ color: RED }', { color: 'red' }],
  ['Pick', '{ color: null }', undefined],
  ['Pick', '{ color: BLUE, id: 1 }', undefined],
  ['Pick', '{}', undefined],
];

function leaf(node, depth) {
  for (let i = 0; i < depth; i++) node = node.next;
  return node;
}

export function shimCoercionProperties({ property }) {
  property({
    name: 'shim coercion literal defaults',
    states: ['valid', 'invalid', 'round trip'],
    ...matrix({ index: Object.keys(literals), detached: [false, true] }),
    draws: 0,
    predicate({ index, detached }, observe) {
      const schema = g.buildSchema(`
        enum Color { RED BLUE }
        input Input { id: Int! color: Color = RED }
        input Pick @oneOf { color: Color id: Int }
        type Query { x(value: Input): Int }
      `);
      const [name, text, expected] = literals[index];
      const type = schema.getType(name);
      schema.getType('Color').getValue('RED').value = 'red';
      const parsed = g.parseValue(text);
      const value = g.valueFromAST(detached ? structuredClone(parsed) : parsed, type, {});
      if (!expected) {
        observe('invalid', text);
        assert.equal(value, undefined);
        if (name === 'Input') {
          const node = g.parse('{ x(value: ' + text + ') }').definitions[0].selectionSet
            .selections[0];
          const field = schema.getQueryType().getFields().x;
          assert.throws(() => g.getArgumentValues(field, node), g.GraphQLError);
        }
        return;
      }
      observe('valid', text);
      assert.deepEqual({ ...value }, expected);
      assert.equal(g.valueFromAST(undefined, type), undefined);
      assert.equal(g.astFromValue(1, type), null);
      const list = new g.GraphQLList(new g.GraphQLNonNull(type));
      assert.equal(g.valueFromAST(g.parseValue('[null]'), list), undefined);
      assert.equal(g.astFromValue([null], list), null);
      const literal = g.astFromValue(value, type);
      observe('round trip', literal?.kind);
      assert.equal(literal?.kind, g.Kind.OBJECT);
      assert.deepEqual({ ...g.valueFromAST(literal, type) }, expected);
      if (expected.color === 'red') assert.match(g.print(literal), /color: RED/);
    },
  });

  property({
    name: 'shim coercion live aliases',
    states: ['projections', 'calls', 'retained'],
    examples: matrix({ depth: [0, 1, 15, 16, 17, 24], supplied: [true, false] }).examples,
    arbitrary: fc.record({ depth: fc.nat(30), supplied: fc.boolean() }),
    draws: 8,
    predicate({ depth, supplied }, observe) {
      const schema = g.buildSchema(`
        enum Color { RED BLUE }
        input Node { next: Node count: Int = 7 colors: [[Color!]] = [[BLUE], [RED, BLUE], null, []] }
        type Query { pick(node: Node!, option: Color, list: [Int!]): Int }
      `);
      const document = g.parse(`
        query Q($node: Node!, $one: Color, $list: [Int!]) {
          a: pick(node: $node, option: $one, list: $list)
          b: pick(node: $node, option: $one, list: $list)
        }
      `);
      const colors = [['BLUE'], ['BLUE', 'RED'], null, []];
      let node = supplied ? { colors } : {};
      for (let i = 0; i < depth; i++) node = { next: node, colors: null };
      const inputs = { node, one: 'RED', list: [1, 2] };
      const red = schema.getType('Color').getValue('RED');
      const markers = [{ index: 0 }, { index: 1 }];
      red.value = markers[0];
      const { variableDefinitions } = document.definitions[0];
      const { variableValues } = g.getVariableValues(schema, variableDefinitions, inputs);
      const initial = leaf(variableValues.coerced.node, depth);
      observe('projections', initial.count);
      assert.equal(variableValues.coerced.one, markers[0]);
      assert.equal(String(variableValues.sources.list.signature.type), '[Int!]');
      assert.equal(initial.colors[1][Number(supplied)], markers[0]);
      const calls = [];
      schema.getQueryType().getFields().pick.resolve = (_, args) => {
        calls.push(args);
        red.value = markers[1];
        return calls.length;
      };
      const result = g.executeSync({ schema, document, variableValues: inputs });
      observe('calls', calls.length);
      assert.equal(result.errors, undefined);
      assert.deepEqual({ ...result.data }, { a: 1, b: 2 });
      assert.notEqual(calls[0], calls[1]);
      for (const [i, args] of calls.entries()) {
        const last = leaf(args.node, depth);
        observe('retained', last.count);
        assert.equal(Object.getPrototypeOf(last), null);
        assert.equal(last.count, 7);
        assert.equal(args.option, markers[i]);
        assert.deepEqual(args.list, [1, 2]);
        assert.equal(last.colors[1][Number(supplied)], markers[i]);
        assert.deepEqual(last.colors[0], ['BLUE']);
        assert.deepEqual(last.colors.slice(2), [null, []]);
      }
      assert.equal(initial.colors[1][Number(supplied)], markers[0]);
      assert.equal(colors[1][1], 'RED');
    },
  });

  property({
    name: 'shim coercion absent input maps',
    states: ['empty', 'type', 'limit', 'lookup'],
    ...matrix({ absent: [null, undefined], invalid: [0, 1, 2], cap: [0, 1, 2] }),
    draws: 0,
    predicate({ absent, invalid, cap }, observe) {
      const schema = g.buildSchema('type Query { x: Int }');
      const empty = g.getVariableValues(schema, [], absent);
      observe('empty', Object.keys(empty.variableValues.coerced));
      assert.deepEqual(Object.keys(empty.variableValues.coerced), []);
      const types = ['[Query!]!', 'Missing'].slice(0, invalid);
      const entries = [...types, 'Int = 0', 'Query'].map((type, i) => '$v' + i + ': ' + type);
      const operation = g.parse('query Q(' + entries.join(', ') + ') { x }').definitions[0];
      const definitions = operation.variableDefinitions;
      const { errors } = g.getVariableValues(
        schema,
        definitions,
        absent,
        cap === 2 ? undefined : { maxErrors: cap },
      );
      assert.equal(errors.length, Math.min(cap, invalid) + 1);
      for (const [i, error] of errors.slice(0, -1).entries()) {
        observe('type', i);
        assert.ok(error instanceof g.GraphQLError);
        assert.equal(error.nodes[0], definitions[i].type);
        assert.ok(error.message.includes(types[i]));
      }
      const terminal = errors.at(-1);
      assert.ok(terminal instanceof g.GraphQLError);
      if (invalid > cap) {
        observe('limit', cap);
        assert.match(terminal.message, /limit reached/);
      } else {
        observe('lookup', invalid);
        assert.ok(terminal.originalError instanceof TypeError);
        assert.equal(terminal.cause, terminal.originalError);
      }
    },
  });

  property({
    name: 'shim coercion shared defaults',
    states: ['arguments', 'shared', 'live'],
    ...matrix({ depth: [0, 14, 16, 17] }),
    draws: 0,
    predicate({ depth }, observe) {
      const list = '['.repeat(depth) + 'Int' + ']'.repeat(depth);
      const schema = g.buildSchema(`
        enum Color { RED }
        input Leaf { color: Color = RED }
        input Parent { leaf: Leaf = {} }
        input Pair { a: Parent = {} b: Parent = {} }
        input Nest { next: Nest pair: Pair }
        type Query { x(n: Nest, list: ${list}): Int }
      `);
      const document = g.parse('query Q($n: Nest) { a: x(n: $n, list: 1) b: x(n: $n, list: 1) }');
      const red = schema.getType('Color').getValue('RED');
      red.value = 1;
      const pairs = [];
      const lists = [];
      schema.getQueryType().getFields().x.resolve = (_, args) => {
        const pair = leaf(args.n, depth).pair;
        pairs.push(pair);
        lists.push(args.list);
        red.value++;
        return pair.b.leaf.color;
      };
      let n = { pair: {} };
      for (let i = 0; i < depth; i++) n = { next: n };
      const result = g.executeSync({ schema, document, variableValues: { n } });
      observe('arguments', pairs.length);
      assert.equal(result.errors, undefined);
      assert.equal(pairs.length, 2);
      let expected = 1;
      for (let i = 0; i < depth; i++) expected = [expected];
      assert.deepEqual(lists, [expected, expected]);
      for (const { a, b } of pairs) {
        observe('shared', a.leaf === b.leaf);
        assert.equal(a.leaf, b.leaf);
      }
      observe('live', result.data);
      assert.notEqual(pairs[0].a.leaf, pairs[1].a.leaf);
      assert.deepEqual({ ...result.data }, { a: 1, b: 2 });
    },
  });

  // @ref LLP 0011#shapes-at-the-boundary-decided
  property({
    name: 'shim coercion scalar error paths',
    states: ['failed', 'recovered', 'callback'],
    examples: matrix({ index: [0, 2], detached: [true, false], nullable: [true, false] }).examples,
    arbitrary: fc.record({ index: fc.nat(7), detached: fc.boolean(), nullable: fc.boolean() }),
    draws: 8,
    predicate({ index, detached, nullable }, observe) {
      const schema = g.buildSchema(`
        scalar Token
        input Box { tokens: [Token!]! }
        type Query { read(boxes: [Box!]!, other: Box): Int }
      `);
      const token = schema.getType('Token');
      const detail = Object.freeze({ code: 'INVALID_TOKEN' });
      const cause = new g.GraphQLError('bad token', { extensions: detail });
      const opaque = { data: index };
      token.parseValue = value => {
        if (value === 'bad') throw cause;
        return opaque;
      };
      const source = 'query Q($boxes: [Box!]!, $other: Box) { read(boxes: $boxes, other: $other) }';
      const document = g.parse(source);
      const defs = document.definitions[0].variableDefinitions;
      const nodes = detached ? structuredClone(defs) : defs;
      const tokens = Array(index).fill('ok');
      const variables = {
        boxes: [{ tokens: [] }, { tokens: [...tokens, 'bad'] }],
        other: nullable ? null : { tokens: [] },
      };
      const calls = [];
      schema.getQueryType().getFields().read.resolve = (_, args) => {
        calls.push(args);
        return args.boxes[1].tokens.length;
      };
      const request = { schema, document, variableValues: variables };
      const errors = [
        g.getVariableValues(schema, nodes, variables).errors,
        g.validateExecutionArgs(request),
        g.executeSync(request).errors,
      ];
      for (const list of errors) {
        assert.equal(list.length, 1);
        const [error] = list;
        observe('failed', error.extensions.inputPath);
        assert.ok(error instanceof g.GraphQLError);
        assert.equal(error.originalError, cause);
        assert.equal(error.cause, cause);
        assert.deepEqual(
          { ...error.extensions },
          { ...detail, inputPath: ['boxes', 1, 'tokens', index] },
        );
      }
      assert.equal(calls.length, 0);
      variables.boxes[1].tokens[index] = 'ok';
      const { variableValues } = g.getVariableValues(schema, nodes, variables);
      observe('recovered', variableValues.coerced.boxes.length);
      assert.equal(String(variableValues.sources.boxes.signature.type), '[Box!]!');
      assert.equal(variableValues.coerced.boxes[1].tokens[index], opaque);
      const result = g.executeSync(request);
      observe('callback', calls.length);
      assert.equal(result.errors, undefined);
      assert.equal(result.data.read, index + 1);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].boxes[1].tokens[index], opaque);
      assert.equal(calls[0].other === null, nullable);
    },
  });

  // @ref LLP 0011#shapes-at-the-boundary-decided
  property({
    name: 'shim parseLiteral-only scalar defaults',
    states: ['inputField', 'argument', 'executed'],
    ...matrix({ hasCoerce: [false, true] }),
    draws: 0,
    predicate({ hasCoerce }, observe) {
      const calls = [];
      const Tok = new g.GraphQLScalarType({
        name: 'Tok',
        serialize: v => v,
        parseValue: v => 'pv:' + v,
        parseLiteral(ast) {
          calls.push('parseLiteral');
          return 'pl:' + ast.value;
        },
        ...(hasCoerce
          ? {
              coerceInputLiteral(ast) {
                calls.push('coerceInputLiteral');
                return 'cil:' + ast.value;
              },
            }
          : {}),
      });
      const Query = new g.GraphQLObjectType({
        name: 'Query',
        fields: { ping: { type: g.GraphQLString, resolve: () => 'ok' } },
      });
      const base = new g.GraphQLSchema({ query: Query, types: [Tok] });
      const extended = g.extendSchema(
        base,
        g.parse(`
          input Box { tok: Tok = "abc" }
          extend type Query { echo(b: Box = { tok: "def" }): String }
        `),
      );
      const boxField = extended.getType('Box').getFields().tok;
      const echoArg = extended.getQueryType().getFields().echo.args[0];
      const prefix = hasCoerce ? 'cil:' : 'pl:';
      assert.equal(boxField.defaultValue, prefix + 'abc');
      observe('inputField', boxField.defaultValue);
      assert.deepEqual({ ...echoArg.defaultValue }, { tok: prefix + 'def' });
      observe('argument', echoArg.defaultValue.tok);
      assert.ok(calls.includes(hasCoerce ? 'coerceInputLiteral' : 'parseLiteral'));
      extended.getQueryType().getFields().echo.resolve = (_root, args) => args.b.tok;
      const res = g.executeSync({ schema: extended, document: g.parse('{ echo }') });
      assert.equal(res.errors, undefined);
      assert.equal(res.data.echo, prefix + 'def');
      observe('executed', res.data.echo);
    },
  });
}
