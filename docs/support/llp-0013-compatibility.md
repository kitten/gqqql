# LLP 0013 compatibility snapshot

Base `9d5be57`, Node 22.23.5, pnpm 12.14.0. The standalone fixture uses
graphql-yoga 6.1.1, @envelop/core 6.0.1 and @apollo/server 4.13.0. These are
published smoke pins. The Yoga/Envelop source pin `d450b6e` and Apollo source
pin `89486b2` from the [compatibility surface](compat-surface.md) were absent
from local checkouts. Their full suites remain unverified. The published
packages omit the suites.

| Probe | graphql 17.1.0 | Packed @gqqql/graphql-js 0.0.0 |
|---|---|---|
| ESM and CommonJS GraphQL resolution | Each consumer graph resolves the shared installed graphql package within each loading mode | Each consumer graph resolves the shared installed shim within each loading mode |
| Yoga GET and POST runner cases | Both pass preflight and run | ESM linkage stops at missing `parse` in @graphql-tools/utils 13.2.3, `esm/helpers.js` |
| Envelop useEngine and useMaskedErrors | Passes, including class identity on the input to the masking plugin | Envelop loads. The workload requires `buildSchema`, `execute`, `GraphQLError`, `parse` and `validate` |
| Apollo executeOperation | Passes | ESM linkage stops at missing `parse` in @graphql-tools/utils 9.2.1, `esm/helpers.js` |

The shim exports no names at this base. Static inspection of named ESM
imports in the installed JavaScript gives these exact direct root imports.
The first linkage failure in a graph can hide later failures.

| Published package | Missing direct named imports from `graphql` |
|---|---|
| graphql-yoga 6.1.1 | `GraphQLError`, `getOperationAST`, `parse`, `specifiedRules`, `validate` |
| @envelop/core 6.0.1 | No static named imports. `useEngine` reads `execute`, `parse`, `specifiedRules`, `subscribe` and `validate` from the supplied engine. |
| @apollo/server 4.13.0 | `GraphQLError`, `GraphQLObjectType`, `Kind`, `assertValidSchema`, `buildSchema`, `defaultFieldResolver`, `execute`, `getNamedType`, `getOperationAST`, `isCompositeType`, `isInterfaceType`, `isNonNullType`, `isObjectType`, `isScalarType`, `parse`, `print`, `printSchema`, `responsePathAsArray`, `specifiedRules`, `subscribe`, `validate`, `validateSchema` |

Apollo v4's peer range is a separate install blocker. With real graphql
17.1.0, a fresh fixture install using
`pnpm install --strict-peer-dependencies --no-frozen-lockfile` reports
`ERR_PNPM_PEER_DEP_ISSUES`. The same mismatch is visible after a permissive
install with `pnpm peers check`. The fixture resolved these incompatible peers:

| Packages | Required graphql |
|---|---|
| @apollo/server 4.13.0 | `^16.6.0` |
| @apollo/server-gateway-interface 1.1.1, @apollo/utils.usagereporting 2.1.0, and Apollo AST helpers dropunuseddefinitions, printwithreducedwhitespace, removealiases, sortast and stripsensitiveliterals at 2.0.1 | `14.x \|\| 15.x \|\| 16.x` |

Shim mode also reports the scaffold’s `0.0.0` version as outside the
Yoga and GraphQL Tools peer ranges. The Apollo v4 ranges above already fail
with the real 17.1.0 baseline. The Apollo source pin’s peer contract remains
unverified.
