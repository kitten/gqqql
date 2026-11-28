# POC milestone review triage

The first independent review used the clean baseline `f3f4d2c`.

## Local reproductions

| Finding | Disposition | Evidence |
|---|---|---|
| A WebSocket operation could execute before an asynchronous `connection_ack` send completed. | Fix. Track initialization and acknowledgement separately. Keep the provisional names. | On the baseline, a held acknowledgement send allowed one resolver call and emitted `next` then `complete` before the acknowledgement. The fixed runner rejects an early operation with 4401 and a repeated initialization with 4429. All 12 WebSocket tests pass. [Protocol](https://github.com/enisdenjo/graphql-ws/blob/98b3e23fc7e1734787bf0faf9e5c2557beb941b4/PROTOCOL.md#subscribe) · [Contract tests](../../packages/runner/test/websocket.test.ts) |

The WebSocket benchmark exercised built ESM entries on Node 22.23.5 over an
in-process asynchronous mock transport. Each lap includes opening a
connection, one acknowledgement, all responses and disposal. The sequence
was baseline/fix/fix/baseline, with four counted 300 ms laps and one warm-up
per process. Throughput is operations per second. The runtime bundles for
Fetch and Node HTTP matched byte for byte across both ESM and CommonJS.

| Operations per connection | Baseline median (range) | Fixed median (range) |
|---|---:|---:|
| 1 | 71,681 (69,960–74,033) | 72,822 (70,061–73,284) |
| 16 | 75,488 (72,195–78,309) | 76,714 (74,432–77,108) |

## Round 1

Claude Opus 5.5 reviewed the clean `f3f4d2c` checkout. Its probes covered
parser edge cases, schema rules absent from the pinned kit, coercion,
execution, the HTTP runner, and the shim. The reviewer used existing build
artifacts and left the checkout unchanged.

| Finding | Disposition | Evidence or reason |
|---|---|---|
| HTTP runner accepted both fallback resolver options without forwarding them. | Fix. Forward both to native execution and subscriptions. | Fetch and loopback Node tests compare query and SSE outputs with fallback and explicitly configured resolvers. [Runner tests](../../packages/runner/test/node.test.ts) |
| Default tests do not run the published specification examples. | Fix. Require the separate spec-example gate for conformance-sensitive changes and milestone verification. | The hash-checked fixture remains locally generated to preserve the MIT-only repository. [Contributor rules](../../AGENTS.md) · [Fixture instructions](../../verification/spec-examples/README.md) |
| Each WebSocket operation reparsed and revalidated its document, preventing plan reuse. | Fix. Bound caches to 256 sources per WebSocket handler and reuse validation results separately for standard and incremental documents. | The same source can select a subscription or an incremental query, with different validation results. [WebSocket tests](../../packages/runner/test/websocket.test.ts) |
| Requirements said there were no open questions. | Fix. Point to the current question list. | Q41 remains open. [Open questions](open-questions.md) |
| The RFC snapshot described suppression of errors below a nulled position as switchable. | Fix. Record the actual LLP 0009 decision in the snapshot. | [RFC snapshot](rfcs.md) · [Execution LLP](../../llp/0009-execution.guide.md) |
| The rejected JIT still shipped an empty workspace package, and a preliminary experiment distracted from the decision. | Fix. Remove the stub and archive the earlier measurement with the experiment evidence. | [JIT decision](../../llp/0014-optional-jit.guide.md) · [Experiment report](llp-0014-projection-completion.md) |
| Error formatting retains a cause in a WeakMap for shim consumers. | Reject removal. The association preserves original errors for shim masking and diagnostics. | Writes occur on the error path. Normal execution adds no cause tracking or source positions, and Q37–Q39 stay intact. [Errors](../../packages/errors/src/index.ts) · [Shim LLP](../../llp/0011-graphql-js-shim.guide.md) |

### Q41

The reviewer endorsed the separate `@gqqql/runner/websocket` entry, following
`@gqqql/runner/node`. It noted that `createNodeHandler` adapts an existing Fetch
handler, while `createWebSocketHandler` creates its own runner and returns a
socket attach function. The reviewer suggested either adapting an existing
runner or calling the dedicated factory `createWebSocketRunner`. Sharing
HTTP runner options or changing either public name is out of scope for these
fixes. The WebSocket implementation retains the provisional API pending Phil's
decision. [Q41](open-questions.md)
