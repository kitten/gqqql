# graphql-jit

Source: https://github.com/zalando-incubator/graphql-jit, read at `87963a6`
(2026-11-20). Role for gqqql: a source of optional ideas. JIT must stay
optional; gqqql's default path must be fast without code generation.

## Facts

- `compileQuery(schema, document, operationName, options)` in
  [src/execution.ts](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/src/execution.ts) generates JS source and evaluates it
  with `new Function` (line ~334). Targets the June 2018 spec (README).
- Main limitation (README "Differences to graphql-js", [GraphQL-JS.md](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/GraphQL-JS.md)):
  computed properties must have a resolver, and only resolvers may return a Promise.
- `CompilerOptions`: `customJSONSerializer` (fast-json-stringify),
  `disableLeafSerialization`, `disablingCapturingStackErrors`,
  `customSerializers`, `resolverInfoEnricher`, `debug` (named virtual sources).

## Ideas worth keeping, each without codegen

| Idea | Where | gqqql form |
|---|---|---|
| Compile variable coercion once per operation | [src/variables.ts](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/src/variables.ts) `compileVariableParsing` | Precomputed coercion plan (data, not code) cached on the operation. |
| Compile input literals once | [src/compile-input.ts](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/src/compile-input.ts) | Constant-fold literal arguments at plan time. |
| Null trimming as a post-pass | [src/non-null.ts](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/src/non-null.ts) `createNullTrimmer`, `createRootNullChecker` | Error/null propagation computed from the error list and a precomputed nullable-boundary map, as breadth's error formatter also does. |
| Skip/include as precomputed predicates | [src/skip-include.ts](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/src/skip-include.ts) | Field plan holds include conditions as variable references. |
| Lazy `GraphQLResolveInfo` | [src/resolve-info.ts](https://github.com/zalando-incubator/graphql-jit/blob/87963a6e1db3c26cecfff73e73020162552f587d/src/resolve-info.ts) | Lazy getters on a shared prototype, no per-call allocation. |
| Schema-aware JSON serialiser | `customJSONSerializer` | Optional; measure against `JSON.stringify`. |
| Turn off stack capture for errors | `disablingCapturingStackErrors` | Option on the executor. |

Archived proposal: [LLP 0014](../../../llp/rejected/0014-optional-jit.md).

## Installed benchmark reference

The lockfile resolves graphql-jit 0.10.1. Its distributed ESM source
maps embed the original TypeScript. In those sources,
`non-null.ts:28–87` builds the nullable-path metadata, detects
paths that propagate to the root, and trims data and filters
duplicate error paths. `skip-include.ts:221–253` emits conditions
as JavaScript expressions and returns a constant expression for
selections without directives. `error.ts:42–59` preserves an existing
application error stack independently of the option that skips
capturing a fresh stack. These observations are about the installed
package.
