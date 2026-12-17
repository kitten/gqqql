// @ref LLP 0003#error-records
import {
  hasResponseErrorCause,
  safeError,
  wrappedErrorCause,
  wrapErrorPreservingDisclosure,
} from '../internal';
import { expect, it } from 'vitest';
import {
  formatError,
  isSyntaxError,
  markSafeError,
  responseErrorCause,
  syntaxError,
  syntaxLocation,
} from '../index';

it('counts a split CRLF once and preserves columns at UTF-16 boundaries and clamps past EOF', () => {
  const at = (offset: number) => syntaxLocation(syntaxError('x\r\n😀', offset, 'bad'));
  expect(at(-1)).toEqual({ line: 1, column: 1 });
  expect(at(2)).toEqual({ line: 2, column: 1 });
  expect(at(3)).toEqual({ line: 2, column: 1 });
  expect(at(4)).toEqual({ line: 2, column: 2 });
  expect(at(5)).toEqual({ line: 2, column: 2 });
  expect(at(7)).toEqual({ line: 2, column: 2 });
  expect(syntaxLocation({ source: 'a\nb', offset: Infinity })).toEqual({ line: 2, column: 2 });
});

it('rules out non-syntax values before reading their message', () => {
  for (const value of [
    null,
    undefined,
    true,
    1,
    'x',
    Symbol(),
    {},
    new Error('x'),
    DOMException.prototype,
    new Proxy(new DOMException('x'), {}),
    { kind: 'syntax', source: 'x', offset: 0, message: 1 },
  ])
    expect(isSyntaxError(value)).toBe(false);
});

it('requires syntax fields to exist on an object before deriving locations', () => {
  const syntax = syntaxError('x', 0, 'bad');
  expect(isSyntaxError(syntax)).toBe(true);
  expect(formatError(syntax)).toEqual({ message: 'bad', locations: [{ line: 1, column: 1 }] });
  for (const error of [
    Object.assign(() => {}, syntax),
    new Proxy({ message: 'bad' }, { get: (_, key) => Reflect.get(syntax, key) }),
  ]) {
    expect(isSyntaxError(error)).toBe(false);
    expect(formatError(error)).toStrictEqual({ message: 'bad' });
  }
});

it('emits only supplied response fields in order and gives the diagnostic coordinate precedence', () => {
  const extensions = { coordinate: 'old', code: 'TEST' };
  const error = formatError({
    ...syntaxError('x', 0, 'bad'),
    locations: [],
    path: ['items', 0],
    extensions,
    coordinate: 'Query.items',
  });
  expect(Object.keys(error)).toEqual(['message', 'locations', 'path', 'extensions']);
  expect(error).toEqual({
    message: 'bad',
    locations: [],
    path: ['items', 0],
    extensions: { coordinate: 'Query.items', code: 'TEST' },
  });
  expect(extensions.coordinate).toBe('old');
  expect(formatError({ message: 'bad', extensions }).extensions).toBe(extensions);
  expect(formatError({ message: 'bad', coordinate: 'Query.items' })).toStrictEqual({
    message: 'bad',
    extensions: { coordinate: 'Query.items' },
  });
});

it('tracks an own undefined cause separately from an absent cause without serializing either', () => {
  const absent = formatError({ message: 'bad' });
  const present = formatError({ message: 'bad', cause: undefined });
  expect(hasResponseErrorCause(absent)).toBe(false);
  expect(hasResponseErrorCause(present)).toBe(true);
  expect(responseErrorCause(present)).toBeUndefined();
  expect(Object.keys(present)).toEqual(['message']);
  expect(present).toStrictEqual(absent);
});

it('selects safe extensions without modifying the marked error or authorizing a copy', () => {
  const error = Object.freeze({ message: 'Sign in.', extensions: { secret: 'private' } });
  const extensions = { code: 'SIGN_IN' };
  expect(markSafeError(error, extensions)).toBe(error);
  expect(safeError(error)?.extensions).toBe(extensions);
  expect(safeError({ ...error })).toBeUndefined();
  expect(markSafeError(error)).toBe(error);
  expect(safeError(error)?.extensions).toBe(error.extensions);
});

it('recognizes only the original disclosure wrapper without trusting nested cause properties', () => {
  const cause = Object.freeze(new Error('original'));
  const wrapper = wrapErrorPreservingDisclosure('generic', cause);
  expect(wrappedErrorCause(wrapper)).toBe(cause);
  expect(wrappedErrorCause({ ...wrapper })).toBeUndefined();
  expect(safeError(wrapper)).toBeUndefined();
});
