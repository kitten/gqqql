# LLP 0015: Trusted documents and document identity

**Type:** Guide\
**Status:** Active\
**Systems:** Trusted documents, Document identity, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0006, LLP 0008, LLP 0009, LLP 0016, LLP 0018

## Decisions (2026-11-27)

Use a host-supplied identifier for allowlisted exact query text. Parsing and
validation reuse follows LLP 0016; request/delivery-local planning and eligible
bounded structural-plan reuse follow LLP 0009.

## Runner admission policy

The runner option is `trustedDocuments?: ReadonlyMap<string, string>`,
mapping host-supplied identifiers to exact GraphQL source. It is off by
default. An opted-in runner accepts one registered `documentId` and rejects
query text and unknown IDs across HTTP, decoded calls and WebSocket.
The registry admits schema introspection under `manifest` mode. Use
`deny` to exclude schema introspection from the registry (LLP 0018).

The runner snapshots registrations at construction. Register
nonempty string IDs mapped to documents with at least one operation. It
runs standard checks, configured visitors and constant scalar checks together
once for each schema profile its operations require. Subscriptions use the
ordinary profile even when queries and mutations enable incremental delivery.
The profile-bound parser and full validation establish plannability for every
operation before admission. They enforce the grammar, unambiguous operation
selection and existence of each root using the same root lookup as execution.
Never replay registration callbacks when serving an ID, including after
a FIFO eviction. Release literal coercions after admission. A caller parse
cache cannot supply the AST for an admitted source. Create a fresh runner
with the registrations after replacing the schema.

By default, release registration ASTs and plan on demand. With
`prepareTrustedQueries: true`, try to prepare each validated single-query
document in registration order. Skip delivery directives, fragment arguments,
additional rules and disabled caching. Keep successful recipes on their
parser roots in the runner FIFO (LLP 0009, LLP 0016). Charge each distinct
source once. Skip entries that would require eviction during startup.
Requests can evict prepared entries normally and plan them again on demand.
Preparation never runs resolvers or changes the digest readiness gate.

IDs are case sensitive. A `sha256:` identifier must contain the lower-case
hexadecimal SHA-256 of the exact UTF-8 source. Every transport awaits all
digest checks before serving any registered operation. A syntax or validation
failure throws during construction. A failed asynchronous digest check
prevents the registry from serving. HTTP requests that reach the registry
receive a generic 500 and decoded calls reject. Expose the digest promise as `runner.ready` so startup
can await verification and inspect failures. It resolves immediately when
there are no digests. Stop awaiting it on requests after successful verification. A failed check blocks the registry for its lifetime.

## Verification and completion

The [trusted-document tests](../packages/runtime/src/__tests__/trusted-documents.test.ts)
cover registration validity, SHA-256 verification, profile isolation and
HTTP admission. Run the trusted verification profile for registry changes.
