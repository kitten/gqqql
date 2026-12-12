# gqqql

gqqql is a fast TypeScript GraphQL engine with no runtime code generation.
Use its native packages to parse, validate and execute GraphQL, serve requests
with Fetch or Node HTTP, or adapt an existing GraphQL.js integration through
`@gqqql/graphql-js`.

This is a first prerelease. Full GraphQL specification compliance and the
ability to replace GraphQL.js are the goals; the shim currently covers a
[documented compatibility surface](packages/graphql-js/README.md), with
intentional differences.

## Quickstart

### Native Fetch handler

```sh
pnpm add @gqqql/runner @gqqql/schema @gqqql/schema-parser
```

```ts
import { createRunner } from '@gqqql/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const schema = schemaFromSDL(parseSchema('type Query { greeting: String! }'));
const handle = createRunner({ schema, root: { greeting: 'Hello, GraphQL!' } });

const response = await handle(new Request('https://example.test/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: '{ greeting }' }),
}));
console.log(await response.json());
// { data: { greeting: 'Hello, GraphQL!' } }
```

Mount `handle` in a Fetch-compatible host. The
[runner reference](packages/runner/README.md) also covers its Node adapter,
decoded operations, WebSocket subscriptions, trusted documents and response
encoders. GET and HEAD requests require `GraphQL-Require-Preflight: 1` by default.

### GraphQL.js-compatible integration

```sh
pnpm add @gqqql/graphql-js
```

```ts
import { buildSchema, graphql } from '@gqqql/graphql-js';

const schema = buildSchema('type Query { greeting: String! }');
const result = await graphql({
  schema,
  source: '{ greeting }',
  rootValue: { greeting: 'Hello, GraphQL!' },
});
console.log(result);
// { data: { greeting: 'Hello, GraphQL!' } }
```

For a dependency that imports `graphql`, pnpm supports installing the shim
under that name:

```sh
pnpm add graphql@npm:@gqqql/graphql-js
```

Transitive dependencies can require a pnpm override as well. Check the
[shim's supported imports and differences](packages/graphql-js/README.md#differences-from-graphqljs-171)
before replacing GraphQL.js. It targets the 17.1 API rather than every historic
export or internal module.

## Packages

Each package README contains usage examples and its complete exported API.

| Package | Role |
|---|---|
| [@gqqql/runtime](packages/runtime/README.md) | Bind a feature profile across parsing, schemas, execution and transports |
| [@gqqql/runner](packages/runner/README.md) | Fetch, Node HTTP and WebSocket adapters, security policy and response encoders |
| [@gqqql/graphql-js](packages/graphql-js/README.md) | GraphQL.js-compatible AST, schema, error and execution adapters |
| [@gqqql/ast](packages/ast/README.md) | Native AST types and numeric kind tags |
| [@gqqql/errors](packages/errors/README.md) | Native error records and response formatting |
| [@gqqql/query-parser](packages/query-parser/README.md) | Executable-document, value, type and coordinate parsing |
| [@gqqql/schema-parser](packages/schema-parser/README.md) | Schema and extension document parsing |
| [@gqqql/printer](packages/printer/README.md) | GraphQL AST printing |
| [@gqqql/visitor](packages/visitor/README.md) | Visitors, composed traversal and AST folding |
| [@gqqql/schema](packages/schema/README.md) | Schema construction, validation, introspection and coordinates |
| [@gqqql/validation](packages/validation/README.md) | Executable-document validation and custom rules |
| [@gqqql/values](packages/values/README.md) | Variable, argument and scalar coercion |
| [@gqqql/execution](packages/execution/README.md) | Query, mutation, subscription and incremental execution |

## Performance

A direct-execution sample on **Node.js 24.22.3, Apple M3 Ultra** compared
`@gqqql/graphql-js` with GraphQL.js 17.1.0. The hot Hello row measured
**2,207,548 vs 431,599 ops/s (5.11×)**; hot tree-in-list (24 levels × 512
items) measured **634 vs 354 ops/s (1.79×)**. Hot rows reuse a parsed,
validated document; they exclude ordinary serialization and HTTP.

These are medians from six measurement windows per engine across both
process orders, not a general speedup guarantee. The
[measurement record](llp/references.md#prerelease-benchmarks) includes cold
parse/validate/execute results, methodology and reproduction commands.

The native implementation uses compact AST records, shared validation
traversal and breadth-first execution. Eligible repeated documents reuse
bounded structural plans; request values and dynamic work remain local.
There is no runtime compilation or generated-function warmup. The
[benchmark guide](llp/0013-benchmark-harness.guide.md) defines cache states,
measurement boundaries and the broader workspace-built shim parity gate.

## Conformance and security

gqqql tracks the GraphQL working draft, with September 2026 as its
published-edition reference. The [conformance guide](llp/0004-conformance-and-verification.explainer.md)
maps checks to specification sections. Verification combines the pinned
`graphql-tla` oracle, published specification examples, unit/type tests,
and local TLA+ models with negative controls.

The [committed oracle reports](verification/reports/) record the tested
profile and findings. Ordinary native validation/execution errors omit source
locations, an explicit SHOULD-level departure; parser and source-backed
custom-scalar literal diagnostics can include them. The
[verification contract](llp/0012-tla-verification.guide.md) documents the narrow
execution-location waiver and other oracle gaps.

Native runners enable [security defaults](llp/0018-runner-security.guide.md):
bounded input and document work, bounded introspection, execution deadlines,
and error masking. Host-specific field policies and trusted-document registries
are available. Hosts still own CORS, authentication and WebSocket upgrade
checks. Standalone phase APIs and the GraphQL.js shim do not inherit the
native runner's security policy. See [SECURITY.md](SECURITY.md) for vulnerability
reporting.

## Prerelease scope

Queries, mutations, subscriptions, schema construction and introspection are
implemented. OneOf input objects are enabled by default. Fragment arguments
and incremental delivery (`@defer`/`@stream`) are opt-in through
[`createGraphQL({ features })`](packages/runtime/README.md). Their profile and
proposal boundaries are described in [LLP 0017](llp/0017-feature-profiles.guide.md).
The shim has a narrower compatibility surface than GraphQL.js and does not
support `graphql-jit` or Mercurius JIT mode.

For development, use Node.js 22 or newer and the pinned pnpm version:

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run test
```

Use `pnpm run build` for distributable artifacts. After generating the
[published-example fixture](verification/spec-examples/README.md),
`pnpm run verify` runs the ordinary CI-equivalent completion gate.

See the [verification commands](verification/README.md),
[design-document map](packages/README.md) and [LLPs](llp/) for implementation
contracts and supported boundaries.

## License

[MIT](LICENSE.md). Package-specific notices accompany the
[shim](packages/graphql-js/LICENSE.md), [query parser](packages/query-parser/LICENSE.md)
and [conformance reports](verification/reports/LICENSE.md).
