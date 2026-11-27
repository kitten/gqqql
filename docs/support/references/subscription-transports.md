# Subscription transports (for the runner, LLP 0016)

Snapshot 2026-11-27. Governs: LLP 0016 (deferred). Decided 2026-11-27: the
runner serves SSE first, in graphql-sse's distinct connections mode.
WebSocket with `graphql-transport-ws` is a later item, deferred and not
dropped. Single connection mode is not planned. Neither is part of the GraphQL spec or the
GraphQL over HTTP draft; the draft puts subscriptions out of scope (HTTP §1).

| Protocol | Source, read at | Facts |
|---|---|---|
| GraphQL over WebSocket (`graphql-ws`) | https://github.com/enisdenjo/graphql-ws/blob/98b3e23fc7e1734787bf0faf9e5c2557beb941b4/PROTOCOL.md | WebSocket sub-protocol `graphql-transport-ws`. Used by graphql-ws, which the shim's consumer list already includes ([compat-surface.md](../compat-surface.md)). |
| GraphQL over Server-Sent Events (`graphql-sse`) | https://github.com/enisdenjo/graphql-sse/blob/c798fa5a0f4a1c768ff035de03bf9075d668c361/PROTOCOL.md | Two modes: "Distinct connections mode" (one SSE response per operation, `next` and `complete` events) and "Single connection mode" (reservations, then operations over one stream). |

urql's `fetchSource.ts` parses `text/event-stream` responses with `data:`
events ([incremental-delivery.md](incremental-delivery.md)). That matches
distinct connections mode for a single operation. Single connection mode is
not exercised by urql's fetch path (`UNVERIFIED` beyond that file).
