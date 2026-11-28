import assert from 'node:assert/strict';
import { parse, parseValue } from '@gqqql/query-parser';

const numbers = ['0', '-2147483648', '43.25', '-0.25e-42', '42E+60'];
export const numericLiteralFixture = {
  name: 'numeric literals',
  source: '[' + (numbers.join(' ') + ' ').repeat(48) + ']',
};

export const parserFixtures = [
  { name: 'comments short', source: '{\n' + '# id\n  id\n'.repeat(48) + '}', fields: 48 },
  { name: 'comments long', source: '{\n' + ('#' + ' comment'.repeat(128) + '\r\n  id\n').repeat(48) + '}', fields: 48 },
  { name: 'whitespace', source: '{\n' + (' '.repeat(128) + 'id\n\t,').repeat(48) + '}', fields: 48 },
  { name: 'unicode escapes', source: '{' + String.raw`id(text: "\u0041\u{1F680}\uD83D\uDE80")`.repeat(48) + '}', fields: 48 },
  {
    name: 'single-line block strings',
    source: '{ ' + 'id(text: """one line""") id(text: """ \t """) '.repeat(24) + '}',
    fields: 48,
  },
  {
    name: 'multiline block strings',
    source: '{ ' + 'id(text: """first\r\n  second\n  third""") '.repeat(48) + '}',
    fields: 48,
  },
  { name: 'deep selections', source: '{ id '.repeat(128) + '}'.repeat(128), fields: 128 },
  { name: 'malformed', source: '{\n  id\n' + ' '.repeat(4096) + '!', fields: 0 },
];

export function parserCases() {
  const documents = parserFixtures.map(({ name, source, fields }) => {
    function run() {
      if (fields) return parse(source);
      try {
        return parse(source);
      } catch (error) {
        return error;
      }
    }
    const result = run();
    assert.deepEqual(run(), result, name);
    if (fields) {
      const document = parse(source);
      assert.equal(document.definitions.length, 1, name);
      if (name === 'deep selections') {
        let selections = document.definitions[0].selectionSet.selections;
        for (let depth = 1; depth < fields; depth++) {
          const field = selections[0];
          assert('selectionSet' in field && field.selectionSet);
          selections = field.selectionSet.selections;
        }
        assert.equal(selections.length, 1);
      } else {
        assert.equal(document.definitions[0].selectionSet.selections.length, fields, name);
      }
    } else {
      assert.deepEqual(result, { kind: 'syntax', source, offset: source.length - 1, message: 'Expected a name.' });
    }

    return { workload: name, cases: [{ name: 'gqqql', run }] };
  });
  const run = () => parseValue(numericLiteralFixture.source);
  const value = run();
  assert('items' in value);
  assert.deepEqual(value.items.map(item => 'value' in item && item.value),
    Array.from({ length: 48 }, () => numbers).flat());
  return [...documents, { workload: numericLiteralFixture.name, cases: [{ name: 'gqqql', run }] }];
}
