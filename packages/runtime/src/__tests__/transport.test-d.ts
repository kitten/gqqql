import { createServer } from 'node:http';
import { createServer as createHttp2Server } from 'node:http2';
import { expectTypeOf, test } from 'vitest';
import { createGraphQL } from '@gqqql/runtime';
import { createNodeHandler } from '@gqqql/runtime/node';
import {
  createWebSocketRunner,
  type GraphQLWebSocket,
  type WebSocketOptions,
} from '@gqqql/runtime/websocket';
import {
  encodeIncrementalEventStream,
  encodeSubscriptionEventStream,
} from '@gqqql/runtime/response';
import type { GraphQLResult, IncrementalPayload } from '@gqqql/execution';

declare const socket: GraphQLWebSocket;
declare const schema: WebSocketOptions['schema'];

test('supports both Node server callback signatures', () => {
  const handle = createNodeHandler(createGraphQL().createRunner({ schema }));
  createServer(handle);
  createHttp2Server(handle);
});

test('attach requires context when undefined is excluded', () => {
  for (const attach of [
    createWebSocketRunner<string>({ schema }),
    createGraphQL().createWebSocketRunner<string>({ schema }),
  ]) {
    // @ts-expect-error
    attach(socket);
    attach(socket, 'hello');
  }
  createWebSocketRunner<string | undefined>({ schema })(socket);
  createWebSocketRunner({ schema })(socket);
  expectTypeOf<'formatResult'>().not.toExtend<keyof WebSocketOptions>();
});

test('public encoders distinguish incremental and subscription streams', () => {
  expectTypeOf(encodeIncrementalEventStream)
    .parameter(0)
    .toEqualTypeOf<AsyncIterable<IncrementalPayload>>();
  expectTypeOf(encodeSubscriptionEventStream)
    .parameter(0)
    .toEqualTypeOf<AsyncIterable<GraphQLResult>>();
});
