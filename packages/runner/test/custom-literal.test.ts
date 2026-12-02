import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import { createRunner } from '../src';

const schema = schemaFromSDL(parseSchema(`
  scalar Token
  input Box { item: Token, list: [Token!] }
  type Query { single(value: Token): String, boxed(value: Box): String, list(value: [Token!]): String }
`));

const invalid = [
  ['inline', '{\r\n  single(value: "bad")\r\n}', { line: 2, column: 17 }],
  ['nested object', '{ boxed(value: {item: "bad"}) }', { line: 1, column: 23 }],
  ['list item', '{\n  boxed(value: {list: ["ok",\n    "bad"]})\n}', { line: 3, column: 5 }],
  ['list singleton', '{ list(value: "bad") }', { line: 1, column: 15 }],
  ['variable default', 'query Q($value: Token = "bad") { single(value: $value) }', { line: 1, column: 25 }],
] as const;

for (const [label, query, location] of invalid) {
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
    expect(await execute({ schema, document, validate: true, scalars, resolvers })).toEqual({ errors: [{ message }] });
    const runner = createRunner({ schema, scalars, resolvers });
    expect(await runner.runOperation({ query }, { context: undefined })).toMatchObject({
      phase: 'validation', result: { errors: [{ message: 'Invalid GraphQL input.', locations: [location] }] },
    });
    expect(resolve).not.toHaveBeenCalled();
  });
}

test('native Fetch reports undefined coercion as a validation error with its location', async () => {
  const runner = createRunner({ schema, scalars: new Map([['Token', { coerceLiteral: () => undefined }]]) });
  const response = await runner(new Request('http://localhost/graphql', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: '{ single(value: "bad") }' }),
  }));
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ errors: [{
    message: 'Expected value of type "Token", found: "bad".',
    locations: [{ line: 1, column: 17 }],
  }] });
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
