import { expectTypeOf, test } from 'vitest';
import { createGraphQL } from '@gqqql/runtime';
import { createRunner, type RunnerOptions } from '@gqqql/runtime/runner';
import { createWebSocketRunner, type WebSocketOptions } from '@gqqql/runtime/websocket';
import { createNodeHandler } from '@gqqql/runtime/node';

test('startup schema validation is available on both runners and feature-bound forwarders', () => {
  expectTypeOf<RunnerOptions['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<WebSocketOptions['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<Parameters<typeof createRunner>[0]['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<Parameters<typeof createWebSocketRunner>[0]['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  type GraphQL = ReturnType<typeof createGraphQL>;
  expectTypeOf<Parameters<GraphQL['createRunner']>[0]['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<Parameters<GraphQL['createWebSocketRunner']>[0]['validateSchema']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<ReturnType<typeof createRunner>>().toExtend<Parameters<typeof createNodeHandler>[0]>();
  expectTypeOf<'validate'>().not.toExtend<keyof RunnerOptions>();
  expectTypeOf<'validate'>().not.toExtend<keyof WebSocketOptions>();
});
