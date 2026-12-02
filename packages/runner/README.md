# @gqqql/runner

`createRunner(options)` returns an async Fetch handler for one schema. Mount
it on the GraphQL endpoint in your host.

```ts
import { createRunner } from '@gqqql/runner';

const handle = createRunner({
  schema,
  context: request => ({ locale: request.headers.get('accept-language') }),
  resolvers,
  subscribeResolvers,
});
```

For Node's HTTP server, pass the handler to the separate adapter.

```ts
import { createServer } from 'node:http';
import { createNodeHandler } from '@gqqql/runner/node';

const server = createServer(createNodeHandler(handle));
```

Passing the handler returned by `createRunner` directly lets the adapter
read and write through Node. A configured context factory still receives a
real Fetch Request. Custom handlers and wrappers also receive a Fetch
Request and return a Fetch Response.

The Fetch handler supports GET queries, POST queries and mutations, and HEAD
metadata. Send `GraphQL-Require-Preflight: 1` on GET and HEAD and use UTF-8
`application/json` for POST bodies. Ordinary responses
negotiate `application/graphql-response+json` and `application/json`.
Subscriptions require an explicit `Accept: text/event-stream` and use the
distinct-connections protocol. See [LLP 0017](../../llp/0017-feature-profiles.guide.md)
for incremental query results.

The handler takes execution options such as `root`, `resolvers`,
`batchResolvers`, `abstractResolvers`, `subscribeResolvers` and `scalars`.
The `context(request)` factory runs for requests that reach execution or
need a GraphQL error formatted.
Use the default parse cache, supply a `parseCache` map, or set it to
`false`. Runner-owned cached documents can carry a successful standard
validation stamp. Use `onPhase(phase, durationMs)` for parse, validation, planning,
execution and serialization timings. For streaming responses the execution
and serialization measurements cover setup and the initial incremental
result, while later payloads follow consumer demand.

See [LLP 0016](../../llp/0016-runner.guide.md) for the transport boundary and
[LLP 0018](../../llp/0018-runner-security.guide.md) for the `security` option,
default limits, deadlines and error masking.

## Decoded operations

```ts
import { createRunner } from '@gqqql/runner';

const handle = createRunner({
  schema,
  resolvers,
  validationRules: [applicationValidationRule],
  formatResult(outcome, { context }) {
    return formatApplicationResult(outcome.result, outcome.phase, context);
  },
});

const { phase, result } = await handle.runOperation(parsedBody, { context, signal });
```

`validationRules` and `formatResult` apply to decoded, Fetch, and Node
requests. See [decoded operations](../../llp/0016-runner.guide.md#decoded-operations).

## Trusted documents

Pass `trustedDocuments` as a map from host-supplied IDs to GraphQL source to
enable the allowlist. Send `documentId` instead of `query` on HTTP,
in the decoded operation or in the WebSocket subscribe payload.
An opted-in handler rejects query text and unknown IDs. It validates and
checks the registered source before serving, including exact UTF-8 digest verification
for `sha256:` IDs. Create a new handler when replacing the schema or registry.
See [LLP 0015](../../llp/0015-trusted-documents.guide.md).

## WebSocket subscriptions

The `@gqqql/runner/websocket` entry implements
`graphql-transport-ws`. Create an attach function with
`createWebSocketRunner({ schema, subscribeResolvers })`. After the host
accepts a WebSocket upgrade and negotiates the protocol, pass the attach
function the socket's `protocol`, `send(text)` and `close(code, reason)`
methods. Forward incoming text to `receive(text)` and call `closed()` on
disconnect. If sending is asynchronous, return its promise from `send`
so result streaming waits for the transport.

Configure authorization and any connection context at the host's upgrade
boundary. Pass `security` and `trustedDocuments` as on the HTTP runner.
See [LLP 0016](../../llp/0016-runner.guide.md#websocket-adapter).
