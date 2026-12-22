// @ref LLP 0011#dispatch-for-specified-validation-rules
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as g from '@gqqql/graphql-js';
import { matrix } from '../harness/property.mjs';

export function shimValidationProperties({ property }) {
  property({
    name: 'shim validation context',
    states: ['references', 'variables', 'fields', 'arguments', 'outcome'],
    ...matrix({ detached: [true, false], report: [true, false], repeat: [true, false] }),
    draws: 0,
    predicate({ detached, report, repeat }, observe) {
      const schema = g.buildSchema(
        'enum C { A B } input I { c: C } type Query { x(i: I, n: Int): String }',
      );
      const parsed = g.parse(`
        query Q($n: Int, $yes: Boolean!) { ...F ${repeat ? '...F' : ''} }
        fragment F on Query { ...G @include(if: $yes) }
        fragment G on Query { x(i: { c: B }, n: $n) }
      `);
      const document = detached ? structuredClone(parsed) : parsed;
      const [operation, f, child] = document.definitions;
      const diagnostics = [];
      const calls = [];
      function rule(context) {
        assert.equal(context.getSchema(), schema);
        assert.equal(context.getDocument(), document);
        const references = context.getRecursivelyReferencedFragments(operation);
        observe(
          'references',
          references.map(d => d.name.value),
        );
        assert.deepEqual(references, [f, child]);
        assert.equal(context.getFragmentSignatureByName()('G').definition, child);
        assert.equal(context.getFragment('F'), f);
        assert.equal(context.getFragmentSpreads(operation.selectionSet).length, repeat ? 2 : 1);
        const usages = context
          .getRecursiveVariableUsages(operation)
          .map(({ node, type }) => [node.name.value, String(type)]);
        observe('variables', usages);
        assert.deepEqual(usages, [
          ['yes', 'Boolean!'],
          ['n', 'Int'],
        ]);
        return {
          Directive() {
            assert.equal(context.getDirective(), schema.getDirective('include'));
          },
          Field(node) {
            const field = context.getFieldDef();
            calls.push(node.name.value);
            observe('fields', calls.slice());
            assert.equal(context.getParentType(), schema.getQueryType());
            assert.equal(context.getType(), schema.getType('String'));
            assert.equal(field, schema.getQueryType().getFields().x);
            if (report) {
              const error = new g.GraphQLError('reported', { nodes: node });
              diagnostics.push(error);
              context.reportError(error);
            }
          },
          Argument(node) {
            const arg = context.getArgument();
            observe('arguments', arg.name);
            assert.equal(arg.name, node.name.value);
            assert.equal(context.getInputType(), arg.type);
          },
          EnumValue() {
            assert.equal(context.getParentInputType(), schema.getType('I'));
            assert.equal(context.getEnumValue(), schema.getType('C').getValue('B'));
          },
        };
      }
      const errors = g.validate(schema, document, [rule]);
      observe('outcome', errors.length);
      assert.deepEqual(calls, ['x']);
      assert.equal(errors.length, Number(report));
      assert.equal(errors[0], diagnostics[0]);
    },
  });

  // @ref LLP 0011#scope-decided
  property({
    name: 'shim parser modes',
    states: ['type', 'coordinate', 'constant', 'custom', 'error'],
    examples: [0, 1, 4, 9],
    draws: 16,
    arbitrary: fc.nat(12),
    predicate(depth, observe) {
      const spelling = '['.repeat(depth) + 'Int!' + ']!'.repeat(depth);
      const expression = '['.repeat(depth) + '1' + ']'.repeat(depth);
      const schema = g.buildSchema('type Query { value: Int }');
      const type = g.parseType(spelling, { lexer: new g.Lexer(new g.Source(spelling)) });
      observe('type', g.print(type));
      assert.equal(g.print(type), spelling);
      assert.equal(String(g.typeFromAST(schema, type)), spelling);
      assert.equal(g.typeFromAST(schema, g.parseType('[Missing!]!')), undefined);
      const coordinate = ['Query', 'Query.f', 'Query.f(x:)', '@d', '@d(x:)'][depth % 5];
      observe('coordinate', coordinate);
      assert.equal(g.print(g.parseSchemaCoordinate(coordinate)), coordinate);
      for (const parse of [g.parseConstValue, g.parseValue]) {
        const source = new g.Source(expression);
        const native = parse(source);
        const custom = parse(source, { lexer: new g.Lexer(source) });
        observe('constant', custom.kind);
        assert.equal(g.print(custom), expression);
        assert.deepEqual(g.toNativeNode(native), g.toNativeNode(custom));
      }
      const text = `query Q($x: ${spelling} = ${expression}) { ...F(x: $x) }
        fragment F($x: ${spelling}) on Query { a(x: $x) @include(if: true) }`;
      const document = g.parse(text, { fragmentArguments: true });
      const custom = g.parse(text, {
        experimentalFragmentArguments: true,
        lexer: new g.Lexer(new g.Source(text)),
      });
      observe('custom', custom.definitions.length);
      assert.equal(g.print(custom), g.print(document));
      const bad = ['?', '01', '..', '"unterminated', '# \ud800', '1.'][depth % 6];
      const source = new g.Source(' '.repeat(depth) + bad);
      assert.throws(
        () => g.stripIgnoredCharacters(source),
        error => {
          observe('error', error.positions);
          assert.equal(error.source, source);
          assert.equal(error.locations[0].line, 1);
          assert.ok(error.locations[0].column >= depth + 1);
          return error instanceof g.GraphQLError;
        },
      );
    },
  });

  // @ref LLP 0011#shapes-at-the-boundary-decided
  property({
    name: 'shim schema extensions',
    states: ['schema', 'extended', 'config', 'invalid'],
    ...matrix({ detached: [true, false], tag: [true, false], defaults: [true, false] }),
    draws: 0,
    predicate({ detached, tag, defaults }, observe) {
      const initial = `
        scalar Text
        enum State { ON OFF }
        input Options { n: Int! ${defaults ? '= 1' : ''} }
        interface Node { id: ID }
        type Item implements Node { id: ID }
        union Either = Item
        type Query { value(input: Options, state: State): Text }
      `;
      const document = g.parse(initial);
      g.assertValidSDL(document);
      const base = g.buildASTSchema(detached ? structuredClone(document) : document);
      const extension = g.parse(`
        ${tag ? 'directive @audit on FIELD_DEFINITION' : ''}
        extend type Query { extra: String ${tag ? '@audit' : ''} }
      `);
      observe('schema', Object.keys(base.getQueryType().getFields()));
      const resolver = () => 'kept';
      base.getQueryType().getFields().value.resolve = resolver;
      g.assertValidSDLExtension(extension, base);
      const extended = g.extendSchema(base, extension);
      g.assertValidSchema(extended);
      observe('extended', Object.keys(extended.getQueryType().getFields()));
      assert.equal(extended.getQueryType().getFields().value.resolve, resolver);
      assert.equal(base.getQueryType().getFields().extra, undefined);
      assert.equal(Boolean(extended.getDirective('audit')), tag);
      const rebuilt = g.buildSchema(g.printSchema(extended));
      assert.deepEqual(Object.keys(rebuilt.getQueryType().getFields()), ['value', 'extra']);
      for (const name of ['Query', 'Either', 'Options', 'Node', 'State', 'Text']) {
        const type = extended.getType(name);
        const config = type.toConfig();
        observe('config', config.name);
        assert.equal(config.name, name);
        assert.equal(type.toJSON(), name);
      }
      const input = extended.getType('Options').getFields().n;
      assert.equal(g.isRequiredInputField(input), !defaults);
      assert.equal(g.getNullableType(input.type), extended.getType('Int'));
      assert.equal(g.assertLeafType(extended.getType('State')), extended.getType('State'));
      assert.throws(() => g.assertLeafType(input.type), /leaf type/);
      assert.deepEqual(extended.getImplementations(extended.getType('Node')).objects, [
        extended.getType('Item'),
      ]);
      assert.equal(extended.isSubType(extended.getType('Either'), extended.getType('Item')), true);
      const errors = g.validateSDL(extension, extended);
      observe('invalid', errors.length);
      assert.ok(errors.length > 0);
      assert.throws(() => g.assertValidSDLExtension(extension, extended), g.GraphQLError);
      assert.throws(() => g.extendSchema(extended, extension), g.GraphQLError);
    },
  });

  // @ref LLP 0011#dispatch-for-specified-validation-rules
  property({
    name: 'shim validation hand-built AST and composite rules',
    states: ['withLoc', 'noLoc', 'roots', 'composite'],
    ...matrix({ withLoc: [true, false] }),
    draws: 0,
    predicate({ withLoc }, observe) {
      const cause = new Error('bad-lit');
      const FailTok = new g.GraphQLScalarType({
        name: 'FailTok',
        serialize: v => v,
        parseValue: v => v,
        parseLiteral() {
          throw cause;
        },
      });
      const Query = new g.GraphQLObjectType({
        name: 'Query',
        fields: {
          f: { type: g.GraphQLString, args: { x: { type: FailTok } } },
          ok: { type: g.GraphQLString },
        },
      });
      const Mutation = new g.GraphQLObjectType({
        name: 'Mutation',
        fields: { m: { type: g.GraphQLString } },
      });
      const Subscription = new g.GraphQLObjectType({
        name: 'Subscription',
        fields: { s: { type: g.GraphQLString } },
      });
      const schema = new g.GraphQLSchema({ query: Query, mutation: Mutation, subscription: Subscription });

      const source = new g.Source('{ f(x: "nope") }');
      const valueNode = {
        kind: g.Kind.STRING,
        value: 'nope',
        block: false,
        ...(withLoc ? { loc: { start: 7, end: 13, source } } : {}),
      };
      const handBuilt = {
        kind: g.Kind.DOCUMENT,
        definitions: [
          {
            kind: g.Kind.OPERATION_DEFINITION,
            operation: g.OperationTypeNode.QUERY,
            selectionSet: {
              kind: g.Kind.SELECTION_SET,
              selections: [
                {
                  kind: g.Kind.FIELD,
                  name: { kind: g.Kind.NAME, value: 'f' },
                  arguments: [
                    {
                      kind: g.Kind.ARGUMENT,
                      name: { kind: g.Kind.NAME, value: 'x' },
                      value: valueNode,
                    },
                  ],
                },
              ],
            },
          },
        ],
      };
      const litErrors = g.validate(schema, handBuilt);
      assert.equal(litErrors.length, 1);
      assert.equal(litErrors[0].cause, cause);
      assert.equal(litErrors[0].extensions?.coordinate, 'Query.f(x:)');
      if (withLoc) {
        assert.deepEqual(litErrors[0].locations, [{ line: 1, column: 8 }]);
        assert.equal(litErrors[0].nodes?.[0]?.loc?.start, 7);
        observe('withLoc', litErrors[0].locations.length);
      } else {
        assert.equal(litErrors[0].locations, undefined);
        observe('noLoc', true);
      }

      const rootDoc = g.parse(`
        mutation { m }
        subscription { s }
        fragment Bad on UnknownType { id }
      `);
      const seenParents = [];
      const rootRule = context => ({
        Field() {
          seenParents.push(context.getParentType()?.name ?? null);
        },
      });
      g.validate(schema, rootDoc, [rootRule]);
      assert.deepEqual(seenParents, ['Mutation', 'Subscription', null]);
      observe('roots', seenParents.join(','));

      const parsedOk = g.parse('{ ok }');
      let shouldFail = false;
      const compositeRule = context =>
        g.visitInParallel([
          {
            Field(node) {
              if (shouldFail) {
                context.reportError(new g.GraphQLError('composite-fail', { nodes: node }));
              }
            },
          },
        ]);
      const firstRun = g.validate(schema, parsedOk, [compositeRule]);
      assert.deepEqual(firstRun, []);
      shouldFail = true;
      const secondRun = g.validate(schema, parsedOk, [compositeRule]);
      assert.equal(secondRun.length, 1);
      assert.equal(secondRun[0].message, 'composite-fail');
      observe('composite', secondRun.length);
    },
  });
}
