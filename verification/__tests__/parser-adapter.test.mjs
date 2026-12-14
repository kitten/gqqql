import { expect, it } from 'vitest';
import { ParserLimitError } from '@gqqql/query-parser';
import { answer } from '../adapter.mjs';
import { checkCoordinateVector } from '../coordinate-parse.mjs';

const parseRequest = { type: 'parse', id: 1, source: '\ud800' };

it('passes source through verbatim and separates syntax records from crashes', () => {
  expect(answer(parseRequest, {
    parse(source) {
      expect(source).toBe(parseRequest.source);
      throw { message: 'Invalid source character', offset: 0 };
    },
  })).toEqual({ type: 'result', id: 1, ok: false });

  expect(answer(parseRequest, {
    parse() {
      throw Object.assign(new RangeError('Parser crashed'), { offset: 0 });
    },
  })).toEqual({ type: 'error', id: 1, message: 'Parser crashed' });
});

it('distinguishes a located nesting rejection from unrelated limit failures', () => {
  const request = { ...parseRequest, source: '{ f '.repeat(8192) + '}'.repeat(8192) };
  expect(answer(request)).toEqual({ type: 'result', id: 1, ok: false });
  for (const [limit, offset] of [['maxTokens', 0], ['maxSyntaxNesting', 1], ['maxSyntaxNesting', -1]]) {
    expect(answer(request, { parse() { throw new ParserLimitError(limit, request.source, offset); } }).type).toBe('error');
  }
});

it('requires an executable document projection and declines unknown grammars', () => {
  const binding = {
    documentKind: 0,
    operationKind: 1,
    fragmentKind: 2,
    parse: () => ({ kind: 0, definitions: [{ kind: 1 }, { kind: 2 }] }),
  };
  expect(answer(parseRequest, binding)).toEqual({ type: 'result', id: 1, ok: true });
  expect(answer(parseRequest, { ...binding, parse: () => ({ kind: 0, definitions: [{ kind: 3 }] }) }).type)
    .toBe('error');
  expect(answer({ ...parseRequest, grammar: 'unknown' }, binding).type).toBe('error');
});

it('fails an accepted coordinate when its projected kind or names differ', () => {
  const vector = {
    id: 'example',
    coordinate: '@private(scope:)',
    expected: { ok: true },
    reference: { production: 'directiveArgument' },
  };
  const binding = {
    parse: () => ({ kind: 4, name: 'private', argument: 'scope' }),
    project: node => ({ kind: 'directiveArgument', path: [node.name, node.argument] }),
  };
  expect(checkCoordinateVector(binding, vector)).toBeNull();
  expect(checkCoordinateVector(binding, { ...vector, reference: { production: 'member' } })).not.toBeNull();
  expect(checkCoordinateVector({ ...binding, parse: () => ({ kind: 4, name: 'private', argument: 'other' }) }, vector))
    .not.toBeNull();
});

it('executes the §4 User lookup through schema introspection metadata', () => {
  const { response } = answer({
    type: 'introspect',
    id: 2,
    sdl: 'scalar Date type Query { user: User } type User { id: String name: String birthday: Date }',
    query: '{ __type(name: "User") { name fields { name type { name } } } }',
  });
  expect(response).toEqual({ data: { __type: { name: 'User', fields: [
    { name: 'id', type: { name: 'String' } },
    { name: 'name', type: { name: 'String' } },
    { name: 'birthday', type: { name: 'Date' } },
  ] } } });
});
