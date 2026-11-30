# LLP 0015: Trusted documents and document identity

**Type:** Guide\
**Status:** Active\
**Systems:** Trusted documents, Document identity, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0006, LLP 0008, LLP 0009, LLP 0016

## Decisions (2026-11-27)

Use a host-supplied identifier for allowlisted exact query text. Ordinary
parse, validate and execute cache by document identity. The runner does
not derive trust from an AST fingerprint or a normalized print.

## Runner admission policy

The runner option is `trustedDocuments?: ReadonlyMap<string, string>`,
mapping host-supplied identifiers to exact GraphQL source. It is off by
default. An opted-in runner accepts one registered `documentId` and rejects
query text and unknown IDs. Text remains required for ordinary runners.

The runner snapshots registrations at construction, validates each document
under the profile required by its operations, and primes each operation
plan. A replacement schema requires constructing a new runner and therefore
fresh validation and planning. The ordinary immutable-schema contract also
applies to the opted-in runner.

IDs are case sensitive. A `sha256:` identifier must contain the lower-case
hexadecimal SHA-256 of the exact UTF-8 source. The Fetch runner awaits all
digest checks before serving any registered operation. A syntax or validation
failure throws during construction. A failed asynchronous digest check
prevents the registry from serving and produces a generic HTTP 500 for
otherwise valid requests. No internal hash is used for registration or cache
selection. Correctness determined admission and schema binding.

Digest verification starts at construction. The runner observes rejection
at that point and retains it for the Fetch request path to report.

The registration promise is retained after successful verification.

## Verification and completion

The [trusted-document tests](../packages/runner/test/trusted-documents.test.ts)
cover registration validity, SHA-256 verification, profile isolation and
HTTP admission. Run the trusted verification profile for registry changes.
