import { runInNewContext } from 'node:vm';
import { expect, test, vi } from 'vitest';
import {
  buildSchema,
  executeSync,
  fromErrorRecord,
  fromResponseError,
  GraphQLError,
  Kind,
  locatedError,
  parse,
  Source,
  syntaxError,
  TokenKind,
} from '../index';
import { Location, Token } from '../language/source';

function name(source: Source, start: number) {
  const token = new Token(TokenKind.NAME, start, start + 1, 1, 1);
  return { kind: Kind.NAME, value: 'x', loc: new Location(token, token, source) } as const;
}

test('keeps each located node’s source through wrapping and host reconstruction', () => {
  const a = new Source('x\r\ny', 'a', { line: 9, column: 3 });
  const b = new Source('y\rx', 'b', { line: 10, column: 2 });
  const nodes = Object.freeze([name(a, 0), { kind: Kind.NAME, value: 'y' } as const, name(b, 2)]);
  const error = new GraphQLError('bad', { nodes });
  const wrapped = locatedError(error, undefined, ['alias', 2]);
  expect(wrapped.nodes).toBe(nodes);
  expect(wrapped.source).toBe(a);
  expect(wrapped.positions).toEqual([0, 2]);
  expect(wrapped.locations).toEqual([
    { line: 1, column: 1 },
    { line: 2, column: 1 },
  ]);
  expect(wrapped.toString()).toBe(
    'bad\n\na:9:3\n 9 |   x\n   |   ^\n10 | y\n\nb:11:1\n10 |  y\n11 | x\n   | ^',
  );
  const rebuilt = new GraphQLError(wrapped.message, { nodes: wrapped.nodes, path: wrapped.path });
  expect(JSON.stringify(rebuilt)).toBe(JSON.stringify(wrapped));
  const explicit = new GraphQLError('bad', { nodes, source: b, positions: [0] });
  expect(locatedError(explicit).toString()).toBe('bad\n\nb:10:2\n10 |  y\n   |  ^\n11 | x');
});

test('allows a host to replace lazy locations, message, stack and extensions before formatting', () => {
  const source = new Source('abc');
  const read = vi.fn(() => 'abc');
  Object.defineProperty(source, 'body', { get: read });
  const error = syntaxError(source, 1, 'bad');
  expect(Reflect.set(error, 'locations', undefined)).toBe(true);
  error.message = 'changed';
  error.stack = 'stack';
  Reflect.set(error, 'extensions', { public: true });
  expect(error.stack).toBe('stack');
  expect(locatedError(error).toJSON()).toEqual({
    message: 'changed',
    extensions: { public: true },
  });
  expect(read).not.toHaveBeenCalled();
  const locations = [{ line: 1, column: 3 }];
  Reflect.set(error, 'locations', locations);
  expect(fromResponseError({ message: 'bad' }, error).locations).toBe(locations);
  expect(fromErrorRecord({ message: 'bad', locations }).locations).toBe(locations);
  expect(fromResponseError({ message: 'bad', locations: [] }, error).locations).toEqual([]);
});

test('keeps the thrown node and cause with the execution response path', () => {
  const schema = buildSchema('type Query { items: [Item] } type Item { value: Int }');
  const source = new Source('😀\nx');
  const node = name(source, 3);
  const cause = new GraphQLError('bad', { nodes: node, extensions: { code: 'CUSTOM' } });
  const result = executeSync({
    schema,
    document: parse('{ items { alias: value } }'),
    rootValue: {
      items: [
        {
          value() {
            throw cause;
          },
        },
      ],
    },
  });
  const error = result.errors![0];
  expect(error.originalError).toBe(cause);
  expect(error.cause).toBe(cause);
  expect(error.nodes?.[0]).toBe(node);
  expect(error.toJSON()).toEqual({
    message: 'bad',
    path: ['items', 0, 'alias'],
    locations: [{ line: 2, column: 1 }],
    extensions: { coordinate: 'Item.value', code: 'CUSTOM' },
  });
});

test('preserves explicit syntax record locations alongside offsets and cause', () => {
  const source = new Source('😀x');
  const cause = new Error('syntax');
  const locations = [{ line: 1, column: 3 }];
  const record = {
    kind: 'syntax',
    source: source.body,
    offset: 2,
    message: 'bad',
    cause,
    locations,
  };
  const error = fromErrorRecord(record, source);
  expect(error.source).toBe(source);
  expect(error.cause).toBe(cause);
  expect(error.positions).toEqual([2]);
  expect(error.locations).toBe(locations);
});

test('keeps a JSON cause out of resolver error extensions', () => {
  const cause: unknown = JSON.parse('{"extensions":{"internal":"private"}}');
  const error = new GraphQLError('Upstream failed', { cause });
  expect(error.cause).toBe(cause);
  expect(error.extensions).toEqual({});
  const result = executeSync({
    schema: buildSchema('type Query { value: Int }'),
    document: parse('{ value }'),
    rootValue: {
      value() {
        throw error;
      },
    },
  });
  expect(result.errors![0].toJSON()).toEqual({
    message: 'Upstream failed',
    path: ['value'],
    extensions: { coordinate: 'Query.value' },
  });
});

test('keeps runtime error metadata independent without source positions', () => {
  const path = ['rows', 1];
  const cause = { extensions: { code: 'FAILED' } };
  const originalError = Object.assign(new Error('original'), { extensions: { code: 'PUBLIC' } });
  const error = new GraphQLError('failed', { path, cause, originalError });
  const other = new GraphQLError('other', { cause: originalError });
  expect(error.path).toBe(path);
  expect(error.cause).toBe(cause);
  expect(error.originalError).toBe(originalError);
  expect(error.extensions).toBe(originalError.extensions);
  expect(other.originalError).toBe(originalError);
  expect(other.extensions).toBe(originalError.extensions);
  expect(Object.keys(error)).toEqual(['message', 'path', 'extensions', 'locations']);
  expect(Reflect.set(error, 'locations', [{ line: 1, column: 2 }])).toBe(true);
  expect(error.toJSON()).toEqual({
    message: 'failed',
    path,
    extensions: originalError.extensions,
    locations: error.locations,
  });
  expect(other.locations).toBeUndefined();
});

test('wraps non-Error causes for masking when locating a failure', () => {
  const object = { extensions: { code: 'PRIVATE' } };
  const foreign = runInNewContext('new Error("foreign")');
  const callable = Object.assign(() => {}, {
    toString() {
      throw new Error('unexpected conversion');
    },
  });
  for (const cause of ['upstream detail', object, foreign, null, undefined, 42, callable]) {
    const error = locatedError(cause, undefined, ['f']);
    expect(error.originalError).toBeInstanceOf(Error);
    expect(error.originalError?.cause).toBe(cause);
    expect(error.message).toMatch(/^Unexpected error value: /);
    expect(error.originalError?.message).toBe(error.message);
    expect(error.extensions).toEqual({});
    expect(error.path).toEqual(['f']);
  }
});
