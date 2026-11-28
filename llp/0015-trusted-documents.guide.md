# LLP 0015: Trusted documents and document identity

**Type:** Guide\
**Status:** Active\
**Systems:** Trusted documents, Document identity, Caching\
**Related:** LLP 0003, LLP 0005, LLP 0006, LLP 0008, LLP 0009, LLP 0014, LLP 0016

## Intent and status

Trusted documents (persisted or allowlisted operations) are part of
gqqql's performance design. They are
an opt-in, slottable feature, used on demand, like graphql-jit in
envelop/yoga (LLP 0014): users choose it, and it is never mandatory.

Work starts only after LLP 0006, 0008, 0009 and 0013 have results. No other
LLP depends on this one. LLP 0001 through LLP 0014 must not wait on it,
import it or assume a document identity.

Evidence and status of the external work:
[trusted documents notes](../docs/support/references/trusted-documents.md).
Its former open questions (Q28–Q33) were decided on 2026-11-27 and are
recorded under "Decisions" below.

## What exists today

- Persisted documents are standardised only as an open RFC appendix to
  GraphQL over HTTP, not in the draft itself. That appendix's `sha256:`
  identifier hashes the document's exact source text, so identity changes
  with whitespace. HTTP §5.2 lets a server execute persisted operations
  known to be valid.
- No spec or RFC defines normalised (canonical) printing.
- urql derives its document key by printing or sanitising the document and
  then hashing the string. No reference input hashes the AST directly.

## Decisions (2026-11-27)

- Opt-in slot only. The default `parse`, `validate`, `execute` and `plan`
  stay unchanged and never compute a document identity.
- Trust (Q28): a document is trusted only by an identifier the client or
  store supplies, for example the persisted-documents appendix's `sha256:`
  over the source text. gqqql never derives trust from its own hash.
- Internal cache keys (Q28): a hash derived directly from the AST, skipping
  printing, is used only if LLP 0013 shows it beats print-then-hash. There is
  no hash of a normalised print.
- Default caches (Q29) key on the `Document` object (`WeakMap`) and never
  compute an identity. A cache keyed on document identity exists only inside
  this opt-in slot.
- Normalised printing (Q30): none, until a spec or RFC defines one.
- Where the slot lives (Q31): in gqqql's runner (LLP 0016) and in other
  hosts. gqqql exposes pre-parsed, pre-validated entry points: a parsed
  document plus a cached validation result and plan, which LLP 0003 already
  provides. A `@gqqql/trusted-documents` package is added only if hosts need
  shared registration logic. There is no engine package (LLP 0003).
- Validation (Q32): a trusted document is parsed, validated and planned once
  at registration against the current schema, and re-validated when the
  schema changes. Per-request validation is then skipped (HTTP §5.2).
  Skipping validation on trust alone, without registration-time validation,
  is rejected.
- AST hash width (Q33): the internal hash is at least 64 bits wide, with no
  structural-equality check on a match. It is a cache key only and never a
  trust decision (Q28). A collision would give a wrong cache hit, reusing
  another registered document's cached validation result or plan. The
  maintainer accepts that risk in exchange for skipping the comparison.
  This is a deliberate exception to "correctness first" for this opt-in
  slot. With 64 bits, a collision among n documents has probability of
  roughly n²/2⁶⁵.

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

Retain the registration promise after successful digest verification.
Clearing it for warm requests did not show a speedup.
[Measurements](../docs/support/performance-continuation.md#sha-256-registration-barrier).

## Identity benchmark

The measured 64-bit AST walker trailed both print-and-hash controls on all
four fixtures. The results do not justify adopting that walker under Q28.
See the [identity measurements](../docs/support/llp-0015-identity-benchmarks.md).

## Verification and completion

- Results are identical with and without the slot on the graphql-tla kit
  (the accepted collision risk of Q33 aside).
- Benchmarks under LLP 0013 record the gain on repeated operations, and the
  cost of identity derivation (AST hash versus print-then-hash).

The [repeated request results](../docs/support/llp-0015-identity-benchmarks.md#repeated-http-requests)
record the cost of registration and compare repeated requests against both
ordinary cache settings. `pnpm run verify:trusted` runs the pinned kit in
strict mode through the opted-in runner and compares results against the
ordinary reports. The registration tests cover rejected requests and documents.
