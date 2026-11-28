# LLP 0011: graphql-js shim

**Type:** Guide\
**Status:** Active\
**Systems:** Shim, Compatibility\
**Related:** LLP 0000, LLP 0003, LLP 0009, LLP 0016

## Intent and status

Implemented after gqqql's runner (LLP 0016). `@gqqql/graphql-js` is a
compatibility layer. It exists only so that libraries using graphql-js today
can run on gqqql: graphql-yoga, envelop plugins and apollo-server first,
others as they are tried. It is the only package in which graphql-js is
read, and only for its compatibility surface: export names, signatures,
TypeScript types, class identity and observable object shapes
([compat surface](../docs/support/compat-surface.md)). gqqql's behaviour
inside the shim is gqqql's, not graphql-js's.

## Scope (decided)

- It need not be 1:1 with graphql-js. It provides the exports its target
  consumers import. First come the exports yoga, envelop and apollo-server
  use; another consumer's exports are added when that consumer is tried.
- It targets the graphql 17.1 API.
- Unimplemented exports are omitted, so an import of one fails at build
  time. There are no throwing stubs and no re-exports from a real `graphql`.
- graphql's directory layout is kept only for deep imports the target
  consumers use (envelop's fragment-arguments plugin imports
  `graphql/language/parser`). The export map follows graphql-web-lite's
  technique ([graphql-web-lite notes](../docs/support/references/graphql-web-lite.md)).
  Apollo's `graphql-tag` dependency reads `DocumentNode` through
  `graphql/language/ast`. The Envelop integration with Apollo Server 3 uses
  `execute` and `defaultFieldResolver` through `graphql/execution`.
- The [differences table](../packages/graphql-js/README.md#differences-from-graphqljs-171)
  is updated with changes to observable shim behaviour. Add a packed consumer
  probe when a change affects an end-to-end contract.
- The unbound shim translates GraphQL.js's fragment parser and incremental
  execution options. When wrapping a profile-bound schema, both module
  formats enforce its native policy (LLP 0017).
- It is installed by override (`graphql: npm:@gqqql/graphql-js@…`), so one
  `graphql` exists per process and `instanceof` checks hold.

## Shapes at the boundary (decided)

Everything below the shim uses gqqql's graphql-query-rs-derived shapes
(LLP 0000, LLP 0003). The shim exposes graphql-js shapes only where its
consumers need them, as lazy look-alike views over gqqql data. Where a
consumer does not look, there is no view.

- Schema: `GraphQLSchema` and type classes as views over the immutable gqqql
  schema. Resolver wrapping by consumers (envelop's `on-resolve`,
  `graphql-middleware`) happens on these graphql-js objects and is adapted
  onto execution; gqqql's own schema and `execute` stay free of middleware.
  The shim shares its built-in introspection type views across schemas.
  Yoga's default executor compares those views by identity when matching
  introspection fragments. On the native execution path, the shim registers
  resolvers for introspection fields when the document requests introspection.
  This lets Envelop's wrappers observe those fields through the same resolver
  interface as user-defined fields.
- Errors: `GraphQLError` views over error records. `locations` is set only
  for parser errors (from the recorded offset, computed when read) and is
  `undefined` otherwise, which `GraphQLError` already allows; yoga's and
  apollo-server's tracing plugins read it as `locations || []`. `nodes`,
  `source` and `positions` follow the same rule (Q38). The shim's `execute` and
  `subscribe` return results carrying `GraphQLError`s, which is the contract
  envelop's result-processing plugins (`useMaskedErrors`,
  `usePayloadFormatter`) rely on. Field failures with primitive causes
  carry an ordinary `Error` as `originalError` so Envelop can mask them.
  Request coercion errors identified by an input path carry
  `BAD_USER_INPUT` when no error code is set. This lets Apollo classify
  malformed input without source positions.
- Execution: `ExecutionArgs` map to a gqqql request. `contextValue` passes
  through untouched. graphql-js resolvers are adapted onto gqqql's per-object
  form, with `info` built from the field plan. The shim records concrete
  parent types alongside native response keys so `info.path` includes
  ancestors across deferred work and streamed list items. The shim processes
  subscription pulls in source order with a fresh path table for each
  event. It can also open the subscription source separately or execute
  one selected event so Envelop can provide a distinct context per event.
- AST: lazy look-alike views of gqqql documents only where a consumer reads
  them. A full gqqql-AST-to-`DocumentNode` converter (and back) is a
  separate, opt-in export for consumers that need real `DocumentNode`s.
  gqqql's AST has no positions, so views and the converter omit `loc`
  (graphql-js's `noLocation` shape). Re-parsing the source to fill `loc` is
  added only when a tested consumer needs it (decided 2026-11-27, Q37).
- Utilities in the consumers' surface (`buildClientSchema`, `getOperationAST`,
  `TypeInfo`, `valueFromAST` and others) are implemented here on top of
  gqqql, not in lower packages. GraphQL Tools' HTTP executor uses the shim's
  `stripIgnoredCharacters` to compact request documents before forwarding them.
  Apollo uses `separateOperations` for operation reporting and
  `isTypeDefinitionNode` to identify SDL type definitions.
  The shim's `validate` appends a truncation error when an additional
  validation issue would exceed `maxErrors`.

### Resolver routing by coordinate

Construct the route index lazily for each public schema. Cache the coordinate,
parent type, field map and output classification on first use of that
coordinate. Read the current field entry and resolver hook when its column
dispatches. Mercurius can install or replace hooks with `defineResolvers` on a
schema that has already served requests. This also lets an earlier column
install a resolver for a later one. A scalar field that starts a column as an
ordinary property read retains that route for the column. A resolver attached
mid-column takes effect at the next dispatch. An already adapted column reads
the current hook for each invocation.

Unadorned scalar properties use native property resolution with no field view.
Composite routes retain ancestor type information, and enum routes translate
internal values. Explicit shim resolvers, execution-level field resolvers and
requested introspection fields retain the shim adapter. Subscription source
resolution reads the current subscription hook. When an ordinary property
read returns a function, a private method adapter supplies shim arguments and
info after the single property read. This keeps the receiver and getter
behavior while leaving native property reads and explicit native resolver
calls outside the adapter. Correctness decides which fields need adaptation,
and performance decides the dispatch boundary.

Keep this routing for the scaled boundary. In the packed benchmark, it
more than doubled throughput on each 100-user workload. The selected
patch has a 2.6% throughput cost on the cached single-field control with
the same sampled p99. Keep the change for the wide requests. The shared
proxy-handler variant and the variant that delayed creating info readers
both increased the small-query cost in their paired runs.
[Measurements and reproduction](0013-benchmark-harness.guide.md#mercurius-resolver-boundary).

Mercurius uses its interpreter mode with the shim. Stock Mercurius with
GraphQL.js and JIT compilation enabled is a benchmark reference in LLP 0013.
The shim does not delegate execution to graphql-jit.

Conversion cost is benchmarked on its own (LLP 0013).

Compatibility adaptations stay in the shim. The core's design and
performance concessions, including Q37–Q39, govern the implementation.
The shim can reuse derived data by identity for immutable parser-owned
documents and native schemas. Plans that capture input coercion defaults
are reused only for specified scalars. Resolver dispatch continues to
read the current shim hooks. The response path index retains composite
ancestor types, with leaf paths built on demand and a separate scope per
subscription event. Resolver-info views share getter functions while
retaining their own enumerable metadata and per-field state. See the [performance measurements](../docs/support/shim-performance.md)
and LLP 0013 for paired comparisons and remaining costs. Keep shared
getter descriptors over per-instance object-literal getters. The latter
slowed packed direct execution and Yoga under matching outputs.
[Accessor trial](../docs/support/performance-continuation.md#resolver-info-object-literal-getters).

The built shim uses a shared CommonJS implementation behind the CommonJS
and ESM entries, including deep imports. This preserves class and rule
identity when a consumer process uses both loading modes. The declarations
share their class definitions across both formats and entry points as well.

The parser's token-driven entry handles mixed documents with experimental
fragment arguments and remains available to parser subclasses. Native SDL
parsing checks the contents of each token-delimited SDL production.
Conversion layouts preserve the public visitor property order, with
wrappers for names stored as strings on native nodes.

Editable conversion retains the common shape traversal. Indexed layout
iteration and reused list callbacks showed overlapping conversion results.
[Measurements](../docs/support/performance-continuation.md#editable-shim-conversion).

### Introspection routing

The resolver routing check walks only selections on a document identity
cache miss. It tests field names before descending into field and inline
fragment selection sets. It scans operation and fragment definitions in
document order, so fragment spreads need no resolution and cycles add no
work. Aliases and directives do not affect this syntactic check. The
check ends at the first matching field and caches either result.
Performance motivates restricting the traversal to the only edges that
can reach a matching field. This removes argument and directive traversal,
path tracking and visitor dispatch from the check. Cold late introspection
improved 46.2%. Warm shim cases had overlapping ranges.
[Introspection scan measures](../docs/support/breadth-trial-measurements.md#shim-introspection-scan).

## Verification and completion

Type tests show the shim's declarations accept code written against graphql's
types for the exports in scope. From a clean checkout, build and run the
packed compatibility gate in LLP 0013. Real Yoga, Envelop hosted in Yoga,
and Apollo HTTP requests verify queries, mutations, errors and masking,
introspection round trips, and subscriptions and incremental delivery on
transports that support them. The Envelop run uses `useEngine`,
`useMaskedErrors`, and `usePayloadFormatter`. The same gate verifies
GraphQL Tools schema assembly, graphql-http and Mercurius requests, and
completed graphql-ws and Mercurius subscriptions.

The consumer unit suites supply diagnostic evidence. Completion is based on
server behaviour, including the behaviours those suites surface, and the
recorded conversion benchmarks. Assertions about source locations, exact
diagnostic wording, and internal shapes can differ within Q37–Q39 and the
compatibility scope.

[Consumer suite results](../docs/support/llp-0013-compatibility.md) track the
remaining compatibility gaps. [The recorded Fetch and conversion
measurements](../docs/support/llp-0011-benchmarks.md) cover the built shim.
