// @ref LLP 0006#design-notes
// @ref LLP 0007#sdl-parsing
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Kind } from '@gqqql/ast';
import { isSyntaxError } from '@gqqql/errors';
import * as shim from '@gqqql/graphql-js';
import { parse, parseValue, parseConstValue, parseSchemaCoordinate } from '@gqqql/query-parser';
import {
  parseSchema,
  parseSchemaExtension,
  parseConstValue as parseDefault,
} from '@gqqql/schema-parser';
import { print } from '@gqqql/printer';
import { fold } from '@gqqql/visitor';
import { createGraphQL } from '@gqqql/runtime';
import { matrix } from '../harness/property.mjs';

const invalidConstants = [
  '-',
  '1.',
  '1.e3',
  '1e-',
  '1.3X',
  '2e+',
  '2e',
  '--2',
  '1 2',
  '$value',
  '[] []',
  '(',
  '{x 0}',
  '[1',
  '\ud800',
  '"""never',
  '"\\u{g}"',
  '"\\u{1F"',
  '"\\uZZZZ"',
  '"\\uD800"',
  '"\\uDC00"',
  '"\\uD800\\uFFFF"',
  '"\\q"',
  '"\\u{}"',
  '"\\u{DFFF}"',
  '"\\u{1111111}"',
  '"abc',
  '"a\rb"',
];
const invalidSDL = [
  'enum E { true }',
  'enum E { false }',
  'enum E { null }',
  'schema { other: T }',
  'directive @d on UNKNOWN',
  'directive @d for FIELD',
  'directive @d repeatablex on FIELD',
  'schema',
  'wrong',
  '"doc" extend scalar T @tag',
  'type T implementsX A',
  ...[
    'schema',
    'scalar T',
    'type T',
    'interface T',
    'union T',
    'enum E',
    'input In',
    'directive @d',
    'thing X',
  ].map(x => 'extend ' + x),
];
const invalidQuery = [
  '{ . }',
  'fragment on on T { x }',
  'fragment X missing T { x }',
  'fragment X onT { x }',
  'oops Q { x }',
  'query Q',
  'query ($x: Int { x }',
  '{ x(a 4) }',
  '{ ...onT { x } }',
  '{ ... on X { . } }',
];
const errors = [
  ...invalidConstants.map(text => ['constant', text]),
  ...invalidQuery.map(text => ['query', text]),
  ...invalidSDL.map(text => ['schema', text]),
];

export function grammarProperties({ api, property }) {
  // @ref LLP 0018#validation
  const tiny = api.schemaFromSDL('type Q { x: Int } schema { query: Q }');
  property({
    name: 'grammar keyword and opener ceilings',
    states: ['keyword', 'nesting', 'ordinary'],
    examples: [0, 1, 4],
    arbitrary: fc.nat(8),
    draws: 8,
    async predicate(count, observe) {
      const prefix = '# padding\n'.repeat(count);
      for (const [keyword, query] of [
        ['fragment', '{...F} fragment F on Q {x}'],
        ['on', '{... on Q {x}}'],
      ]) {
        for (const delta of [-1, 0]) {
          const runner = api.createRunner({
            schema: tiny,
            security: { limits: { maxNameCodeUnits: keyword.length + delta } },
          });
          const { phase, result } = await runner.run({ query: prefix + query });
          observe('keyword', phase);
          if (delta < 0) {
            assert.equal(phase, 'parse');
            assert.match(result.errors[0].message, /maxNameCodeUnits/);
          } else assert.equal(phase, 'execution');
        }
      }
      const runner = api.createRunner({
        schema: tiny,
        security: { limits: { maxSyntaxNesting: 1 } },
      });
      for (const opener of ['[', '(', '{']) {
        const { phase, result } = await runner.run({ query: prefix + '{ ' + opener });
        observe('nesting', phase);
        assert.equal(phase, 'parse');
        assert.match(result.errors[0].message, /maxSyntaxNesting/);
      }
      const { phase } = await runner.run({ query: prefix + '{ x }' });
      observe('ordinary', phase);
      assert.equal(phase, 'execution');
    },
  });

  property({
    name: 'grammar rejection and recovery',
    states: ['query', 'schema', 'constant', 'recovered'],
    examples: errors.map(test => ({ test, prefix: '' })),
    arbitrary: fc.record({
      test: fc.constantFrom(...errors),
      prefix: fc.string({
        unit: fc.constantFrom(' ', '\t', '\n', ',', '\ufeff', '# title 💡\r\n'),
        maxLength: 6,
      }),
    }),
    predicate({ test: [mode, src], prefix }, observe) {
      const parsers = {
        query: [parse],
        schema: [parseSchemaExtension],
        constant: [parseDefault, parseConstValue],
      }[mode];
      const input = prefix + src;
      for (const parser of parsers) {
        assert.throws(
          () => parser(input),
          error => {
            if (!isSyntaxError(error)) return false;
            observe(mode, error.offset);
            assert.equal(error.source, input);
            assert.ok(error.offset >= prefix.length && error.offset <= input.length);
            return true;
          },
        );
        const recovery = {
          query: '{ x }',
          schema: 'type Query { x: Int }',
          constant: '{x: [1, 2]}',
        }[mode];
        assert.deepEqual(parser(prefix + recovery), parser(recovery));
      }
      observe('recovered', parsers.length);
    },
  });

  const text = fc.string({
    unit: fc.constantFrom(
      'x',
      ' ',
      'é',
      '💡',
      '\t',
      '\r',
      '\n',
      '\u0000',
      '\u007f',
      '\u009f',
      '"',
      '"""',
      '\\',
    ),
    maxLength: 20,
  });
  property({
    name: 'grammar string content',
    states: ['block', 'quoted', 'nested'],
    examples: [
      '',
      '\n',
      '\t',
      '  ',
      'a\n b',
      'a\nb',
      ' a\n b',
      '\nabc',
      'x\n  ',
      'last"',
      'last\\',
      '"""',
      '\u0001\u007f',
      '\n\t',
      'a\rb',
    ],
    arbitrary: text,
    predicate(value, observe) {
      for (const block of [true, false]) {
        const node = { kind: Kind.String, value, block };
        const rendered = print(node);
        const view = shim.parseConstValue('[' + rendered + ']').values[0];
        assert.equal(view.kind, shim.Kind.STRING);
        assert.equal(view.value, value);
        assert.equal(view.block, rendered.startsWith('"""'));
        observe(block ? 'block' : 'quoted', rendered);
        for (const read of [parseValue, parseDefault, parseConstValue])
          assert.equal(read(rendered).value, value);
        const record = parseValue('{x:[null, false, true, -1.2e+3, {}, [], ""]}');
        const source = print(fold(record, { [Kind.String]: () => node }));
        const a = parseDefault(source);
        const b = parseValue(source);
        observe('nested', a.fields[0].value.items.length);
        assert.deepEqual(a, b);
        assert.equal(a.fields[0].value.items[6].value, value);
      }
    },
  });
  const constants = [
    ['""" \t"""', ''],
    ['"""\n  \n"""', ''],
    ['"""\r\n  x\r\n"""', 'x'],
    ['"""one\r\n  two\n    three"""', 'one\ntwo\n  three'],
    ['"""first\nlast"""', 'first\nlast'],
    ['"\\t\\r\\n\\f\\b\\/\\\\\\""', '\t\r\n\f\b/\\"'],
    ['"\\u0061\\u{62}"', 'ab'],
  ];
  property({
    name: 'grammar literal normalization',
    states: ['executable', 'sdl'],
    ...matrix({ constant: constants, term: ['\n', '\r', '\r\n'] }),
    draws: 0,
    predicate({ constant: [source, value], term }, observe) {
      const literal = source.replace(/\r\n?|\n/g, term);
      const executable = parseConstValue(literal);
      const sdl = parseDefault(literal);
      observe('executable', executable.value);
      assert.equal(executable.value, value);
      observe('sdl', sdl.value);
      assert.equal(sdl.value, value);
    },
  });

  property({
    name: 'executable definition streams',
    states: ['printed', 'parsed'],
    ...matrix({
      first: [
        '"op" query A("input" $v: Boolean) { field @skip(if: $v) }',
        'fragment F on T {}',
        'query A { ... @skip(if:false) { value } }',
      ],
      second: ['{}', '{ list {} }', 'query($n: Int) { f(x:$n) }', '{ ... on X {} }'],
    }),
    draws: 0,
    predicate({ first, second }, observe) {
      const doc = parse(first + ' ' + second);
      const canonical = print(doc);
      observe('printed', canonical);
      assert.deepEqual(doc.definitions, [
        ...parse(first).definitions,
        ...parse(second).definitions,
      ]);
      const restored = parse(canonical);
      observe('parsed', restored.definitions.length);
      assert.deepEqual(restored, doc);
    },
  });

  // @ref LLP 0011#shapes-at-the-boundary-decided
  property({
    name: 'scanner comment ceilings',
    states: ['accepted', 'rejected', 'unbounded'],
    examples: [1, 2, 6],
    arbitrary: fc.integer({ min: 1, max: 15 }),
    draws: 8,
    predicate(count, observe) {
      const options = { maxComments: count };
      for (const [read, text] of [
        [shim.parse, '{ x }'],
        [shim.parseConstValue, '[false]'],
        [shim.parseValue, '[$var]'],
        [shim.parseType, '[ID!]'],
      ]) {
        const src = '# comment\n'.repeat(count) + text;
        const unbounded = read(text);
        observe('unbounded', unbounded.kind);
        for (const custom of [false, true]) {
          const limited = input =>
            read(
              input,
              custom ? { ...options, lexer: new shim.Lexer(new shim.Source(input)) } : options,
            );
          const parsed = limited(src);
          assert.equal(shim.print(parsed), shim.print(unbounded));
          if (read === shim.parse) assert.equal(parsed.tokenCount, 3);
          observe('accepted', [custom, count]);
          for (const excess of ['# extra\n' + src, src + ' # extra']) {
            assert.throws(() => limited(excess), /too many comments/);
          }
          observe('rejected', [custom, count + 1]);
        }
      }
    },
  });

  // @ref LLP 0007#introspection-and-coordinates
  property({
    name: 'coordinate delimiters',
    states: ['valid', 'invalid'],
    examples: ['id', '_', 'n123'],
    arbitrary: fc.nat(1000).map(n => 'a' + n),
    draws: 10,
    predicate(name, observe) {
      for (const prefix of ['Query.f', '@tag']) {
        const start = prefix + '(' + name;
        const valid = start + ':)';
        assert.equal(print(parseSchemaCoordinate(valid)), valid);
        observe('valid', valid);
        for (const suffix of [')', ':', ':x)', ': )']) {
          assert.throws(() => parseSchemaCoordinate(start + suffix), isSyntaxError);
          observe('invalid', suffix);
        }
      }
    },
  });

  // @ref LLP 0003#ast-shape
  property({
    name: 'mixed document printing',
    states: ['explicit', 'short'],
    ...matrix({
      entry: [
        'type T',
        'type Root { """one\ntwo""" item: Int }',
        'interface T',
        'enum E',
        'input In',
        'extend schema @tag',
        'type T { x: Int }',
        'scalar S',
        'schema { query: Query }',
      ],
    }),
    draws: 0,
    predicate({ entry }, observe) {
      const left = parseSchemaExtension(entry).definitions[0];
      const right = parse('{}').definitions[0];
      const explicit = !entry.includes('{') && !entry.startsWith('scalar');
      const text = print({ kind: Kind.Document, definitions: [left, right] });
      observe(explicit ? 'explicit' : 'short', text);
      assert.equal(text, print(left) + '\n\n' + (explicit ? 'query {}' : '{}'));
      assert.equal(print({ kind: Kind.SchemaDocument, definitions: [] }), '');
    },
  });

  const definitions = [
    'schema {query: Root mutation: Write subscription: Listen}',
    'extend schema @x',
    'directive @d("arg" x: Int = 1) repeatable on | FIELD | OBJECT',
    'extend directive @d @tag',
    'union U',
    'union V = | A | B',
    'extend union U = A | B',
    'type T',
    'type Root { """one\ntwo""" item: Int }',
    'type T implements & A & B { "doc" field(x: [Int!] = [1]): Int }',
    'extend type T implements C',
    'extend interface I @tag',
    'extend scalar Id @tag',
    'enum E',
    'extend enum E { A B }',
    'input In',
    'extend input In { flag: Boolean = true }',
    'interface I',
    '"note" scalar S',
  ];
  property({
    name: 'schema definition streams',
    states: ['order', 'extension', 'identity'],
    examples: [definitions, ...definitions.map(x => [x])],
    arbitrary: fc.array(fc.constantFrom(...definitions), { minLength: 1, maxLength: 8 }),
    predicate(parts, observe) {
      const expected = parts.map(s => parseSchemaExtension(s).definitions[0]);
      const extensions = parts.some(s => s.startsWith('extend '));
      const source = parts.join('\n');
      const doc = parseSchemaExtension(source);
      observe(
        'order',
        doc.definitions.map(d => d.kind),
      );
      assert.deepEqual(doc.definitions, expected);
      const canonical = print(doc);
      assert.deepEqual(parseSchemaExtension(canonical), doc);
      if (extensions) {
        observe('extension', true);
        assert.throws(() => parseSchema(source), isSyntaxError);
      } else assert.deepEqual(parseSchema(source), doc);
      // @ref LLP 0003#ast-shape
      const visited = [];
      const unchanged = fold(doc, {
        [Kind.ScalarType](node) {
          visited.push(node.name);
          return node;
        },
      });
      observe('identity', visited);
      assert.equal(unchanged, doc);
      assert.deepEqual(
        visited,
        expected.filter(n => n.kind === Kind.ScalarType).map(n => n.name),
      );
    },
  });

  // @ref LLP 0017#profile-boundaries
  const runtime = createGraphQL({
    features: { incrementalDelivery: true, fragmentArguments: true },
  });
  const sdl = 'type Query { value: Int } type Mutation { branch: Query rows: [Int] }';
  const enabled = runtime.schemaFromSDL(sdl);
  const plain = createGraphQL();
  const disabled = plain.schemaFromSDL(sdl);
  property({
    name: 'structural document feature search',
    states: ['delivery', 'plain', 'fragment', 'definition'],
    ...matrix({
      feature: ['plain', 'fragment', 'definition', 'delivery'],
      siblings: [0, 1, 3],
      first: [false, true],
    }),
    draws: 0,
    predicate({ feature, siblings, first }, observe) {
      const rest = Array.from({ length: siblings }, (_, i) => 's' + i + ':branch { value }').join(
        ' ',
      );
      const main = {
        delivery: '... @defer { rows }',
        fragment: 'branch { ...F(n: true) }',
        definition: 'branch { ...F }',
        plain: 'branch { value @skip(if:false) }',
      }[feature];
      const hasArgs = feature === 'fragment' || feature === 'definition';
      const fragment = hasArgs
        ? 'fragment F($n:Boolean! = true) on Query { value @include(if:$n) }'
        : '';
      const source =
        'mutation M { ' + (first ? main + ' ' + rest : rest + ' ' + main) + ' } ' + fragment;
      const parsed = runtime.parse(source);
      for (const root of [parsed, structuredClone(parsed)]) {
        const issues = runtime.validate(enabled, root);
        observe(
          feature,
          issues.map(e => e.message),
        );
        if (feature === 'delivery') assert.match(issues[0].message, /mutation/i);
        else assert.deepEqual(issues, []);
        if (hasArgs)
          assert.match(
            plain.validate(disabled, root)[0].message,
            /Fragment arguments are disabled/,
          );
      }
    },
  });
}
