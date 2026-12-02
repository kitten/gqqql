# LLP 0003: Package architecture

**Type:** Explainer\
**Status:** Active\
**Systems:** Packages, API\
**Related:** LLP 0000, LLP 0001, LLP 0006, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0011, LLP 0015, LLP 0016

## Packages

Library workspaces use the private `@gqqql/` scope.

| Package | Owns | Spec |
|---|---|---|
| `@gqqql/ast` | gqqql AST node types (graphql-query-rs principles, see [AST shape](#ast-shape)), numeric kind tags, operation kinds, node guards. No runtime dependencies. | §2, §3 (node shapes) |
| `@gqqql/errors` | Plain error records (message, a source offset for parser errors only, path, schema coordinate, extensions) collected in contexts and returned as data; conversion to the response error shape. No `Error` subclass; `GraphQLError` exists only in the shim. | §7.1.6 |
| `@gqqql/query-parser` | Lexer and parser for executable documents, values and types; schema coordinate parsing. | §2, §2.14, Appendix C |
| `@gqqql/schema-parser` | Parser for type system and type system extension documents. | §3, §3.1, Appendix C |
| `@gqqql/printer` | Printing executable and type system ASTs; string and block string printing. | §2.10.4 |
| `@gqqql/visitor` | Control-flow visitors (`Next`/`Skip`/`Break`, no replacement returns), composed visitors, folders for transforms, paths (graphql-query-rs `visit`). | — |
| `@gqqql/schema` | Schema model, builders (SDL AST, config, introspection result), schema validation, introspection data, schema pointer, coordinate resolution, schema printing. | §3, §4, §2.14 |
| `@gqqql/validation` | Executable-document rules and a shared traversal. | §5 |
| `@gqqql/values` | Input coercion, variable and argument coercion, leaf result coercion, AST value conversion. | §3.5, §3.9–§3.12, §6.1.2, §6.4.1, §6.4.3 |
| `@gqqql/execution` | Request execution: operation selection, plans, breadth-first executor, mutations, subscriptions, error handling, result types and incremental payload types. | §6, §7, RFC #1110 |
| `@gqqql/runner` | Fetch and Node HTTP adapters, WebSocket and SSE transports, decoded operations, response encoders, parse and validation caches, and phase timings (LLP 0016). | HTTP §3–§5 |
| `@gqqql/runtime` | Host facade for binding one feature profile across the phases and transports (LLP 0017). | — |
| `@gqqql/graphql-js` | Compatibility layer for libraries that expect graphql-js, of lower priority than the runner. The only package with graphql-js shapes, exposed only where consumers need them (LLP 0011). | — |

Native result types live in execution. The runner owns the transport
encoders and exposes them through its response subpath for custom hosts.
Import `GraphQLResult`, `ExecutionResult`, `RequestError`, and
`IncrementalPayload` from `@gqqql/execution`. Import serialization, status,
media negotiation and streaming helpers from `@gqqql/runner/response`.

Private workspace packages: `verification` (graphql-tla adapter and TLA+
runner, LLP 0012) and `bench` (LLP 0013). There is no engine package: caches
belong to the runner or the host (decided; tie-breaker performance, with no
orchestration layer on the hot path).

Internal shapes follow graphql-query-rs, not graphql-js (LLP 0000). It is
vital that gqqql takes graphql-query-rs's principles to heart for
performance, rather than graphql-js's abstractions. No package except
`@gqqql/graphql-js` defines or accepts graphql-js shapes or utilities
(`DocumentNode` with `NameNode`s and `Location`s, `TypeInfo`,
`GraphQLSchema` classes, `GraphQLError`, `GraphQLResolveInfo`,
`buildClientSchema`, `getOperationAST`, `valueFromAST` and similar). Table:
[requirements](./0000-boundaries.explainer.md#internal-shapes-follow-graphql-query-rs).

## Dependency graph

```mermaid
graph BT
  execution --> ast
  execution --> errors
  execution --> schema
  execution --> validation
  execution --> values
  graphql-js --> ast
  graphql-js --> errors
  graphql-js --> execution
  graphql-js --> printer
  graphql-js --> query-parser
  graphql-js --> schema
  graphql-js --> schema-parser
  graphql-js --> validation
  graphql-js --> values
  graphql-js --> visitor
  printer --> ast
  query-parser --> ast
  query-parser --> errors
  runner --> ast
  runner --> errors
  runner --> execution
  runner --> query-parser
  runner --> schema
  runner --> validation
  runner --> values
  runtime --> ast
  runtime --> errors
  runtime --> execution
  runtime --> query-parser
  runtime --> runner
  runtime --> schema
  runtime --> schema-parser
  runtime --> validation
  schema --> ast
  schema --> errors
  schema --> query-parser
  schema --> printer
  schema-parser --> ast
  schema-parser --> query-parser
  validation --> ast
  validation --> errors
  validation --> printer
  validation --> schema
  validation --> values
  validation --> visitor
  values --> ast
  values --> errors
  values --> schema
  visitor --> ast
```

Arrows point to direct production dependencies in the manifests. Layers,
lowest first:
`ast`; `errors`; `query-parser`, `printer`, `visitor`; `schema-parser`;
`schema`; `values`; `validation`; `execution`; `runner`,
`graphql-js`; `runtime`. [The graph check](../scripts/check-graph.mjs) enforces
layer order across manifest dependency sections and checks that workspace
imports under package source trees are declared. Use the executor’s
`validate` request option to select validation, or pass a prevalidated
document (Spec §6.1.1). Incremental execution validates by default.

## Why this split

Tie-breakers: correctness and performance (LLP 0000). Neither decides the
package boundaries directly; they come from the two structural inputs below
and from keeping each spec chapter's implementation testable alone, which
serves correctness.

### Against envelop

envelop inspired the package structure only: a contract package with no
dependency on graphql (`@envelop/types`), a small core, and many
single-purpose packages ([envelop notes](../docs/support/references/envelop.md)).
Envelop is not a runtime concern for gqqql. Outside package structure it
matters only for shim compatibility, because yoga runs on it.

- `@gqqql/ast` plays the contract role: types and kind tags only, so every other
  package and third-party tool can depend on it without pulling in a parser.
- Parse, validate and execute are separate packages, each a plain function.
- There is no engine package, no hooks and no orchestration. Caches (parse,
  validation, plans) live in gqqql's runner (LLP 0016) or in the host, above
  the pure functions.
- The shim is one more package, not a mode of the core. Envelop's `useEngine`
  and its plugins see graphql-js shapes, so yoga uses the shim (LLP 0011).

#### Envelop units mapped to gqqql packages

The split matches envelop where envelop has a phase function (parse,
validate, execute, subscribe): each is one gqqql package and one plain
function. Where envelop has orchestration, context or per-request state,
gqqql deliberately has nothing; those concerns belong to the runner, the
host, or the shim's compatibility surface. Evidence:
[envelop notes](../docs/support/references/envelop.md#unit-mapping).

| envelop unit | gqqql | Decision |
|---|---|---|
| `@envelop/types` (contracts, no graphql dependency) | `@gqqql/ast` (AST types, kind tags); each phase package exports its own signature types | No separate types package |
| `@envelop/core` orchestrator, `envelop()` | None | No engine, hooks or orchestration |
| `useEngine` seam | `@gqqql/graphql-js` phase functions | Shim compatibility only |
| `onParse` / `afterParse` | `@gqqql/query-parser` `parse` | Phase function |
| `onValidate` / `afterValidate` | `@gqqql/validation` `validate(schema, doc, { rules })` | Phase function |
| `onContextBuilding` / `contextFactory` | Runner option; otherwise the host. `context` is an opaque `execute` argument | No context package |
| `onExecute` / `onExecuteDone` | `@gqqql/execution` `execute`, `executeIncrementally` | Phase function; envelop's result contract is met by the shim |
| `onSubscribe*` | `@gqqql/execution` `subscribe` | Phase function |
| `onSchemaChange`, `useSchema` | `@gqqql/schema` (immutable) | Resolver wrapping only through the shim's graphql-js objects; no `execute` middleware |
| `useMaskedErrors`, `usePayloadFormatter`, `useErrorHandler` | `@gqqql/errors`, `@gqqql/runner/response` | Policy is the runner's or the host's; envelop plugins work through the shim |
| `@envelop/instrumentation` | Runner phase callbacks; hosts wrap phase calls | Phase level only, no per-field hook |
| Parser reuse | Runner parse FIFO with validation stamps | Execution plans live for one execution or delivery |
| `usePersistedOperations`, `useAPQ` | Fetch runner trusted-document registry (LLP 0015) | Host IDs identify pre-registered exact query text |
| `@envelop/testing` | None; private test helpers only | No public testing package |

### Against graphql-query-rs

graphql-query-rs has modules `ast` (lexer, parser, printer), `schema`
(model, schema reference, introspection and SDL builders), `validate`
(context, rules), `visit` (visitor, composed visitor, folder, path) and `json`
([graphql-query notes](../docs/support/references/graphql-query.md#package-mapping-see-llp-0003)).

- `ast` splits into `ast`, `query-parser` and `printer`, because TS packages
  are the unit of reuse and many consumers need AST types or printing without
  parsing.
- `schema/sdl` becomes `schema-parser`: the brief names it, and the crate
  already keeps SDL parsing separate from the query parser.
- `schema` keeps the model, the schema reference (schema pointer) and the
  builders together, as the crate does; gqqql adds schema validation (§3) and
  introspection (§4), which a full implementation needs.
- `validate` becomes `validation`, `visit` becomes `visitor`, `json` becomes
  part of `values`.
- `values` and `execution` have no counterpart in the crate,
  which does not execute; they follow the spec's chapter boundaries (§6, §7)
  and graphql-breadth-js's executor structure.

## Public entry points

Agree public names and renames with the maintainer. Keep retired imports
removed. Before removing a package, check its supported consumers and the
package graph for dependencies on its exports. Remove redundant packages
whose exports have no supported consumer and whose work belongs in the
remaining layers.

Use runtime checks at JavaScript and untyped transport boundaries. On
typed internal paths, express the invariant in the types and remove
checks that duplicate it. Preserve observable checks for absent array
entries, external data and state that can change across calls.

The package manifests define supported imports. The
[runtime facade](../packages/runtime/src/index.ts) binds a feature profile
to parsing, schema construction, validation, execution and the runner.
Applications embedding individual phases can use their package exports.
Hosts can call the runner as a Fetch handler, pass it to the Node adapter,
or call its `runOperation` method. The runner also exports a WebSocket
adapter and response encoders (LLP 0016).
The shim's package export map defines its compatibility paths (LLP 0011).

## AST shape

Decided: the AST follows graphql-query-rs's `ast` module, not graphql-js
([graphql-query notes](../docs/support/references/graphql-query.md#principles-to-carry-into-typescript)):

- Treat the plain AST records and arrays returned by a parse as immutable. Each
  node kind has a fixed public shape, created once with all fields.
  Keep the standard executable document's sighting slot private. It is
  not an own property exposed to reflection or copying (LLP 0009).
- Kinds are small numeric tags; there is no string `Kind` enum.
- Names, aliases and type names are plain strings, not `NameNode` wrappers.
  Selections, arguments, directives and variable definitions are always
  present, using shared frozen empty arrays.
- Nodes carry no positions (Q38). The parser records offsets on syntax
  errors and replays value positions for custom-scalar validation errors
  when the request source is available. Native nodes carry no lexer or
  source objects.
- Keep dynamic planning and validation-rule indices within their execution
  and validation lifetimes. Reuse only the bounded structural plan for an
  eligible Document (LLP 0009).

Tie-breaker: performance. The shim offers lazy look-alike views of the AST
only where a consumer reads documents, and a full `DocumentNode` converter as
a separate opt-in export (LLP 0011). LLP 0013 covers shim benchmarks.

## Error records

Errors inside gqqql are plain records (message; a source offset for
syntax errors or explicit locations for source-backed custom literal errors;
path; the schema coordinate (Spec §2.14) of the
element involved, where there is one; extensions; and the cause for a thrown
resolver error). They are
collected in a context and returned as data, after graphql-query-rs's
`ValidationContext`. Formatting a syntax error computes its line and column
(LLP 0000). The shim provides `GraphQLError`. Tie-breaker: performance.

Other validation and execution errors omit `locations`. Spec §7.1.6 makes them
a SHOULD for errors tied to a point in the document, so this is a conscious,
maintainer-approved departure at SHOULD level (Q38, LLP 0000). A field
error keeps its response `path`, including when no schema coordinate
applies. In the response the coordinate is serialised as
`extensions.coordinate` only, with no top-level entry (decided 2026-11-27,
Q39). `responseErrorCause(error)` from `@gqqql/errors` reads the original
cause from the formatted error without adding it to the wire result.
