// @ref LLP 0011#shapes-at-the-boundary-decided
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as g from '@gqqql/graphql-js';
import { isObjectLike } from '@gqqql/graphql-js/jsutils/isObjectLike';
import { shimSchemaProperties } from './shim-extra-schema.mjs';
import { shimValueProperties } from './shim-extra-values.mjs';
import { shimExecutionProperties } from './shim-extra-execution.mjs';
import { shimValidationProperties } from './shim-extra-validation.mjs';
import { matrix } from '../harness/property.mjs';

const separators = [' ', ',\t', '\n', '\r', '\r\n', ' # 🌍\r\n', '\ufeff'];
const texts = ['"plain"', '"a # , b"', '"c\\"d"', '"💡"', '"""\n  hi\n  bye\n"""'];

function tokens(source) {
  const lexer = new g.Lexer(source);
  const result = [];
  while (lexer.lookahead().kind !== g.TokenKind.EOF) {
    assert.ok(result.length < source.body.length, 'Lexer did not advance');
    const next = lexer.lookahead();
    assert.equal(lexer.advance(), next);
    assert.deepEqual(g.getLocation(source, next.start), { line: next.line, column: next.column });
    result.push([next.kind, next.value]);
  }
  assert.equal(lexer.advance().kind, g.TokenKind.EOF);
  return result;
}

export function shimExtraProperties(suite) {
  const { property } = suite;
  shimExecutionProperties(suite);
  shimValidationProperties(suite);
  shimSchemaProperties(suite);
  shimValueProperties(suite);
  property({
    name: 'shim extra compact tokens',
    states: ['lexed', 'compact', 'parsed', 'limit'],
    examples: separators.map((gap, i) => ({ gap, text: texts[i % texts.length], n: i })),
    arbitrary: fc.record({
      gap: fc.constantFrom(...separators),
      text: fc.constantFrom(...texts),
      n: fc.nat(999),
    }),
    predicate({ gap, text, n }, observe) {
      const parts = [
        'query',
        'Q_' + n,
        '{',
        'a(b:',
        '[',
        text,
        '-' + n,
        '1.23e+4',
        '])',
        'c',
        '...F',
        '}',
      ];
      const source = new g.Source(parts.join(gap));
      const sequence = tokens(source);
      observe('lexed', sequence.length);
      const compact = g.stripIgnoredCharacters(source);
      observe('compact', compact);
      assert.equal(g.stripIgnoredCharacters(compact), compact);
      assert.deepEqual(tokens(new g.Source(compact)), sequence);
      const parsed = g.parse(source);
      const expected = g.toNativeDocument(parsed);
      observe('parsed', parsed.definitions.length);
      assert.deepEqual(g.toNativeDocument(g.parse(compact)), expected);
      const limit = sequence.length - 1;
      for (const lexer of [undefined, new g.Lexer(source)]) {
        assert.throws(
          () => g.parse(source, { lexer, maxLexicalTokens: limit, maxTokens: limit + 1 }),
          error => {
            observe('limit', error.positions);
            assert.ok(error instanceof g.GraphQLError);
            assert.equal(error.source, source);
            assert.match(error.message, new RegExp('more than ' + limit + ' tokens'));
            return true;
          },
        );
      }
    },
  });

  property({
    name: 'shim extra fragment dependencies',
    states: ['original', 'combined', 'lookup', 'dependencies'],
    ...matrix({
      root: ['A', '__proto__', 'constructor'],
      depth: [1, 2, 4],
      cycle: [true, false],
      second: [true, false],
    }),
    predicate({ root, depth, cycle, second }, observe) {
      const fragments = Array.from({ length: depth }, (_, i) => {
        const next = i + 1 < depth ? '...F' + (i + 1) : cycle ? '...F0' : 'leaf';
        return 'fragment F' + i + ' on Query { child { ' + next + ' } }';
      });
      const sources = [
        fragments.pop(),
        'query ' + root + ' { child { ... on Query { ...F0 ...F0 } } }',
        ...fragments,
        'fragment Unused on Query { leaf }',
        ...(second ? ['query B { ...Unused }'] : []),
      ];
      const original = g.parse(sources.join('\n'));
      const combined = g.concatAST(sources.map(text => g.parse(text)));
      for (const [phase, document] of Object.entries({ original, combined })) {
        const defs = document.definitions;
        observe(
          phase,
          defs.map(d => d.name.value),
        );
        assert.equal(g.getOperationAST(document, root), defs[1]);
        assert.equal(g.getOperationAST(document), second ? null : defs[1]);
        assert.equal(g.getOperationAST(document, 'unknown'), null);
        observe('lookup', root);
        const separated = g.separateOperations(document);
        observe('dependencies', Object.keys(separated));
        assert.equal(Object.getPrototypeOf(separated), null);
        assert.deepEqual(Object.keys(separated), second ? [root, 'B'] : [root]);
        assert.deepEqual(separated[root].definitions, defs.slice(0, depth + 1));
        if (second) assert.deepEqual(separated.B.definitions, defs.slice(-2));
      }
    },
  });

  property({
    name: 'shim extra definition predicates',
    states: ['categories', 'object', 'edits'],
    examples: [0, 1, 3],
    arbitrary: fc.nat(8),
    predicate(count, observe) {
      const text =
        'query Q { ...F } fragment F on A { field } schema { query: A } ' +
        'directive @d on FIELD type A { field: Int } extend type A { other: Int }';
      const document = g.parse(text);
      const [operation] = document.definitions;
      const field = document.definitions[1].selectionSet.selections[0];
      const nodes = [...document.definitions, field];
      const predicates = [
        g.isDefinitionNode,
        g.isExecutableDefinitionNode,
        g.isTypeSystemDefinitionNode,
        g.isTypeDefinitionNode,
        g.isTypeSystemExtensionNode,
      ];
      const categories = predicates.map(test =>
        nodes.flatMap((node, i) => (test(node) ? [i] : [])),
      );
      observe('categories', categories);
      assert.deepEqual(categories, [[0, 1, 2, 3, 4, 5], [0, 1], [2, 3, 4], [4], [5]]);
      const flags = [
        operation,
        [],
        Object.create(null),
        null,
        undefined,
        false,
        count,
        's',
        () => {},
      ].map(isObjectLike);
      observe('object', flags);
      assert.deepEqual(flags, [true, true, true, false, false, false, false, false, false]);
      const source = g.parse(
        '{ left ' + 'child { '.repeat(count) + 'before skip ' + ' }'.repeat(count) + 'right }',
      );
      const original = g.print(source);
      const names = [];
      const edited = g.visit(source, {
        Field(node, key, parent, path) {
          assert.equal(parent[key], node);
          assert.equal(path.at(-1), key);
          if (node.name.value === 'skip') return null;
          if (node.name.value === 'before')
            return { ...node, name: { kind: g.Kind.NAME, value: 'after' } };
        },
      });
      g.visit(
        edited,
        g.visitInParallel([
          {
            Field(node) {
              names.push(node.name.value);
            },
          },
          {
            Field() {
              return g.BREAK;
            },
          },
        ]),
      );
      observe('edits', names);
      assert.deepEqual(names, ['left', ...Array(count).fill('child'), 'after', 'right']);
      assert.equal(g.print(source), original);
    },
  });
}
