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
    const message =
      'Expected value of type "Token", but encountered error "Token rejected"; found: "bad".';
    const document = parse(query);
    expect(validate(schema, document, { scalars })[0]?.message).toBe(message);
    expect(await execute({ schema, document, validate: true, scalars, resolvers })).toEqual({
      errors: [{ message, extensions: { coordinate } }],
    });
    const runner = createRunner({ schema, scalars, resolvers });
    expect(await runner.runOperation({ query }, { context: undefined })).toMatchObject({
      phase: 'validation',
      result: { errors: [{ message: 'Invalid GraphQL input.' }] },
    });
    expect(resolve).not.toHaveBeenCalled();
  });
}

test('native Fetch reports undefined coercion as a validation error with its coordinate', async () => {
  const runner = createRunner({
    schema,
    scalars: new Map([['Token', { coerceLiteral: () => undefined }]]),
  });
  const response = await runner(
    new Request('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ single(value: "bad") }' }),
    }),
  );
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({
    errors: [
      {
        message: 'Expected value of type "Token", found: "bad".',
        extensions: { coordinate: 'Query.single(value:)' },
      },
    ],
  });
});

test('avoids reading private scalar details for masked failures and preserves formatter access', async () => {
  const read = vi.fn(() => 'private');
  const cause = Object.defineProperty({}, 'message', { get: read });
  const scalars = new Map([
    [
      'Token',
      {
        coerceLiteral() {
          throw cause;
        },
      },
    ],
  ]);
  const request = { query: '{ single(value: "' + 'x'.repeat(5000) + '") }' };
  const host = { context: undefined };
  const masked = await createRunner({ schema, scalars }).runOperation(request, host);
  expect(masked.result.errors?.[0].message).toBe('Invalid GraphQL input.');
  expect(read).not.toHaveBeenCalled();
  const runner = createRunner({
    schema,
    scalars,
    formatResult({ result }) {
      expect(result.errors?.[0].message).toContain('private');
      return result;
    },
  });
  expect((await runner.runOperation(request, host)).result.errors?.[0].message).toBe(
    'Invalid GraphQL input.',
  );
  expect(read).toHaveBeenCalled();
});

test('reuses admitted constants on the parsed document and keeps supplied variables fresh', async () => {
  const coerceLiteral = vi.fn(() => 'accepted');
  const coerceInput = vi.fn((raw: unknown) => raw);
  const scalars = new Map([['Token', { coerceLiteral, coerceInput }]]);
  const root = {
    single({ value }: { value: string }) {
      return value;
    },
    boxed({ value }: { value: { list: readonly string[] } }) {
      return value.list.join('+');
    },
  };
  const runner = createRunner({ schema, root, scalars });
  const query = 'query Q($v: Token = "a") { single(value: $v) boxed(value: {list: ["b", "c"]}) }';
  for (const v of [undefined, 'one', 'two', undefined]) {
    const parameters = Object.freeze({ query, variables: v ? { v } : undefined });
    expect(await runner.runOperation(parameters, { context: undefined })).toMatchObject({
      phase: 'execution',
      result: { data: { single: v ?? 'accepted', boxed: 'accepted+accepted' } },
    });
    expect(coerceLiteral).toHaveBeenCalledTimes(3);
  }
  expect(coerceInput.mock.calls).toEqual([['one'], ['two']]);
});

test('retries rejected scalar checks and keeps successful opaque values within their runner', async () => {
  const query = '{ single(value: "token") }';
  const host = { context: undefined };
  const token = Symbol('accepted');
  const check = vi.fn((): unknown => token).mockReturnValueOnce(undefined);
  const rule = vi.fn(() => ({}));
  const root = {
    single: ({ value }: { value: unknown }) => (value === token ? 'first' : 'second'),
  };
  const first = createRunner({
    schema,
    root,
    additionalRules: [rule],
    scalars: new Map([['Token', { coerceLiteral: check }]]),
  });
  expect((await first.runOperation({ query }, host)).phase).toBe('validation');
  for (let index = 0; index < 2; index++) {
    expect((await first.runOperation({ query }, host)).result.data).toEqual({ single: 'first' });
  }
  expect(check).toHaveBeenCalledTimes(2);
  expect(rule).toHaveBeenCalledOnce();
  const other = vi.fn(() => Symbol('accepted'));
  const second = createRunner({
    schema,
    root,
    scalars: new Map([['Token', { coerceLiteral: other }]]),
  });
  expect((await second.runOperation({ query }, host)).result.data).toEqual({ single: 'second' });
  expect(other).toHaveBeenCalledOnce();
});

test('keeps literal results request-local without a retained parse entry', async () => {
  const check = vi.fn(() => 'token');
  const runner = createRunner({
    schema,
    parseCache: false,
    scalars: new Map([['Token', { coerceLiteral: check }]]),
  });
  for (let index = 0; index < 2; index++) {
    const result = await runner.runOperation(
      { query: '{ single(value: "token") }' },
      { context: undefined },
    );
    expect(result.phase).toBe('execution');
  }
  expect(check).toHaveBeenCalledTimes(2);
});

test('releases registration constants and executes trusted inputs without replaying admission', async () => {
  const coerceConstant = vi.fn(() => 'accepted');
  const coerceLiteral = vi.fn(() => 'accepted');
  const runner = createRunner({
    schema,
    trustedDocuments: new Map([['registered', '{ single(value: "token") }']]),
    scalars: new Map([['Token', { coerceConstant, coerceLiteral }]]),
    root: { single: ({ value }: { value: string }) => value },
  });
  expect(coerceConstant).toHaveBeenCalledOnce();
  expect(coerceLiteral).not.toHaveBeenCalled();
  const request = { documentId: 'registered' };
  const result = await runner.runOperation(request, { context: undefined });
  expect(result.result.data).toEqual({ single: 'accepted' });
  expect(coerceConstant).toHaveBeenCalledOnce();
  expect(coerceLiteral).toHaveBeenCalledOnce();
});

test('masks unmarked variable scalar hooks without changing their input phase', async () => {
  const run = createRunner({
    schema,
    scalars: new Map([
      [
        'Token',
        {
          coerceInput: () => {
            throw new Error('private hook failure');
          },
        },
      ],
    ]),
  });
  const request = {
    query: 'query($value: Token) { single(value: $value) }',
    variables: { value: 'bad' },
  };
  const result = await run.runOperation(request, { context: undefined });
  expect(result.phase).toBe('input');
  expect(result.result).toEqual({
    errors: [
      {
        message: 'Invalid GraphQL input.',
        extensions: { code: 'INTERNAL_SERVER_ERROR' },
      },
    ],
  });
  const response = await run(
    new Request('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    }),
  );
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual(result.result);
});

test('reads fresh variables for a scalar child of an admitted mixed argument', async () => {
  const schema = buildTestSchema(
    'scalar Token input Mixed { n: Int token: Token } type Query { read(input: Mixed): Int }',
  );
  const runner = createRunner({
    schema,
    scalars: new Map([
      [
        'Token',
        {
          coerceLiteral: (_node: unknown, variables: { readonly n?: unknown }) => variables.n ?? 0,
        },
      ],
    ]),
    root: { read: ({ input }: { input: { token: number } }) => input.token },
  });
  const query = 'query($n: Int) { read(input: { n: $n, token: "x" }) }';
  for (const n of [2, 3]) {
    const response = await runner.runOperation({ query, variables: { n } }, { context: undefined });
    expect(response.result).toEqual({ data: { read: n } });
  }
});

test('retries a rejected schema default on a retained input plan', async () => {
  const schema = buildTestSchema(
    'scalar Token type Query { read(value: Token = "default"): String }',
  );
  const coerceLiteral = vi.fn((): unknown => 'ok').mockReturnValueOnce(undefined);
  const runner = createRunner({
    schema,
    scalars: new Map([['Token', { coerceLiteral }]]),
    root: { read: ({ value }: { value: string }) => value },
  });
  const request = () => runner.runOperation({ query: '{ read }' }, { context: undefined });
  expect((await request()).result.errors).toHaveLength(1);
  expect((await request()).result).toEqual({ data: { read: 'ok' } });
});

test('keeps scalar constants separate at distinct sites sharing a boolean node', async () => {
  const run = createRunner({
    schema: buildTestSchema('scalar A scalar B type Query { echo(a: A, b: B): String }'),
    scalars: new Map([
      ['A', { coerceLiteral: () => 'left' }],
      ['B', { coerceLiteral: () => 'right' }],
    ]),
    resolvers: { 'Query.echo': (_, { a, b }) => a + ':' + b },
  });
  for (let i = 0; i < 2; i++) {
    expect(
      (await run.runOperation({ query: '{ echo(a:true b:true) }' }, { context: undefined })).result,
    ).toEqual({ data: { echo: 'left:right' } });
  }
});

test('bounds the diagnostic for an oversized rejected literal within the default source ceilings', async () => {
  const literal = '['.repeat(120) + '"""' + 'a\n'.repeat(60_000) + '"""' + ']'.repeat(120);
  const query = 'query Q($value: Token = ' + literal + ') { single(value: $value) }';
  const body = JSON.stringify({ query });
  const rendering = literal.slice(0, 1024);
  for (const [coerceLiteral, message] of [
    [() => undefined, 'Expected value of type "Token", found: ' + rendering + '... (truncated).'],
    [
      () => {
        throw new Error('Token rejected');
      },
      'Invalid GraphQL input.',
    ],
  ] as const) {
    const scalars = new Map([['Token', { coerceLiteral }]]);
    const direct = await execute({ schema, document: parse(query), validate: true, scalars });
    const reason =
      message === 'Invalid GraphQL input.'
        ? 'but encountered error "Token rejected"; found'
        : 'found';
    expect(direct).toEqual({
      errors: [
        {
          message:
            'Expected value of type "Token", ' + reason + ': ' + rendering + '... (truncated).',
          extensions: { coordinate: 'Token' },
        },
      ],
    });
    const runner = createRunner({ schema, scalars });
    const response = await runner(
      new Request('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ errors: [{ message }] });
  }
});

test.each(['production', 'development'])(
  'guards shared arguments and coerced variables only in development (%s)',
  async mode => {
    vi.stubEnv('NODE_ENV', mode);
    vi.resetModules();
    const { createRunner } = await import('../runner').finally(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });
    const schema = buildTestSchema(`
    scalar Token
    input Filter { owner: String, token: Token }
    type Query { documents(filter: Filter = {}, items: [Filter!]): Boolean }
  `);
    const token = {};
    const variables = { items: [{ token }] };
    const filters: unknown[] = [];
    const runner = createRunner({
      schema,
      scalars: new Map([['Token', { coerceInput: (raw: unknown) => raw }]]),
      resolvers: {
        'Query.documents': (_, args, _context, field) => {
          const items = field.variables.items as readonly { readonly token: unknown }[];
          filters.push(args.filter);
          if (args.items) expect(args.items).toBe(items);
          expect(items[0].token).toBe(token);
          return [args, args.filter, field.variables, items, items[0]].every(
            value => Object.isFrozen(value) === (mode === 'development'),
          );
        },
      },
    });
    const query =
      'query($items: [Filter!]) { a: documents(filter: {}) b: documents(items: $items) }';
    for (let i = 0; i < 2; i++) {
      const { result } = await runner.runOperation({ query, variables }, { context: undefined });
      expect(result).toEqual({ data: { a: true, b: true } });
    }
    expect(filters[0]).toBe(filters[2]);
    expect(filters[1]).toBe(filters[3]);
    for (const raw of [variables, variables.items, variables.items[0], token])
      expect(Object.isFrozen(raw)).toBe(false);
  },
);
