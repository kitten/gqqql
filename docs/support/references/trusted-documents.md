# Trusted documents, persisted documents and document identity

Reference snapshot 2026-11-27. The
[runner admission policy](../../../llp/0015-trusted-documents.guide.md#runner-admission-policy)
records gqqql's opt-in design. Nothing in the setup or early plans depends
on it.

## Maintainer's note (as relayed)

Trusted documents (persisted or allowlisted operations) are part of the
design for performance. Like graphql-jit usage in envelop/graphql-yoga, it is
slottable and/or on demand, opted into by the user, not mandatory. If document
identity must be determined, normalised printing is one route; the other is
fast-deriving a hash from the AST directly, skipping normalised printing.
Trusted documents and document hashing are a later goal, not an immediate
concern.

## What exists, and its status

| Source | Status on 2026-11-27 | What it says |
|---|---|---|
| graphql.org Learn, Security, "Trusted documents": https://graphql.org/learn/security/#trusted-documents | Published guidance, non-normative | An allowlist of operations; documents stored "with a unique ID—usually its hash"; clients send the ID; "Efforts are underway to standardize persisted documents as part of the GraphQL-over-HTTP specification". Not for public APIs. |
| GraphQL over HTTP Current Working Draft: https://http-spec.graphql.org/draft/ | Working draft | No persisted-documents section. One mention: HTTP §5.2 says a server may execute "persisted operations that were previously known to be valid" despite validation errors. |
| GraphQL over HTTP "Appendix A: Persisted Documents", PR https://github.com/graphql/graphql-over-http/pull/264 | **Open RFC PR, not merged** (created 2023-10-09, last updated 2026-07-22). Read at branch head [b47d9b3](https://github.com/graphql/graphql-over-http/blob/b47d9b32c1b1d90734a0a775bc6b620550864b7e/spec/Appendix%20A%20--%20Persisted%20Documents.md). | Defines _document identifier_ (prefixed `prefix:payload` or custom without `:`, RFC 3986 unreserved characters). The `sha256:` identifier is the lower-case hex SHA-256 of the document's **Source Text** in UTF-8; a service SHOULD support it. Whitespace changes give a different identifier on purpose ("even whitespace changes may change the location from which errors are raised"). Request parameter `documentId`; GET with canonical parameter order; mutations over GET get 405; an unknown identifier gives a well-formed response with a single error. Persisting is implementation-specific; servers can recompute the identifier from the document before storing. |
| Follow-ups: PR https://github.com/graphql/graphql-over-http/pull/296 (identifier syntax), PR https://github.com/graphql/graphql-over-http/pull/305 (URL approach), issue https://github.com/graphql/graphql-over-http/issues/392 ("Persisted documents by default?", opened 2026-04-29), issue https://github.com/graphql/graphql-over-http/issues/38 | All open | Discussion; nothing normative. |
| https://github.com/graphql/graphql-over-http/blob/main/rfcs/PersistedOperations.md | Historic | Says it is kept for history and points to the appendix. |

### Normalised (canonical) printing

**No GraphQL specification text, RFC or RFC PR defines normalised or
canonical document printing.** I checked:

- The September 2026 spec. Its only mention of canonical printing is
  negative: "there is no single canonical printed block string for a given
  value" (Spec §2.10.4, String Value).
- The RFC list and GitHub issue and PR search across the `graphql` org for
  "normalized printing", "canonical document" and "normalized document".
- The persisted-documents appendix, which hashes the exact source text and
  does not normalise.

The closest item is an open feature request in the graphql-js repository,
"canonicalize/normalize document utility",
https://github.com/graphql/graphql-js/issues/2342 (opened 2020-01-10). It is
cited only as evidence that no standard exists, not as a design input, per
the graphql-js rule. Web search also surfaced third-party normalisers
(Rust crates `graphql-normalize`, `graphql-documents`). They are
`UNVERIFIED` and not reviewed; each defines its own ordering rules.

The note "there was a spec/RFC for normalised printing" is therefore
`UNVERIFIED`. It may refer to the persisted-documents appendix, which defines
identity but deliberately without normalisation.

## Existing document-key hashing

urql core, read at `urql-graphql/urql@70626db`:

- [`phash`](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/hash.ts#L32-L37): djb2 over a
  string with an optional seed for progressive hashing; returns a 32-bit
  number (`HashValue`).
- [`stringifyDocument`](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/request.ts#L65-L91):
  for a string, `sanitizeDocument` strips comments and redundant line breaks
  outside string literals
  ([L31-L41](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/request.ts#L31-L41)). For an AST it
  calls graphql.web's `print`, then sanitises, and caches the result in a
  `Map` and in `loc.source.body`.
- [`hashDocument`](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/request.ts#L105-L120): uses
  `phash(documentId)` when the node carries a `documentId`; otherwise
  `phash` of the stringified document, seeded again with the operation name.
- [`keyDocument`](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/request.ts#L134-L151): attaches
  `__key` to the `DocumentNode` and interns documents by key, so equal keys
  share one AST. `createRequest` folds the variables' stringification into
  the key.
- The persisted exchange hashes SHA-256 over `stringifyDocument` output
  ([exchanges/persisted/src/sha256.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/persisted/src/sha256.ts)).

So urql's identity is "print (or sanitise), then hash the string". It does
not hash the AST directly.

graphcache keys on `operation.key` from urql core
([cacheExchange.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/cacheExchange.ts#L100-L110));
it has no hashing of its own.

graphql.web ([b0376b3](https://github.com/0no-co/graphql.web/tree/b0376b36f056a71f1fcdad3c26ee1bbcf299e40d)): no document hashing.

### AST-derived hashing (the maintainer's "fast deriving")

No reference input hashes the AST directly. The idea is to compute a key by
walking gqqql `Document` fields (kinds, names, values, nesting) into a running
hash, so printing to a string is skipped. It is unmeasured.

Hashing the token stream during parsing is a further alternative. No
evidence of it exists in the inputs, and it is not the maintainer's proposal.

## Envelop and yoga slots

At `graphql-hive/graphql-yoga@d450b6e`:

- There is no `useTrustedDocuments` plugin in envelop or yoga (searched).
- envelop [`usePersistedOperations`](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/plugins/persisted-operations/src/plugin.ts#L41-L90):
  in `onParse` it reads an operation id (`extractOperationId`, or a source
  string without `{`). It looks the id up in a store, then calls
  `setParsedDocument`; `onlyPersisted` rejects unknown documents.
- yoga [`usePersistedOperations`](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/plugins/persisted-operations/src/index.ts#L81-L194):
  `onParams` extracts the id. The default reads Apollo's
  `extensions.persistedQuery.sha256Hash`
  ([L12-L24](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/plugins/persisted-operations/src/index.ts#L12-L24));
  the appendix's `documentId` is not referenced. The options are
  `getPersistedOperation` and `allowArbitraryOperations`. With
  `skipDocumentValidation`, `onValidate` calls `setResult([])`.
- yoga [`useAPQ`](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/plugins/apq/src/index.ts#L84): automatic
  persisted queries with `hashSHA256`.
- The slot analogy is [graphql-jit](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/plugins/graphql-jit/src/index.ts#L121):
  an opt-in plugin that swaps the phase function (`setExecuteFn`). Persisted
  operations swap the parse result (`setParsedDocument`) and optionally skip
  validation.

## How gqqql uses these references

- An opt-in slot, never on the default path. gqqql's phase functions must
  already accept a pre-parsed, pre-validated document and a precomputed plan
  (`plan()`, LLP 0003), which is what these plugins rely on.
- Decided 2026-11-27 (LLP 0015): trust uses only the client- or
  store-provided identifier. A fast AST hash of at least 64 bits serves
  internal cache keys only, if benchmarks favour it. There is no
  normalised-print hash, and no normalised printing until a spec or RFC
  defines one.
