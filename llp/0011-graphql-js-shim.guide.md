# LLP 0011: graphql-js shim

**Type:** Guide\
**Status:** Active\
**Systems:** Shim, Compatibility\
**Related:** LLP 0000, LLP 0003, LLP 0009, LLP 0016


## Scope (decided)

- It covers the exports and execution contracts used by the target
  consumers. Packed requests verify plain server configurations.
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
- Packed compatibility installs override `graphql`. The shim’s CommonJS
  implementation backs both import modes and deep imports so constructors
  and rule identities agree.

## Shapes at the boundary (decided)

Everything below the shim uses gqqql's graphql-query-rs-derived shapes
(LLP 0000, LLP 0003). The shim exposes graphql-js shapes only where its
consumers need them, as lazy look-alike views over gqqql data. Where a
consumer does not look, there is no view.

- Schema: `GraphQLSchema` and type classes are views over the immutable
  gqqql schema. Public field objects remain writable for Apollo's
  pre-execution instrumentation and Mercurius's `defineResolvers`.
  GraphQL Tools uses the constructor and config round trip to assemble
  schemas. The shim copies existing hooks through `extendSchema` for
  Mercurius and shares public introspection type identities for Yoga's
  Tools executor.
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
  event.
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


### Dispatch for specified validation rules

The frozen standard array uses the shim's grouped native rule dispatch.
Configured rules retain independent visitor ordering and control.

### Variable and argument adaptation

Adapt input values using native coercion. Convert application-visible
argument and variable records at the shim boundary. Reuse prepared values
within the request while preserving omission, defaults and hook results.

### Resolver routing by coordinate

Bind installed hooks by concrete coordinate at execution entry. The default
property route handles fields without an application hook. Editable
documents are projected to an immutable native snapshot before reuse.

### Lazy resolver info

Resolver metadata is exposed through shared prototype accessors.
Paths, field nodes and other derived public shapes are built on demand.

### Subscription boundary

`subscribe` adapts native source opening and serial event pulls.
Event-local path state stays with the event.

## Verification and completion

Use the packed consumer checks and shim scoreboard (LLP 0013) for observable
compatibility and throughput. The
[package differences table](../packages/graphql-js/README.md#differences-from-graphqljs-171)
records the supported boundary.
