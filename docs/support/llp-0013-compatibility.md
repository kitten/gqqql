# LLP 0011 consumer compatibility

The [packed compatibility harness](../../bench/compat/run.mjs) runs Yoga
6.1.1, Envelop Core 6.0.1, and Apollo Server 5.5.2 in a standalone pnpm
installation, alongside GraphQL Tools Schema 11.0.10, graphql-http
1.23.1, graphql-ws 6.4.3, and Mercurius 16.13.0 on Fastify 5.12.8.
Baseline mode uses graphql 17.1.0. Shim mode overrides
`graphql` to the built local tarball and overrides its workspace dependencies
to their tarballs. ESM and CommonJS resolve the same shim classes, including
the deep lexer import. The published Apollo package declares a graphql
`^16.11.0` peer. The harness allows peer warnings to exercise runtime
compatibility with the 17.1 API and the shim's private `0.0.0` package.

| Published consumer gate | graphql 17.1.0 | Packed shim |
|---|---|---|
| Yoga HTTP queries, mutations, request errors, masking and introspection round trip | Pass | Pass |
| Yoga HTTP subscriptions over SSE and incremental delivery over multipart | Pass | Pass |
| GraphQL Tools document compaction and executable schema served by Yoga | Pass | Pass |
| graphql-http queries, mutations, request and field errors and introspection round trip | Pass | Pass |
| graphql-ws queries, mutations, validation errors and completed subscriptions | Pass | Pass |
| Mercurius HTTP queries, mutations, request and field errors, introspection round trip and WebSocket subscriptions | Pass | Pass |
| Envelop hosted in Yoga with `useEngine`, `useMaskedErrors`, and `usePayloadFormatter`, including SSE and multipart | Pass | Pass |
| Apollo standalone HTTP queries, mutations, request errors, masking and introspection round trip | Pass | Pass |

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter ./bench run compat baseline
pnpm --filter ./bench run compat shim
```

The shim workload installs the engine through Envelop's `useEngine`.
[Built Fetch and conversion measurements](llp-0011-benchmarks.md) use the
same override.

Both packed harness modes passed from a clean checkout at `a9388ab`,
along with the repository tests, type checks, conformance kit, model checks,
build and benchmark smoke tests.

The gate uses loopback HTTP servers and checks response data, mutation
state, public and masked errors, typed resolver paths, rebuilt client
schemas and completed streams. Apollo 5.5.2's standalone transport has no
subscription route in this configuration. Its built-in incremental
executor dispatch requires GraphQL 17 alpha.9, so the pinned 17.1
combination uses single-result Apollo HTTP requests. Yoga and Envelop
verify both streaming behaviours.

Mercurius uses its interpreter configuration (`jit: 0`). The shim adapts
its GraphQL 17 execution deep import and lets error formatters assign
`GraphQLError.locations` when they copy a formatted error. Native errors
still follow Q38. Mercurius multipart targets the older defer format and
requires the legacy execution API, which is outside the shim's scope.
graphql-http implements the HTTP draft's single-result transport. The
graphql-ws probe exercises the library's default execute and subscribe
hooks, with subscriptions consumed through completion.

## Pinned source suites as diagnostic evidence

These historical results are retained for debugging. The packed HTTP
gate above is the completion criterion.

The [consumer source pins](compat-surface.md) are Yoga and Envelop
`d450b6e` and Apollo Server `89486b2`. The source suites run separately
from the published-package probes. Use disposable source checkouts and
override each import of `graphql` with the packed shim. The source tests and
snapshots stay intact. The isolated pnpm fixture may need declarations for
dependencies that the original workspace resolves from its root. Yoga also
needs the generated GraphiQL and landing page modules.

Yoga's Jest project selects the primary installed package by its manifest
major, which is 0 for the private shim. Apollo's source build and server
Jest config run against the override. To compare the same fixtures with
stock GraphQL, set the workspace override to `graphql@17.1.0` and select
Yoga's `graphql-17` project with `GRAPHQL_VERSION=17`.

```sh
# Yoga source checkout
GRAPHQL_VERSION=0 pnpm exec jest --selectProjects graphql-0 --runInBand --waitForUnhandledRejections --forceExit

# Apollo Server source checkout
pnpm exec node scripts/precompile.mjs
pnpm exec tsc --build tsconfig.build.json
pnpm exec node scripts/postcompile.mjs
pnpm exec jest --config packages/server/jest.config.js --runInBand --forceExit
```

The stock comparison ran 1,347 Yoga and Envelop tests, with 13 failures
across three suites. The same fixture showed errors from GraphQL Tools'
HTTP executor and managed federation, plus generic-auth formatting
snapshot differences. Apollo passed all 322 tests that ran. Its standalone
integration suite failed before running because the fixture resolved two
declarations of the Apollo Server class.

The packed shim at `f26889c` produced these results before the HTTP gate
became the completion criterion:

| Pinned suite | Suites passed | Suites failed | Tests passed | Tests failed |
|---|---:|---:|---:|---:|
| Yoga and Envelop | 84 | 31 | 1,206 | 141 |
| Apollo Server | 22 | 9 | 275 | 45 |

Apollo's source build completed. The AST declarations used by
`graphql-tag` let 117 additional Apollo tests run compared with
`a86c5cb`. The default validation error limit case passed. Envelop's
`on-resolve` suite and the response-cache introspection cases passed,
as did Yoga's per-subscription-event context suite. The full runs still
report these issues:

- Apollo's document store tests require an AST `loc` and inline trace tests
  require field error locations. The shim's AST and native error views
  follow Q37 and Q38.
- Envelop's masking snapshots check exact validation wording, execution error
  source excerpts, and extension objects that omit gqqql's schema
  coordinates. The published masking and formatting probes pass with
  gqqql's error shapes.
- Some Envelop plugins assume editable output from `parse`. The shim's
  parsed views are read-only.
- The source suites also report unresolved deep imports in Federation,
  and failures in third-party JIT and incremental-delivery plugins.
