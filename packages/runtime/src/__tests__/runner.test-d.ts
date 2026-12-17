import { expectTypeOf, test } from 'vitest';
import { createGraphQL } from '@gqqql/runtime';
import { createRunner, type RunnerOptions } from '@gqqql/runtime/runner';
import { createWebSocketRunner, type WebSocketOptions } from '@gqqql/runtime/websocket';
import { createNodeHandler } from '@gqqql/runtime/node';

test('both runners report only the selected operation name and kind', () => {
  type Observer = (operation: {
    readonly name: string | null;
    readonly kind: 'query' | 'mutation' | 'subscription';
  }) => void;
  expectTypeOf<RunnerOptions['onOperation']>().toEqualTypeOf<Observer | undefined>();
  expectTypeOf<WebSocketOptions['onOperation']>().toEqualTypeOf<Observer | undefined>();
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
  const runner = graphql.createRunner({ schema, context: () => ({ id: 'request' }) });
  const body = { query: '{ value }', extensions: null, variables: null, operationName: null };
  // @ts-expect-error
  runner.runOperation(body, {});
  runner.runOperation(body, { context: { id: 'decoded' } });
  const optional = createRunner<Context | undefined>({
    schema,
    parseCache: { get: () => undefined, set() {} },
  });
  optional.runOperation({ documentId: 'registered' }, {});
  // @ts-expect-error
  optional.runOperation({ variables: {} }, {});
  // @ts-expect-error
  optional.runOperation({ query: '{ value }', variables: [] }, {});
  // @ts-expect-error
  createRunner({ schema, validationRules: [] });
});

test('only HTTP enables batch arrays and passes an optional context index', () => {
  const graphql = createGraphQL();
  const schema = graphql.schemaFromSDL('type Query { value: Int }');
  // @ts-expect-error
  createRunner({ schema, batching: { maxConcurrency: 2 } });
  expectTypeOf<'batching'>().not.toExtend<keyof WebSocketOptions>();
  const handle = graphql.createRunner({
    schema,
    batching: { maxOperations: 2 },
    context(request, index) {
      expectTypeOf(request).toEqualTypeOf<Request>();
      expectTypeOf(index).toEqualTypeOf<number | undefined>();
      return index ?? 0;
    },
  });
  // @ts-expect-error
  handle.runOperation([{ query: '{ value }' }], { context: 0 });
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
    context: () => ({ id: 1 }),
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
