# LLP 0016: gqqql runner

**Type:** Guide\
**Status:** Deferred\
**Systems:** Runner, HTTP, Subscriptions, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0009, LLP 0010, LLP 0011, LLP 0015

## Intent and status

Deferred until `@gqqql/execution` and the `@gqqql/response` helpers work
(LLP 0009). `@gqqql/runner` (placeholder name) is gqqql's own counterpart to
graphql-yoga: a GraphQL runner and middleware that uses gqqql's packages
directly, without the shim or graphql-js shapes, for the highest
performance. It is prioritised over the shim. When both are pending, the
runner comes first; the shim is a compatibility layer for existing
libraries (LLP 0011).

## Shape

- The core takes a Fetch API `Request` and returns a `Response`, so it runs
  wherever those exist. Thin adapters connect Node's `http` server, and any
  other host that lacks Fetch-style handlers, to the core. Library code uses
  no Node-only APIs outside those adapters.
- No plugin system and no hook orchestration. Configuration is plain options:
  schema, context factory, caches, instrumentation callbacks, flags.

## Scope

- GraphQL over HTTP: GET and POST (HTTP §4.3, §4.4), media types and `Accept`
  negotiation (HTTP §3.1, §4.2, §5.1), and status codes (HTTP §5.4) through
  the `@gqqql/response` helpers. Mutations over GET get 405.
- A parse cache that uses the source string itself as the `Map` key, so no
  identity is computed. Validation and plan caches are keyed on the parsed
  `Document` object (`WeakMap`) and the schema (LLP 0005, LLP 0009,
  LLP 0015). Document identity for trusted
  documents stays with LLP 0015.
- Incremental delivery behind its flag (LLP 0010), using the response
  encoders. The status code comes from the initial result.
- Instrumentation at phase level only: parse, validate, plan, execute and
  serialise. There is no per-field hook (LLP 0005).
- Subscriptions over SSE first: graphql-sse's distinct connections mode, one
  SSE response per operation with `next` and `complete` events (decided
  2026-11-27, formerly Q36). The core yields event streams. Evidence:
  [transport notes](../docs/support/references/subscription-transports.md).
- Later: WebSocket with graphql-ws's `graphql-transport-ws` sub-protocol. The
  upgrade happens in the adapter layer. It is deferred, not dropped.

## Not in scope

A plugin system, routing beyond the GraphQL endpoint, federation, and
graphql-js compatibility. Hosts that need graphql-js plugins use yoga with
the shim.

## Verification and completion

- HTTP behaviour is tested against every MUST and SHOULD in the GraphQL over
  HTTP draft ([HTTP index](../docs/support/http-spec-sections.md)).
- Test `packages/runner/test/urql-fetch-source.test.ts` (vitest) sends
  operations through urql's `makeFetchSource` (exported from
  `@urql/core/internal`) against the runner's Fetch API handler. It checks
  that urql reads every `multipart/mixed` incremental payload and every
  `text/event-stream` subscription event (distinct connections mode) the
  runner sends, and that the results urql assembles equal the runner's
  results.
- LLP 0013 end-to-end benchmarks compare the runner with yoga + graphql-js
  and with yoga + the shim.
