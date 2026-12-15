---
"@gqqql/errors": patch
"@gqqql/execution": patch
"@gqqql/runtime": patch
---

Rename runner `validationRules` to `additionalRules` and the `serialise` phase
to `serialize`. Replace `encodeEventStream` with `encodeIncrementalEventStream`
for incremental payloads and `encodeSubscriptionEventStream` for subscriptions.

Require context when its type excludes `undefined`. Add WebSocket initialization
and phase hooks, host-managed parse caches, trusted-document readiness and
HTTP/2 handler types. Allow zero to disable deadlines or forbid aliases,
directives and field re-entry.

Format context failures as GraphQL errors, support explicit extensions in
`markSafeError` and keep abort reasons private. Infer nullable missing rows in
`orderResults` and diagnose returned errors in development.
