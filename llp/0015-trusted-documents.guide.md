# LLP 0015: Trusted documents and document identity

**Type:** Guide\
**Status:** Active\
**Systems:** Trusted documents, Document identity, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0006, LLP 0008, LLP 0009, LLP 0016

## Decisions (2026-11-27)

Use a host-supplied identifier for allowlisted exact query text. Ordinary
Fetch requests cache parses by exact source and effective profile,
and validation by schema, parsed document, and mode. The
executor caches plans by schema, document, and operation identity.

## Runner admission policy

The runner option is `trustedDocuments?: ReadonlyMap<string, string>`,
mapping host-supplied identifiers to exact GraphQL source. It is off by
default. An opted-in runner accepts one registered `documentId` and rejects
query text and unknown IDs. Text remains required for ordinary runners.

The runner snapshots registrations at construction. Register
nonempty string IDs mapped to documents with at least one operation. It
validates each document against the profiles and policy its operations
require and primes each operation plan. Create a fresh runner with the registrations
after replacing the schema.

IDs are case sensitive. A `sha256:` identifier must contain the lower-case
hexadecimal SHA-256 of the exact UTF-8 source. Fetch, Node, and decoded calls await all
digest checks before serving any registered operation. A syntax or validation
failure throws during construction. A failed asynchronous digest check
prevents the registry from serving. HTTP requests that reach the registry
receive a generic 500 and decoded calls reject. The runner retains the readiness promise
when there are digest IDs. Correctness determines admission and schema binding.

## Verification and completion

The [trusted-document tests](../packages/runner/test/trusted-documents.test.ts)
cover registration validity, SHA-256 verification, profile isolation and
HTTP admission. Run the trusted verification profile for registry changes.
