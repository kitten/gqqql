# Implemented proposal references

Snapshot provenance: the [RFC index](https://rfcs.graphql.org/rfcs/) was read
2026-11-27. The normative published baseline is [September 2026](https://spec.graphql.org/September2026/);
these proposal references are separate from that edition. Feature defaults and
scope are in [LLP 0000](../../llp/0000-boundaries.explainer.md#spec-tracking)
and [LLP 0017](../../llp/0017-feature-profiles.guide.md).

## Fragment arguments

[#1081 at a2ae060](https://github.com/graphql/graphql-spec/pull/1081/commits/a2ae06090dcbd2aafca725b01e36a96af9c8b56f)
and the [oracle reading at 638d3f9](https://github.com/JoviDeCroock/graphql-tla/blob/638d3f9cd6455aaa3a9981ea465a3b062fb95302/docs/fragment-arguments.md)
are the pinned proposal inputs. The November 28 revisions cover scope-aware
merging and collection-time coercion errors. #1081 supersedes #1010;
[LLP 0017](../../llp/0017-feature-profiles.guide.md#fragment-argument-semantics)
records the implemented binding, validation and collection semantics.

## Incremental delivery

[#1110's July 2026 head](https://github.com/robrichard/graphql-spec/tree/045e19363c2b55f127960bd3b5e8072a15b29aec/spec)
uses non-null `if`/`initialCount` with defaults `true`/`0`, and unique literal
labels. Its nested-subscription explanation allows disableable directives,
but the formal condition disagrees on literal `false`.
[LLP 0010](../../llp/0010-incremental-delivery.guide.md#execution-and-validation-decisions)
records the chosen explanatory reading and indexed stream-item placement.
The [urql merger at 70626db](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/result.ts)
would merge a patch with no numeric suffix from index zero; explicit `subPath`
indices preserve append placement. The pinned `@urql/core@6.0.3` source is
byte-identical for `fetchSource.ts`/`result.ts` at that pin and its
[attested build commit](https://registry.npmjs.org/-/npm/v1/attestations/@urql%2fcore@6.0.3).

## GraphQL over HTTP and related

The [HTTP draft](https://http-spec.graphql.org/draft/) covers ordinary HTTP,
not subscriptions or incremental payload formats. Its section index and
endpoint conformance evidence are [here](http-spec-sections.md).

- [Incremental Delivery over HTTP](https://github.com/graphql/graphql-over-http/blob/main/rfcs/IncrementalDelivery.md): multipart framing.
- [GraphQL over SSE](https://github.com/graphql/graphql-over-http/blob/main/rfcs/GraphQLOverSSE.md): SSE framing.
- [Defer/Stream payload format](https://github.com/graphql/graphql-wg/blob/main/rfcs/DeferStream.md).
- [graphql-sse protocol at c798fa5](https://github.com/enisdenjo/graphql-sse/blob/c798fa5a0f4a1c768ff035de03bf9075d668c361/PROTOCOL.md): distinct connections use one response per operation with `next`/`complete` events.
- [graphql-ws protocol at 98b3e23](https://github.com/enisdenjo/graphql-ws/blob/98b3e23fc7e1734787bf0faf9e5c2557beb941b4/PROTOCOL.md): `graphql-transport-ws`.
- [Persisted-documents appendix](requirements.md#document-identifiers): unmerged proposal source for exact-text IDs.

OneOf is published in [Spec §3.10.1](https://spec.graphql.org/September2026/#sec-OneOf-Input-Objects),
[§3.13.5](https://spec.graphql.org/September2026/#sec--oneOf) and
[§4.2.2](https://spec.graphql.org/September2026/#sec-The-__Type-Type), not an
experimental addition. Other proposal status snapshots are omitted; active
LLPs record each implemented reading or rejection.
