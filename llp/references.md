# Normative sources and verification pointers

## Repository references

The root [manifest](../package.json), [verification manifest](../verification/package.json)
and [lockfile](../pnpm-lock.yaml) pin the oracle and toolchain inputs.
Library and compatibility dependencies are declared by their owning workspaces.
The [package index](../packages/README.md) routes implemented contracts to LLPs.

## Oracle references

The installed `@0no-co/graphql-tla` package supplies the conformance protocol,
vectors and bounded scenario models. The adapter and report acceptance contract
is in [LLP 0022](0022-gqqql-verification.guide.md); commands are in
[verification/README.md](../verification/README.md). Oracle comparisons with
GraphQL.js are not independently authored specification expectations.

[TanStack Oracles](0004-conformance-and-verification.explainer.md#tanstack-oracles)
checks checkpoint reach and test sensitivity to mutations in the
[generated bounds suite](../verification/README.md#run-generated-bounds).

## Document identifiers

[LLP 0015](0015-trusted-documents.guide.md) defines the implemented registry:
`documentId` and `sha256:` identify exact UTF-8 source text, including whitespace.
This is not canonical printing or an AST hash.

## Publishing tooling

The [release workflow](../.github/workflows/release.yml) and
[setup guide](0001-project-setup.guide.md#release-workflows) define versioning,
publication, the `npm-stable` and `npm-canary` GitHub environments,
trusted-publisher configuration and provenance for this repository.

## GraphQL section index

`Spec §N.N` identifies a section in the [September 2026 edition](https://spec.graphql.org/September2026/).
The [working draft](https://spec.graphql.org/draft/) is the tracked normative target.
Use the edition's table of contents for section titles and anchors; the
[published-example recipe](../verification/spec-examples/README.md) pins its HTML
and independently derived inventory. Feature defaults and proposal admission
are defined in [LLP 0000](0000-boundaries.explainer.md#spec-tracking).

## HTTP section index

`HTTP §N.N` denotes the GraphQL-over-HTTP draft section numbering used by the
implemented [runner contract](0016-runner.guide.md). Ordinary HTTP handling,
subscriptions and incremental delivery are separate contracts; an ordinary
HTTP verdict does not establish streaming conformance.

### Body framing

The [runner admission rules](0018-runner-security.guide.md#adapter) distinguish
HTTP framing from Fetch body streams and define the required byte checks.

### Endpoint conformance checklist

The [Fetch tests](../packages/runtime/src/__tests__/runner.http.test.ts) exercise media negotiation,
parameter validation, method/status behavior, framing and errors.
[Wire tests](../packages/runtime/src/__tests__/node.http-wire.test.ts) exercise the mounted Node
endpoint over loopback. [HTTP validation tests](../verification/__tests__/http-validation.test.mjs)
exercise validation rule families using pinned negative vectors.
The [runner guide](0016-runner.guide.md) and
[security guide](0018-runner-security.guide.md) own the supported scope and limits.

## Implemented proposals

The published edition is the baseline. The following experimental readings have
separate feature profiles; their implemented semantics, not historical proposal
status snapshots, govern the current code.

### Fragment arguments

[LLP 0017](0017-feature-profiles.guide.md#fragment-argument-semantics) defines
binding, validation and collection semantics. The pinned oracle supplies the
proposal vectors; its findings remain separately graded under
[LLP 0022](0022-gqqql-verification.guide.md).

### Incremental delivery

[LLP 0010](0010-incremental-delivery.guide.md#execution-and-validation-decisions)
defines directive defaults, labels, subscription restrictions and indexed
stream-item placement. The feature remains opt-in. The
[consumer tests](../packages/runtime/src/__tests__/response.test.ts) check encoded
results independently of the executor's payload construction.

### GraphQL over HTTP and related

[LLP 0010](0010-incremental-delivery.guide.md) defines multipart and SSE payload
encoding. [LLP 0016](0016-runner.guide.md) defines ordinary HTTP and WebSocket
transport behavior. [LLP 0015](0015-trusted-documents.guide.md) defines exact-text
document identifiers. These contracts remain independently exercised by their
own tests rather than inferred from one transport's conformance.

## Shim compatibility evidence

The [shim README](../packages/graphql-js/README.md) lists supported exports,
import paths and observable differences. [LLP 0011](0011-graphql-js-shim.guide.md)
governs compatibility. Maintained consumer probes live in
[bench/compat](../bench/compat/); native Fetch, Node, SSE and WebSocket contract
tests live in [packages/runtime/src/__tests__](../packages/runtime/src/__tests__/).
