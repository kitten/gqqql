import { expectTypeOf, test } from 'vitest';
import { createGraphQL } from '@gqqql/runtime';
import { createRunner, type OperationResult, type RunnerOptions } from '@gqqql/runtime/runner';
import { createWebSocketRunner, type WebSocketOptions } from '@gqqql/runtime/websocket';
import { createNodeHandler } from '@gqqql/runtime/node';

test('observers receive typed metadata', () => {
  type Observer = NonNullable<RunnerOptions<unknown, string>['onOperation']>;
  expectTypeOf<Parameters<Observer>[0]['metadata']>().toEqualTypeOf<string>();
  expectTypeOf<WebSocketOptions<unknown, string>['onOperation']>().toEqualTypeOf<
    Observer | undefined
  >();
});
test('startup schema validation is available on both runners and feature-bound forwarders', () => {
  expectTypeOf<RunnerOptions['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<WebSocketOptions['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<Parameters<typeof createRunner>[0]['validateSchema']>().toEqualTypeOf<
    boolean | undefined
  >();
  expectTypeOf<Parameters<typeof createWebSocketRunner>[0]['validateSchema']>().toEqualTypeOf<
    boolean | undefined
  >();
  type GraphQL = ReturnType<typeof createGraphQL>;
  expectTypeOf<Parameters<GraphQL['createRunner']>[0]['validateSchema']>().toEqualTypeOf<
    boolean | undefined
  >();
  expectTypeOf<Parameters<GraphQL['createWebSocketRunner']>[0]['validateSchema']>().toEqualTypeOf<
    boolean | undefined
  >();
  expectTypeOf<ReturnType<typeof createRunner>>().toExtend<
    Parameters<typeof createNodeHandler>[0]
  >();
  expectTypeOf<'validate'>().not.toExtend<keyof RunnerOptions>();
  expectTypeOf<'validate'>().not.toExtend<keyof WebSocketOptions>();
});

test('context follows the declared type at construction and on decoded calls', () => {
  const graphql = createGraphQL();
  const schema = graphql.schemaFromSDL('type Query { value: Int }');
  type Context = { readonly id: string };
  // @ts-expect-error
  createRunner<Context>({ schema });
  // @ts-expect-error
  graphql.createRunner<Context>({ schema });
  const runner = graphql.createRunner<Context, Context>({
    schema,
    createContext: ({ metadata }) => metadata,
  });
  const body = { query: '{ value }', extensions: null, variables: null, operationName: null };
  // @ts-expect-error
  runner.run(body, {});
  runner.run(body, { metadata: { id: 'decoded' } });
  const optional = createRunner<Context | undefined>({
    schema,
    parseCache: { get: () => undefined, set() {} },
  });
  optional.run({ documentId: 'registered' }, {});
  // @ts-expect-error
  optional.run({ variables: {} }, {});
  // @ts-expect-error
  optional.run({ query: '{ value }', variables: [] }, {});
  // @ts-expect-error
  createRunner({ schema, validationRules: [] });
});

test('decoded batches preserve their result shape and pass a member index', () => {
  const graphql = createGraphQL();
  const schema = graphql.schemaFromSDL('type Query { value: Int }');
  // @ts-expect-error
  createRunner({ schema, batching: { maxConcurrency: 2 } });
  expectTypeOf<'batching'>().not.toExtend<keyof WebSocketOptions>();
  const handle = graphql.createRunner({
    schema,
    batching: { maxOperations: 2 },
    createContext({ batchIndex, documentId, operation }) {
      expectTypeOf(batchIndex).toEqualTypeOf<number | undefined>();
      expectTypeOf(documentId).toEqualTypeOf<string | undefined>();
      expectTypeOf(operation).not.toBeNullable();
      return batchIndex ?? 0;
    },
  });
  expectTypeOf(handle.run([{ query: '{value}' }] as const)).toEqualTypeOf<
    Promise<OperationResult[]>
  >();
  expectTypeOf(handle.run({ query: '{value}' })).toEqualTypeOf<Promise<OperationResult>>();
});
test('both runners accept readonly string enum mappings', () => {
  type Values = ReadonlyMap<string, ReadonlyMap<string, string>>;
  type GraphQL = ReturnType<typeof createGraphQL>;
  type Compiled = ReturnType<GraphQL['compileEnumValues']>;
  expectTypeOf<RunnerOptions['enumValues']>().toEqualTypeOf<Values | Compiled | undefined>();
  expectTypeOf<WebSocketOptions['enumValues']>().toEqualTypeOf<Values | Compiled | undefined>();
});

test('formatError receives a readonly response error and optional host context', () => {
  const graphql = createGraphQL();
  const schema = graphql.schemaFromSDL('type Query { value: Int }');
  expectTypeOf<'formatError'>().not.toExtend<keyof WebSocketOptions>();
  graphql.createRunner({
    schema,
    createContext: () => ({ id: 1 }),
    formatError(error, info) {
      expectTypeOf(info.context).toEqualTypeOf<{ id: number } | undefined>();
      expectTypeOf(info.cause).toBeUnknown();
      expectTypeOf(info.signal).toEqualTypeOf<AbortSignal | undefined>();
      // @ts-expect-error
      error.message = 'changed';
      return error;
    },
  });
  // @ts-expect-error
  createRunner({ schema, formatError: async error => error });
});
