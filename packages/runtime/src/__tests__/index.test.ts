import { createFetchHandler } from '@gqqql/runtime/fetch';
import * as runtime from '@gqqql/runtime';
import { createRunner, markSafeError as runnerMarkSafeError } from '@gqqql/runtime/runner';
import { serialize } from '@gqqql/runtime/response';
import { markSafeError as socketMarkSafeError } from '@gqqql/runtime/websocket';
import { expect, test } from 'vitest';

test('the primary runtime exposes the facade without a competing phase API', () => {
  expect(Object.keys(runtime).sort()).toEqual([
    'BatchRequestError',
    'createGraphQL',
    'graphqlTransportWs',
    'markSafeError',
    'responseErrorCause',
  ]);
  expect(runtime.markSafeError).toBe(runnerMarkSafeError);
  expect(runtime.markSafeError).toBe(socketMarkSafeError);
});

test('the public runner entry executes a schema built through the primary facade', async () => {
  const graphql = runtime.createGraphQL();
  const schema = graphql.schemaFromSDL('type Query { greeting: String! }');
  const handle = createFetchHandler(createRunner({ schema, root: { greeting: 'hello' } }));
  const response = await handle(
    new Request('https://example.test/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ greeting }' }),
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(serialize({ data: { greeting: 'hello' } }));
});
