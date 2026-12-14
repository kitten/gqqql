import { buildTestSchema } from '../../../../verification/helpers/schema';
import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { validate } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import { createRunner } from '../runner';

const schema = buildTestSchema(`
  scalar Token
  input Box { item: Token, list: [Token!] }
  type Query { single(value: Token): String, boxed(value: Box): String, list(value: [Token!]): String }
`);

const invalid = [
  ['inline', '{\r\n  single(value: "bad")\r\n}', 'Query.single(value:)'],
  ['nested object', '{ boxed(value: {item: "bad"}) }', 'Box.item'],
  ['list item', '{\n  boxed(value: {list: ["ok",\n    "bad"]})\n}', 'Box.list'],
  ['list singleton', '{ list(value: "bad") }', 'Query.list(value:)'],
  ['variable default', 'query Q($value: Token = "bad") { single(value: $value) }', 'Token'],
] as const;

for (const [label, query, coordinate] of invalid) {
  test('rejects an invalid custom scalar ' + label + ' before native execution', async () => {
    const coerceLiteral = vi.fn(node => {
      if (node.kind === Kind.String && node.value === 'ok') return 'ok';
      throw new Error('Token rejected');
    });
    const scalars = new Map([['Token', { coerceLiteral }]]);
    const resolve = vi.fn(() => 'should not execute');
    const resolvers = { 'Query.single': resolve, 'Query.boxed': resolve, 'Query.list': resolve };
    const message = 'Expected value of type "Token", but encountered error "Token rejected"; found: "bad".';
    const document = parse(query);
    expect(validate(schema, document, { scalars })[0]?.message).toBe(message);
    expect(await execute({ schema, document, validate: true, scalars, resolvers })).toEqual({ errors: [{ message, extensions: { coordinate } }] });
    const runner = createRunner({ schema, scalars, resolvers });
    expect(await runner.runOperation({ query }, { context: undefined })).toMatchObject({
      phase: 'validation', result: { errors: [{ message: 'Invalid GraphQL input.' }] },
    });
    expect(resolve).not.toHaveBeenCalled();
  });
}

test('native Fetch reports undefined coercion as a validation error with its coordinate', async () => {
  const runner = createRunner({ schema, scalars: new Map([['Token', { coerceLiteral: () => undefined }]]) });
  const response = await runner(new Request('http://localhost/graphql', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: '{ single(value: "bad") }' }),
  }));
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ errors: [{
    message: 'Expected value of type "Token", found: "bad".',
    extensions: { coordinate: 'Query.single(value:)' },
  }] });
});

test('avoids reading private scalar details for masked failures and preserves formatter access', async () => {
  const read = vi.fn(() => 'private');
  const cause = Object.defineProperty({}, 'message', { get: read });
  const scalars = new Map([['Token', { coerceLiteral() { throw cause; } }]]);
  const request = { query: '{ single(value: "' + 'x'.repeat(5000) + '") }' };
  const host = { context: undefined };
  const masked = await createRunner({ schema, scalars }).runOperation(request, host);
  expect(masked.result.errors?.[0].message).toBe('Invalid GraphQL input.');
  expect(read).not.toHaveBeenCalled();
  const runner = createRunner({ schema, scalars, formatResult({ result }) {
    expect(result.errors?.[0].message).toContain('private');
    return result;
  } });
  expect((await runner.runOperation(request, host)).result.errors?.[0].message).toBe('Invalid GraphQL input.');
  expect(read).toHaveBeenCalled();
});

test('hands off literal results once per request even when the parsed document is already warm', async () => {
  const coerceLiteral = vi.fn(() => 'accepted');
  const scalars = new Map([['Token', { coerceLiteral }]]);
  const root = {
    single({ value }: { value: string }) { return value; },
    boxed({ value }: { value: { list: readonly string[] } }) { return value.list.join('+'); },
  };
  const runner = createRunner({ schema, root, scalars });
  const query = 'query Q($v: Token = "a") { single(value: $v) boxed(value: {list: ["b", "c"]}) }';
  for (let count = 1; count <= 2; count++) {
    expect(await runner.runOperation({ query }, { context: undefined })).toMatchObject({
      phase: 'execution', result: { data: { single: 'accepted', boxed: 'accepted+accepted' } },
    });
    expect(coerceLiteral).toHaveBeenCalledTimes(count * 3);
  }
});


test('masks unmarked variable scalar hooks without changing their input phase', async () => {
  const run = createRunner({ schema, scalars: new Map([['Token', { coerceInput: () => { throw new Error('private hook failure'); } }]]) });
  const request = { query: 'query($value: Token) { single(value: $value) }', variables: { value: 'bad' } };
  const result = await run.runOperation(request, { context: undefined });
  expect(result.phase).toBe('input');
  expect(result.result).toEqual({ errors: [{
    message: 'Invalid GraphQL input.', extensions: { code: 'INTERNAL_SERVER_ERROR' },
  }] });
});
