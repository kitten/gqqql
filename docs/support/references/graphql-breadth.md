# graphql-breadth-js

Source: https://github.com/gmac/graphql-breadth-js, read at `5e6dd02`
(2026-06-29). npm `graphql-breadth@0.1.0`. Role for gqqql: the execution
algorithm. Based on Shopify's Cardinal engine
(https://shopify.engineering/faster-breadth-first-graphql-execution).

## Algorithm

Breadth-first: every object at a given depth resolves the same field together,
so per-field overhead is paid once per selection per level, and lazy loads
batch with one promise per selection instead of one per field instance. It
still drills eagerly into nested selections, so it blocks no more than
depth-first execution with DataLoader ([README.md](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/README.md)).

Pieces in [src/executor/](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor):

| File | Role |
|---|---|
| [executor.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/executor.ts) | `Executor.build(options)`; `execQueue: ExecutionScope[]`, `lazyQueue: ExecutionField[]`, `loaderCache: Map<LoaderCtor, Map<argsKey, LazyLoader>>` (no-args case skips stringify), `invalidatedResults`, `abstractResultTypes`. |
| [execution_planner.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/execution_planner.ts) | Builds the execution tree per concrete type and runs a **bottom-up planning pass** (`plan()` on every field resolver, children first, so they can annotate ancestors via `attributes` maps). Abstract branches are planned lazily once resolved to concrete types. |
| [execution_scope.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/execution_scope.ts) | One scope per (level, concrete type); holds the objects; `abort()`. |
| [execution_field.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/execution_field.ts) | One long-lived `ExecutionField` per selection per level; `objects`, `arguments`, `mapObjects`, `resolveAll`, `lazy()`. |
| [execution_promise.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/execution_promise.ts) | `ExecutionPromise`: synchronous coordination primitive with Promise's interface; `.then` on settled dispatches synchronously, state inspectable, a registry of pending promises; stable observer shape for one V8 hidden class. |
| [path_formatter.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/path_formatter.ts) | Builds spec-compliant response paths lazily, only when asked. |
| [error_result_formatter.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/executor/error_result_formatter.ts) | Null propagation and error placement after the fact. |
| [../lazy_loader.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/lazy_loader.ts) | `LazyLoader` with `map` and `async` flags, `perform(keys)` / `performAsync(keys)`; synchronous loaders drain without yielding to the microtask queue. |
| [../interpreter.ts](https://github.com/gmac/graphql-breadth-js/blob/5e6dd028575c0b0f0dbcd7da77fc31a513998f21/src/interpreter.ts) | `interpretSchema(schema, overrides)`: wraps per-object `(source, args, context, info)` resolvers so existing schemas run unchanged; native Promises from those are awaited together as one loader cycle (`InterpretedPromiseLoader`). |

Resolver contract: a field resolver receives all objects and returns a result
array with the same cardinality (mismatch is a programming error).
`ExecutionError` thrown inside `mapObjects` fails one object; outside it, the
field on all objects. `__type__` resolver for abstract types, falling back to
`__typename`.

## Measured by its author (M2 Air, Node 22; not reproduced here)

Faster from breadth ≥ 10 (≈2–2.5× at 100+; 5.18× for 10k lazy fields); slower
on deep narrow trees (graphql-js ≈2× faster at depth 1–18, ~15 µs vs ~30 µs);
less GC in every shape (up to 119× for 10k DataLoader leaves).

## Limits (its own README)

Experimental; built on graphql-js for parsing, type system and input coercion;
no subscriptions, `@defer` or `@stream`; lazy `resolveType`/`isTypeOf`
returning a Promise throws `ImplementationError`; `info.path` is reconstructed
on demand ("slow and precise"), `info.schemaPath` is the cheap alternative;
interpreted resolvers "may produce different results for situations designed
around a depth-based execution flow".

## What gqqql takes / changes

- Adopt: per-level, per-selection field records; bottom-up planning; synchronous
  settled-value fast path; lazy queue drained synchronously; lazy paths.
- Own instead of graphql-js: parsing, schema, coercion are gqqql packages.
- Must add: subscriptions (§6.2.3), `@defer`/`@stream` (RFC #1110), async
  abstract type resolution, serial mutation root fields (§6.2.2, §6.3.4).
- Must prove: the breadth schedule produces only responses the spec allows.
  graphql-tla's `Reference.tla` accepts any valid settle order, so it already
  grades responses; gqqql adds a model of its schedule that refines
  `GraphQLResponse.tla` (LLP 0012).
- Address the deep-narrow regression with a depth-first fast path when every
  level has one object (decide by measurement, LLP 0005).
- Two resolver styles: per-object (graphql-js-compatible, used by the shim and
  most users) and batch (breadth-native). Per-object resolvers are adapted the
  way `interpretSchema` does.
