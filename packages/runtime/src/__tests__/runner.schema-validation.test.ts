// @ref LLP 0016#shape
import { afterEach, expect, test, vi } from 'vitest';
import * as schemaInternal from '@gqqql/schema/internal';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { createGraphQL } from '../index';
import { rootType, validateSchema } from '@gqqql/schema';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { createRunner } from '../runner';
import { createWebSocketRunner, graphqlTransportWs } from '../websocket';
import { buildTestSchema } from '../../../../verification/helpers/schema';

afterEach(() => vi.restoreAllMocks());

test('rejects a foreign field without a type at validation and default runner startup', () => {
  const base = buildTestSchema('type Query { q: Int }');
  const query = rootType(base, 'query')!;
  const malformed = { ...query, fields: [{ ...query.fields[0], type: undefined! }] };
  const schema = { ...base, types: new Map(base.types).set('Query', malformed) };
  expect(rootType(schema, 'query')?.name).toBe('Query');
  expect(() => validateSchema(schema)).toThrow(TypeError);
  expect(() => createRunner({ schema })).toThrow(TypeError);
  expect(() => createWebSocketRunner({ schema })).toThrow(TypeError);
});

for (const [name, create] of [
  ['HTTP', createRunner],
  ['WebSocket', createWebSocketRunner],
] as const) {
  test(
    name + ' validates by default and explicitly, while skipping leaves the schema cache untouched',
    () => {
      const schema = buildTestSchema('type Query { broken: Missing }');
      expect(() => create({ schema })).toThrow('Invalid GraphQL schema');
      expect(() => create({ schema, validateSchema: true })).toThrow('Invalid GraphQL schema');
      const spy = vi.spyOn(schemaInternal, 'validateSchema');
      expect(() => create({ schema, validateSchema: false })).not.toThrow();
      expect(spy).not.toHaveBeenCalled();
      expect(() => create({ schema, validateSchema: true })).toThrow('Invalid GraphQL schema');
      expect(spy).toHaveBeenCalledOnce();
    },
  );

  test(
    name + ' still parses and validates trusted documents when startup validation is skipped',
    () => {
      const schema = buildTestSchema('type Query { value: Int }');
      for (const source of ['{', '{ missing }']) {
        expect(() =>
          create({ schema, validateSchema: false, trustedDocuments: new Map([['bad', source]]) }),
        ).toThrow();
      }
    },
  );
}

test('HTTP and WebSocket both validate the active schema before deriving subscription views', () => {
  const active = withIncrementalDirectives(buildTestSchema('type Query { value: Int }'));
  const ordinary = schemaInternal.withoutIncrementalDirectives(active);
  expect(ordinary).not.toBe(active);
  const spy = vi.spyOn(schemaInternal, 'validateSchema');
  createRunner({ schema: active });
  expect(spy).toHaveBeenLastCalledWith(active);
  createWebSocketRunner({ schema: active });
  expect(spy).toHaveBeenLastCalledWith(active);
  spy.mockClear();
  createRunner({ schema: active, validateSchema: false });
  createWebSocketRunner({ schema: active, validateSchema: false });
  expect(spy).not.toHaveBeenCalled();
});

test('skipping startup validation preserves HTTP document validation and security admission', async () => {
  const schema = buildTestSchema('type Query { value: Int }');
  const run = createRunner({
    schema,
    validateSchema: false,
    security: { limits: { maxAliasesPerOperation: 1 } },
  });
  for (const query of ['{ missing }', '{ a: value b: value }']) {
    expect((await run.runOperation({ query }, { context: undefined })).phase).toBe('validation');
  }
});

test('skipping startup validation preserves WebSocket document validation and security admission', async () => {
  const schema = buildTestSchema('type Query { value: Int }');
  const attach = createWebSocketRunner({
    schema,
    validateSchema: false,
    security: { limits: { maxAliasesPerOperation: 1 } },
  });
  const messages: unknown[] = [];
  const connection = attach({
    protocol: graphqlTransportWs,
    send: text => {
      messages.push(JSON.parse(text));
    },
    close: vi.fn(),
  });
  try {
    await connection.receive(JSON.stringify({ type: 'connection_init' }));
    for (const query of ['{ missing }', '{ a: value b: value }']) {
      await connection.receive(
        JSON.stringify({ type: 'subscribe', id: query, payload: { query } }),
      );
      expect(messages.at(-1)).toMatchObject({
        type: 'error',
        id: query,
        payload: [expect.objectContaining({ message: expect.any(String) })],
      });
    }
  } finally {
    connection.closed();
  }
});

test.each(['defer', 'stream'])(
  'checks active @%s extension applications on both transports',
  name => {
    const api = createGraphQL({ features: { incrementalDelivery: true } });
    const schema = api.schemaFromSDL(
      parseSchemaExtension('type Query { q: Int } extend directive @' + name + ' @missing'),
    );
    expect(() => api.createRunner({ schema })).toThrow('Undefined directive @missing');
    expect(() => api.createWebSocketRunner({ schema })).toThrow('Undefined directive @missing');
    expect(() => api.createRunner({ schema, validateSchema: false })).not.toThrow();
  },
);

test('rejects an imported duplicate built-in before runner startup', () => {
  const base = buildTestSchema('type Query { x: Int }');
  const schema = { ...base, types: new Map(base.types).set('extra', base.types.get('Int')!) };
  expect(() => createRunner({ schema })).toThrow('Duplicate type Int.');
  expect(() => createWebSocketRunner({ schema })).toThrow('Duplicate type Int.');
});
