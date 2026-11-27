# LLP 0009: Values and execution

**Type:** Guide\
**Status:** Draft\
**Systems:** Values, Execution, Response\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0010, LLP 0012

## Intent and status

Draft. Deliver `@gqqql/values`, `@gqqql/execution` and `@gqqql/response`
(non-incremental part). Decided: the executor algorithm is graphql-breadth-js's
([breadth notes](../docs/support/references/graphql-breadth.md)). Other inputs: optional ideas
from graphql-jit that need no code generation
([graphql-jit notes](../docs/support/references/graphql-jit.md)).

## Scope

- Requests: operation selection, optional validation step, variable coercion
  (Spec §6.1, §6.1.1, §6.1.2).
- Query, mutation with serial root fields, subscription with source and
  response streams and unsubscribe (Spec §6.2.1–§6.2.3.3, §6.3.4).
- Field collection and collected-field execution (Spec §6.3.1–§6.3.3),
  meta-fields through the same plan path (RFC #1177 room).
- Argument coercion, value resolution, value completion, error handling
  (Spec §6.4.1–§6.4.4).
- Response format and ordered serialisation (Spec §7.1, §7.2). Errors in the
  response are plain records in the Spec §7.1.6 shape, not `GraphQLError`
  instances. They carry `path` (a MUST) and the field's schema coordinate
  (Spec §2.14), which the field plan already knows, serialised as
  `extensions.coordinate` (Q39); they carry no
  `locations` (Q38, LLP 0000). Meta-fields have no coordinate.

## Field plans

Planning runs once per (schema, document, operation) and is cached. A plan
holds, per selection per concrete type: response key, schema field, coerced
constant arguments and variable references, include/skip conditions,
child plans, and the nullable boundary used for error propagation.
Abstract selections are planned lazily per resolved concrete type.
Variable coercion compiles to a reusable coercion plan (data, not code).

## Executor

- Breadth-first: one execution record per selection per level holding all
  objects at that level; resolvers run once per record.
- Decided: native resolvers are batch resolvers per field plan,
  `(field, parents, context) => results[]`. A gqqql per-object form
  `(parent, args, context, field)` receives the field plan, not a graphql-js
  `GraphQLResolveInfo`. It is adapted with one shared settle cycle for
  promises it returns. graphql-js-style `(source, args, context, info)`
  resolvers and lazily built `info` objects exist only in the shim (LLP 0011),
  which adapts them onto the per-object form.
- Lazy queue drained synchronously for synchronous loaders; settled values
  continue without a microtask hop.
- Depth-first fast path when a level holds one object, if measurement shows
  it wins (LLP 0005).
- Paths built only when an error or a resolver asks for them.
- No `info` object in the native path; the field plan carries what a resolver
  needs. The shim builds `info` lazily from it.
- Mutation root fields run serially and stop as the spec allows.
- No `execute` middleware and no per-field instrumentation hook. Hosts and
  the runner wrap whole phases (LLP 0005).
- Abstract type resolution may be asynchronous.
- Error propagation is a strategy in the plan (RFC #1163 room). Decided: errors
  under an already-nulled position are always dropped (RFC #1184). There is
  no option to report them, and they are never collected. Tie-breaker:
  performance; graphql-tla accepts both behaviours.
- Abort: an `AbortSignal` per execution reaches resolvers; abandoned work under
  nulled positions is cancelled, not only discarded.

## Verification and completion

Kit `coerce` and `execution --strict` with zero failures; a gqqql model of the
breadth schedule refines graphql-tla's `GraphQLResponse.tla` over its fixtures
(LLP 0012); subscription overlap and unsubscribe model; benchmarks for every
LLP 0013 execution workload, including deep narrow trees.
