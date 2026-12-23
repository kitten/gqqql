// @ref LLP 0006#design-notes
// @ref LLP 0007#sdl-parsing
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { Kind } from '@gqqql/ast';
import { formatError, isSyntaxError } from '@gqqql/errors';
import { print } from '@gqqql/printer';
import { ParserLimitError } from '@gqqql/query-parser';
import { matrix } from '../harness/property.mjs';

const modes = ['query', 'schema'];
const endings = ['\r', '\n', '\r\n'];
const faults = [
  ['"', '\\q"', /string escape/],
  ['"', '\\u{110000}"', /Unicode scalar/],
  ['"', '\\uD800\\u0041"', /low surrogate/],
  ['"', '\n"', /closing quote/],
  ['', '\udc00', /Unicode source/],
  ['', '$var', /constant value/],
  ['{ key ', '1 }', /":"/],
  ['', '1e+', /numeric literal/, 3],
  ['', '01', /numeric literal/, 1],
  ['', '-1.2x', /numeric literal/, 4],
];

function rejection(parse, source) {
  try {
    parse(source);
  } catch (error) {
    if (isSyntaxError(error) || error instanceof ParserLimitError) return error;
    throw error;
  }
  assert.fail('Accepted invalid source');
}

export function languageProperties({ api, property }) {
  const parsers = { query: api.parse, schema: api.parseSchema };
  const strings = [
    ['"\\u{1F4A1}\\n\\u0080"', '💡\n\u0080', false],
    ['"\\uD83D\\uDCA1"', '💡', false],
    ['"""\r\n  a\r\n    b\r\n  c\r\n"""', 'a\n  b\nc', true],
    ['"""a\\"""b"""', 'a"""b', true],
  ];
  const records = matrix({ mode: modes, literal: [null, ...strings] });
  property({
    name: 'language directive records',
    states: ['bare', 'arguments', 'print', 'reparse'],
    examples: records.examples.map(row => [row, 0]),
    arbitrary: fc.tuple(records.arbitrary, fc.nat(10000)),
    predicate([{ mode, literal }, n], observe) {
      const parse = parsers[mode];
      const name = 'tag' + n;
      const args = [];
      let source = '@' + name;
      if (literal) {
        const [text, value, block] = literal;
        const number = '-' + n + '.50e+2';
        source += '(x: ' + text + ' y: ' + number + ')';
        args.push(
          { kind: Kind.Argument, name: 'x', value: { kind: Kind.String, value, block } },
          { kind: Kind.Argument, name: 'y', value: { kind: Kind.Float, value: number } },
        );
      }
      const root = parse(
        mode === 'query' ? 'query Q ' + source + ' @end { f }' : 'scalar S ' + source + ' @end',
      );
      const actual = root.definitions[0].directives;
      observe(literal ? 'arguments' : 'bare', actual);
      assert.deepEqual(actual, [
        { kind: Kind.Directive, name, arguments: args },
        { kind: Kind.Directive, name: 'end', arguments: [] },
      ]);
      const printed = print(root);
      observe('print', printed);
      assert.deepEqual(printed.match(/@\w+/g), ['@' + name, '@end']);
      const copy = parse(printed);
      observe('reparse', copy.definitions[0].directives);
      assert.deepEqual(copy, root);
    },
  });

  const diagnostics = matrix({ mode: modes, eol: endings, fault: faults });
  property({
    name: 'language diagnostics',
    states: [...modes, 'offset', 'location', 'recovery'],
    arbitrary: fc.tuple(diagnostics.arbitrary, fc.nat(12)),
    examples: diagnostics.examples.map(row => [row, 1]),
    predicate([{ mode, eol, fault }, pad], observe) {
      const [start, bad, message, invalidDigit = 0] = fault;
      const parse = parsers[mode];
      const query = mode === 'query';
      const line =
        (query ? 'query Q($n: Int = ' : 'scalar S @d(n: ') + '["💡" ' + ' '.repeat(pad) + start;
      const prefix = '# ignored' + eol + line;
      const suffix = query ? ']) { f }' : '])';
      const source = prefix + bad + suffix;
      const error = rejection(parse, source);
      observe(mode, error.message);
      assert.ok(isSyntaxError(error));
      assert.match(error.message, message);
      observe('offset', error.offset);
      assert.equal(error.source, source);
      // NOTE(@kitten): The executable scanner points to the suffix or missing digit. SDL reports the token.
      const extra = query ? invalidDigit : 0;
      assert.equal(error.offset, prefix.length + extra);
      const formatted = formatError(error);
      observe('location', formatted.locations);
      assert.deepEqual(formatted, {
        message: error.message,
        locations: [{ line: 2, column: [...line].length + extra + 1 }],
      });
      const valid = parse(query ? 'query Q($n: Int = 1) { f }' : 'scalar S @d(n: 1)');
      observe('recovery', valid.kind);
      assert.equal(valid.kind, query ? Kind.Document : Kind.SchemaDocument);
    },
  });

  const nesting = matrix({ mode: modes, depth: [255, 256, 257] });
  property({
    name: 'language nesting',
    states: ['parse depth', 'accepted', 'query limit', 'schema limit', 'next parse'],
    examples: nesting.examples,
    arbitrary: fc.record({
      mode: fc.constantFrom(...modes),
      depth: fc.integer({ min: 250, max: 265 }),
    }),
    predicate({ mode, depth }, observe) {
      const parse = parsers[mode];
      const query = mode === 'query';
      const prefix = query ? '' : 'scalar S @d(n: ';
      const open = query ? '{ f ' : '[';
      const source =
        prefix + open.repeat(depth) + (query ? '}'.repeat(depth) : '1' + ']'.repeat(depth) + ')');
      observe('parse depth', { mode, depth });
      if (depth <= 256) {
        const root = parse(source);
        observe('accepted', depth);
        assert.equal(root.definitions.length, 1);
        return;
      }
      const error = rejection(parse, source);
      observe(mode + ' limit', error.offset);
      assert.equal(error.offset, prefix.length + open.length * 256);
      if (query) {
        assert.ok(error instanceof ParserLimitError);
        assert.equal(error.limit, 'maxSyntaxNesting');
        assert.deepEqual(error.locations, [{ line: 1, column: error.offset + 1 }]);
      } else {
        assert.ok(isSyntaxError(error));
        assert.match(error.message, /nesting limit/);
      }
      const next = parse(query ? '{ f }' : 'scalar S');
      observe('next parse', next.definitions[0].kind);
      assert.equal(next.definitions[0].kind, query ? Kind.Operation : Kind.ScalarType);
    },
  });
}
