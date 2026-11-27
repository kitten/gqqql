# envelop

Source: https://github.com/graphql-hive/graphql-yoga/tree/main/packages/envelop,
read at `graphql-hive/graphql-yoga@d450b6e` (2026-11-24). `@envelop/core@6.0.1`.
Role for gqqql: inspiration for the shape of the monorepo (small contract
package, small core, many independent packages) only. At runtime it matters
only for shim compatibility, because yoga runs on it.

## Layout

| Path | Role |
|---|---|
| [types/](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/types) | `@envelop/types`: contracts only. Depends on `@whatwg-node/promise-helpers` and `tslib`, **not on graphql**. [types/src/graphql.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/types/src/graphql.ts) declares `parse`/`validate`/`execute`/`subscribe` with `any`-typed arguments; [types/src/hooks.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/types/src/hooks.ts) declares every hook payload. |
| [core/](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core) | `@envelop/core`: [orchestrator.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/orchestrator.ts), [create.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/create.ts), built-in plugins in [core/src/plugins/](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/plugins) (`use-engine`, `use-schema`, `use-validation-rule`, `use-masked-errors`, `use-payload-formatter`, ...). |
| [plugins/](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/plugins) | 34 single-purpose packages (`parser-cache`, `validation-cache`, `graphql-jit`, `response-cache`, `fragment-arguments`, `extended-validation`, `on-resolve`, `opentelemetry`, ...). |
| [testing/](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/testing), [instrumentation/](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/instrumentation) | Test helpers; tracing seam. |

## The engine seam

[core/src/plugins/use-engine.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/plugins/use-engine.ts): an engine is
`{ parse?, validate?, execute?, subscribe?, specifiedRules? }`, installed via
`setParseFn`/`setValidationFn`/`setExecuteFn`/`setSubscribeFn`. `@envelop/types` is typed
engine-agnostically (`any`), but the call shapes are graphql-js's
`ExecutionArgs` (`schema, document, rootValue, contextValue, variableValues,
operationName, fieldResolver, typeResolver, subscribeFieldResolver`) and the
polymorphic positional form `PolymorphicExecuteArguments`, and plugins read
graphql-js documents and errors. gqqql plugs in at this seam with the shim's
functions, which accept those shapes and convert to gqqql's internals.

Plugins that reach past the seam (`graphql-jit`, `fragment-arguments`
subclassing `graphql/language/parser.js`'s `Parser`, `extended-validation`
with `TypeInfo`/`visitWithTypeInfo`) need the shim's graphql-js objects.

## What gqqql takes

- A zero-dependency contract package at the bottom of the graph
  (`@gqqql/ast` holds AST types and `Kind`; it plays the role of
  `@envelop/types`).
- One package per concern, each usable alone; composition happens in a thin
  top layer, not inside packages.
- Caching (parse, validation) as a layer above the pure functions, like
  `parser-cache`/`validation-cache`, rather than inside the parser.
- envelop passes graphql-js shapes (`DocumentNode`, `ExecutionArgs`,
  `GraphQLError`) through every hook. gqqql's internals do not use those
  shapes (requirements, "graphql-query-rs principles, not graphql-js
  shapes"), so `useEngine` uses the shim's functions.
- Decided 2026-11-27: envelop is inspiration for package structure only, and
  otherwise relevant only for shim compatibility. gqqql has no engine
  package, hooks or orchestration (LLP 0003).

## Unit mapping

Read at the same commit. Summary table and fit: LLP 0003, "Envelop units
mapped to gqqql packages".

How envelop orchestrates: `envelop({ plugins })` builds an orchestrator
([core/src/orchestrator.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/orchestrator.ts)) that runs
`onPluginInit` once per plugin, then returns `getEnveloped(initialContext)`.
Each call yields per-request `parse`, `validate`, `contextFactory`, `execute`,
`subscribe` and `schema` ([types/src/get-enveloped.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/types/src/get-enveloped.ts)).
Each phase function runs the plugins' `on*` hooks in order, then the current
phase function (replaceable via `setParseFn` / `setValidationFn` /
`setExecuteFn` / `setSubscribeFn`), then the `after*` / `on*Done` callbacks.
Hooks may short-circuit a phase (`setParsedDocument`, validate's `setResult`,
`setResultAndStopExecution`) and extend the context (`extendContext`)
([types/src/hooks.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/types/src/hooks.ts)). `onExecuteDone` and
`onSubscribeResult` handle async-iterable results through `onNext` / `onEnd`.
`onSchemaChange` fires when a plugin calls `replaceSchema` / `setSchema`.
Instrumentation wraps whole phases (`init`, `parse`, `validate`, `context`,
`execute`, ...) ([types/src/plugin.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/types/src/plugin.ts),
[core/src/create.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/create.ts)).

Findings relevant to gqqql:

- Result processing is a plugin over `onExecuteDone` / `onSubscribeResult`:
  [use-masked-errors.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/plugins/use-masked-errors.ts) and
  [use-payload-formatter.ts](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/core/src/plugins/use-payload-formatter.ts)
  both call `setResult` on each single or streamed result. That works with
  gqqql through the shim, whose `execute` / `subscribe` return result objects
  with `GraphQLError` views over gqqql's error records (LLP 0011).
- Per-field hooks are not phases. [plugins/on-resolve](https://github.com/graphql-hive/graphql-yoga/blob/d450b6ea2acb7594dc4135c359a8989bd85ba2ba/packages/envelop/plugins/on-resolve/src/index.ts)
  rewrites `field.resolve` on every object type of a graphql-js
  `GraphQLSchema` (`getTypeMap()`, `getFields()`) when the schema changes.
  That needs a mutable per-field resolver, which the breadth-first executor
  calls per level rather than per object.
- `contextFactory` merges `initialContext`, plugin extensions and a caller
  extension; it is request state, not a spec concept (the spec treats context
  as opaque).
- `@envelop/types` also carries the `parse`/`validate`/`execute`/`subscribe`
  signatures (`any`-typed) and every hook payload, so its contract role is
  wider than `@gqqql/ast`'s.
- `@envelop/testing` is a test helper (`createTestkit`) for plugin authors.
- Persisted operations are plugins of the same kind as `graphql-jit`: opt-in
  and swapping a phase input or function. `usePersistedOperations` calls
  `setParsedDocument` in `onParse`, and yoga's version can skip validation via
  `onValidate` `setResult([])`. There is no `useTrustedDocuments`. Details:
  [trusted-documents.md](trusted-documents.md), LLP 0015.
