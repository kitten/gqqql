import { expect, it } from 'vitest';
import { Source, stripIgnoredCharacters } from '../index';

it('separates names and spreads while compacting single-character punctuation', () => {
  expect(stripIgnoredCharacters('A ! $ & ( ) . : = @ [ ] { | } B _1 ... C')).toBe(
    'A!$&().:=@[]{|}B _1 ...C',
  );
});

it('reports the original source after lexer fallback and direct scanning', () => {
  for (const suffix of ['# \ud800', '01', '?']) {
    const body = '"a\\nb" \n' + suffix;
    const source = new Source(body, 'operation', { line: 4, column: 2 });
    for (const input of [source, body]) {
      expect(() => stripIgnoredCharacters(input)).toThrow(
        expect.objectContaining({
          source: input === body ? new Source(body) : source,
          positions: [body.length - 1],
        }),
      );
    }
  }
});
