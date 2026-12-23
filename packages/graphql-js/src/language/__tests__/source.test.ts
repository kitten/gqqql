import { expect, test, vi } from 'vitest';
import { getLocation, Source, sourceLine } from '../source';

test('shares a growing source index across excerpts and reverse UTF-16 lookups', () => {
  const body = 'a\r\n😀b\rc\n\r\rd\n';
  const source = new Source(body);
  const read = vi.fn(() => body);
  Object.defineProperty(source, 'body', { get: read });
  expect(getLocation(source, 5)).toEqual({ line: 2, column: 3 });
  expect(getLocation(source, 0)).toEqual({ line: 1, column: 1 });
  expect(read).toHaveBeenCalledTimes(1);
  expect(sourceLine(source, 6)).toBe('d');
  read.mockClear();
  expect(getLocation(source, 7)).toEqual({ line: 3, column: 1 });
  expect(getLocation(source, 3)).toEqual({ line: 2, column: 1 });
  expect(getLocation(source, body.length)).toEqual({ line: 7, column: 1 });
  expect(read).not.toHaveBeenCalled();
  expect(sourceLine(source, 4)).toBe('');
  expect(sourceLine(source, 5)).toBe('');
  expect(sourceLine(source, 7)).toBe('');
  expect(sourceLine(source, 8)).toBeUndefined();
  expect(getLocation(Object.freeze(new Source('abcdef')), 5)).toEqual({ line: 1, column: 6 });
});
