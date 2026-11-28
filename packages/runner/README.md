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
  incremental: true,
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
metadata. Send POST bodies as UTF-8 `application/json`. Ordinary responses
negotiate `application/graphql-response+json` and `application/json`.
Subscriptions require an explicit `Accept: text/event-stream` and use the
distinct-connections protocol. Enable `incremental` to support
`multipart/mixed` and `text/event-stream` for incremental query results.

The handler takes execution options such as `root`, `resolvers`,
`batchResolvers`, `abstractResolvers`, `subscribeResolvers` and `scalars`.
The `context(request)` factory runs for each request that reaches execution.
Supply custom `parseCache` or `validationCache` maps, or pass `false` for
either. Use `onPhase(phase, durationMs)` for parse, validation, planning,
execution and serialization timings. For streaming responses the execution
and serialization measurements cover setup and the initial incremental
result, while later payloads follow consumer demand.

Hosts control routing, authentication, request limits and network timeouts.
See [LLP 0016](../../llp/0016-runner.guide.md).

## Trusted documents

Pass `trustedDocuments` as a map from host-supplied IDs to GraphQL source to
enable the allowlist. Send `documentId` instead of `query` on GET or POST.
An opted-in handler rejects query text and unknown IDs. It validates and
plans the snapshot before serving, including exact UTF-8 digest verification
for `sha256:` IDs. Create a new handler when replacing the schema or registry.
See [LLP 0015](../../llp/0015-trusted-documents.guide.md).
