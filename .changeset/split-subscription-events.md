---
"@gqqql/graphql-js": minor
"@gqqql/execution": patch
---

Expose `validateSubscriptionArgs`, `createSourceEventStream` and `executeSubscriptionEvent` in the GraphQL.js shim so servers can supply fresh loaders for each event. Reuse native subscription preparation across calls.
