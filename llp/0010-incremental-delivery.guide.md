# LLP 0010: Incremental delivery

**Type:** Guide\
**Status:** Draft\
**Systems:** Execution, Response, Transport\
**Related:** LLP 0004, LLP 0009, LLP 0012

## Intent and status

Draft. Add `@defer` and `@stream` per RFC #1110 behind a flag, and response
encoders for the wire formats clients consume. They are a large addition, so
they stay flagged even though gqqql tracks the working draft (LLP 0000).
Neither the draft nor the September 2026 edition defines these directives
(Spec §3.13), so with the flag off gqqql behaves exactly per the draft. Evidence:
[incremental delivery notes](../docs/support/references/incremental-delivery.md),
[RFC snapshot](../docs/support/rfcs.md),
[GraphQL over HTTP index](../docs/support/http-spec-sections.md). LLPs cite that
draft as `HTTP §N.N`.

## Scope

- Directive definitions and validation rules for `@defer`/`@stream` labels and
  operation types, added only when the option is on.
- Execution: deferred fragments and streamed lists as plan units; early or
  late execution; inlining allowed.
- Payloads: decided, the current draft format only (no older `path` +
  `data`/`items` format), behind the flag: initial result, then payloads with `pending`, `incremental`
  (`id`, `subPath`, `data` or `items`, `errors`), `completed` (`id`,
  `errors`), `hasNext`, `extensions`.
- Encoders in `@gqqql/response`: `application/graphql-response+json` for
  single results (HTTP §3.1, §5.1), and, experimental, `multipart/mixed` with
  boundary framing and `text/event-stream` with `data:` events, matching what
  urql's `fetchSource.ts` parses. The GraphQL over HTTP draft does not define
  either streaming format and warns that undescribed formats may conflict with
  future versions (HTTP §6.3); they follow the separate RFC documents listed in
  the [RFC snapshot](../docs/support/rfcs.md#graphql-over-http-and-related).
- Decided: `httpStatus` computes a streamed response's status code from the
  initial result under HTTP §5.4. What else to send is the host's decision,
  or the runner's (LLP 0016).
- Cancellation: stopping the stream calls `return()` on source iterators and
  aborts pending work.

The response API exports a flat `IncrementalPayload` union. Its initial
payload combines a `GraphQLResult` with `pending` and `hasNext: true`.
Subsequent payloads carry `hasNext` and optional `pending`, `incremental`,
`completed`, and `extensions` fields. `encodeMultipart` includes the next
boundary delimiter in each emitted part so clients can decode it immediately,
even while the next payload is pending. `encodeEventStream` emits UTF-8
`data:` events and also accepts streams of ordinary GraphQL results.
Hosts set the content type and use the same boundary as the multipart
encoder (default `-`).

## Verification and completion

graphql-tla's `@defer` and `@stream` properties hold for gqqql (through the kit
where it reaches, otherwise as gqqql models reusing their property
statements); gqqql models extend to nested and multiple deferred fragments and
streams under nulled parents (LLP 0012); urql's client parses gqqql's encoder
output in an [integration test](../packages/response/test/urql-fetch-source.test.ts).
