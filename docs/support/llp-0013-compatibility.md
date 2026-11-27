# LLP 0011 consumer compatibility

The [packed compatibility harness](../../bench/compat/run.mjs) runs Yoga
6.1.1, Envelop Core 6.0.1, and Apollo Server 5.5.2 in a standalone pnpm
installation. Baseline mode uses graphql 17.1.0. Shim mode overrides
`graphql` to the built local tarball and overrides its workspace dependencies
to their tarballs. ESM and CommonJS resolve the same shim classes, including
the deep lexer import. The published Apollo package declares a graphql
`^16.11.0` peer. The harness allows peer warnings to exercise runtime
compatibility with the 17.1 API and the shim's private `0.0.0` package.

| Published consumer probe | graphql 17.1.0 | Packed shim |
|---|---|---|
| Yoga Fetch GET and POST | Pass | Pass |
| Yoga default-engine introspection, client schema rebuild, and printed SDL | Pass | Pass |
| GraphQL Tools document compaction contract | Pass | Pass |
| Envelop `useEngine`, `useMaskedErrors`, and `usePayloadFormatter` | Pass | Pass |
| Apollo `executeOperation` | Pass | Pass |

```sh
pnpm run build
pnpm --filter ./bench run compat baseline
pnpm --filter ./bench run compat shim
```

The shim workload installs the engine through Envelop's `useEngine`.
[Built Fetch and conversion measurements](llp-0011-benchmarks.md) use the
same override.

## Pinned source suites

The [consumer source pins](compat-surface.md) are Yoga and Envelop
`d450b6e` and Apollo Server `89486b2`. The source suites run separately
from the published-package probes. Use disposable source checkouts and
override each import of `graphql` with the packed shim. The source tests and
snapshots stay intact. The isolated pnpm fixture may need declarations for
dependencies that the original workspace resolves from its root. Yoga also
needs the generated GraphiQL and landing page modules.

Yoga's Jest project selects the primary installed package by its manifest
major, which is 0 for the private shim. Apollo's source build and server
Jest config run against the override.

```sh
# Yoga source checkout
GRAPHQL_VERSION=0 pnpm exec jest --selectProjects graphql-0 --runInBand --waitForUnhandledRejections --forceExit

# Apollo Server source checkout
pnpm exec node scripts/precompile.mjs
pnpm exec tsc --build tsconfig.build.json
pnpm exec node scripts/postcompile.mjs
pnpm exec jest --config packages/server/jest.config.js --runInBand --forceExit
```

The full consumer suite criterion remains open. The packed shim at
`fe97beb` produced these results:

| Pinned suite | Suites passed | Suites failed | Tests passed | Tests failed |
|---|---:|---:|---:|---:|
| Yoga and Envelop | 82 | 33 | 1,201 | 144 |
| Apollo Server | 22 | 9 | 190 | 13 |

Apollo's source build completed. Yoga's per-subscription-event context
suite passed. Compared with the `3afdd9f` run, there are 12 fewer failing
Yoga and Envelop tests and nine fewer failing Apollo tests. The full
runs still report these issues:

- Apollo's document store tests require an AST `loc` and inline trace tests
  require field error locations. The shim's AST and native error views
  follow Q37 and Q38.
- Envelop's masking snapshots check exact validation wording, execution error
  source excerpts, and extension objects that omit gqqql's schema
  coordinates. The published masking and formatting probes pass with
  gqqql's error shapes.
- Some Envelop plugins assume editable output from `parse` or call resolver
  wrappers on introspection fields. The shim's parsed views are
  read-only and its introspection execution uses the native meta-fields.
- The source suites also report unresolved deep imports in Federation and
  Apollo Server 3, and failures in third-party JIT and incremental-delivery
  plugins.
