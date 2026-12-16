# gqqql

gqqql is a GraphQL engine written in TypeScript. It parses, validates and
executes queries without generating code at runtime. Serve requests with
Fetch or Node HTTP, or use `@gqqql/graphql-js` with an existing GraphQL.js
integration.

The packages are still unpublished. The TypeScript examples use workspace
packages. The `pnpm add` commands show how to install them after publication.

The [compatibility guide](packages/graphql-js/README.md)
lists the GraphQL.js APIs the shim supports and where its behaviour differs.

## Quickstart

### Native Fetch handler

```sh
pnpm add @gqqql/runtime
```

```ts
import { createGraphQL } from '@gqqql/runtime';

const graphql = createGraphQL();
const schema = graphql.schemaFromSDL('type Query { greeting(name: String!): String! }');
const handle = graphql.createRunner({
  schema,
  plainResolvers: {
    'Query.greeting': (_, { name }: { name: string }) => `Hello, ${name}!`,
  },
});

const response = await handle(new Request('https://example.test/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    query: 'query Greet($name: String!) { greeting(name: $name) }',
    variables: { name: 'Ada' },
  }),
}));
console.log(await response.json());
// { data: { greeting: 'Hello, Ada!' } }
```

The handler reads `name` from the request variables and passes it to
`Query.greeting`. The same handler works in a Fetch host or with the
[Node adapter](packages/runtime/README.md#createnodehandlerhandle).
For GET and HEAD requests, the default runner checks for a nonempty
`GraphQL-Require-Preflight` header, such as `GraphQL-Require-Preflight: 1`.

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

If a dependency imports `graphql`, pnpm can install the shim under that name.

```sh
pnpm add graphql@npm:@gqqql/graphql-js
```

Transitive dependencies may also need a pnpm override. The shim targets
[GraphQL.js 17.1](packages/graphql-js/README.md#differences-from-graphqljs-171).
Some older exports and internal modules are unavailable.

## Packages

| Package | Role |
|---|---|
| [@gqqql/builder](packages/builder/README.md) | Typed code-first schemas, loaders and resolver bundles |
| [@gqqql/runtime](packages/runtime/README.md) | Fetch, Node HTTP and WebSocket handlers, request limits and response encoders |
| [@gqqql/graphql-js](packages/graphql-js/README.md) | GraphQL.js-compatible AST, schema, error and execution adapters |
| [@gqqql/ast](packages/ast/README.md) | Native AST types and numeric kind tags |
| [@gqqql/errors](packages/errors/README.md) | Native error records and response formatting |
| [@gqqql/query-parser](packages/query-parser/README.md) | Parsing for queries, values, types and schema coordinates |
| [@gqqql/schema-parser](packages/schema-parser/README.md) | Schema and extension document parsing |
| [@gqqql/printer](packages/printer/README.md) | GraphQL AST printing |
| [@gqqql/visitor](packages/visitor/README.md) | Visitors, composed traversal and AST folding |
| [@gqqql/schema](packages/schema/README.md) | Schema construction, validation, introspection and coordinates |
| [@gqqql/validation](packages/validation/README.md) | Executable-document validation and custom rules |
| [@gqqql/values](packages/values/README.md) | Variable, argument and scalar coercion |
| [@gqqql/execution](packages/execution/README.md) | Query, mutation, subscription and incremental execution |

## Performance

The native packages store syntax trees as compact records. Validation rules
share one walk of the tree, and the executor visits sibling fields together.
Repeated queries can reuse a cached plan. Variables and resolver results
stay local to each request.

The [benchmark guide](llp/0013-benchmark-harness.guide.md) describes the cache
settings, what each benchmark measures and how to compare the shim with GraphQL.js.

## Conformance and security

gqqql tracks the GraphQL working draft and uses the September 2026 edition
as its published reference. The [conformance guide](llp/0004-conformance-and-verification.explainer.md)
connects specification sections to tests, published examples, comparisons
with `graphql-tla` and local TLA+ models.

The [conformance reports](verification/reports/) list the features tested
and the differences found. Native validation and execution errors generally
omit source locations, which the specification recommends including. Parse
errors and custom scalar errors for literals can include locations when the
source is available. The [verification guide](llp/0012-tla-verification.guide.md)
covers how the comparisons handle missing locations.

Native runners [limit request size, query complexity and introspection](llp/0018-runner-security.guide.md),
set execution deadlines and mask unexpected errors. You can configure limits
per field or register trusted documents. The host handles CORS, authentication
and WebSocket upgrades. Standalone APIs and the GraphQL.js shim don't inherit
the runner's defaults. [SECURITY.md](SECURITY.md) covers vulnerability reporting.

## Feature support

gqqql supports queries, mutations, subscriptions, schema construction and
introspection. OneOf input objects are on by default. To enable fragment
arguments or incremental delivery (`@defer` and `@stream`), pass
[`features` to `createGraphQL`](packages/runtime/README.md#creategraphql).
[LLP 0017](llp/0017-feature-profiles.guide.md) describes the supported parts
of each proposal. The shim doesn't support `graphql-jit` or Mercurius JIT mode.

## Development

The workspace uses Node.js 22 or newer and the pnpm version pinned in
`package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run test
```

`pnpm run build` generates JavaScript and type declarations for each package.
After you generate the
[published examples](verification/spec-examples/README.md), `pnpm run verify`
runs the [full verification suite](verification/README.md).

The [contributing guide](CONTRIBUTING.md) covers local development.
The [architecture map](packages/README.md) links to each package's design
documents.

## License

[MIT](LICENSE.md). Package-specific notices accompany the
[shim](packages/graphql-js/LICENSE.md), [query parser](packages/query-parser/LICENSE.md),
[schema parser](packages/schema-parser/LICENSE.md) and [conformance reports](verification/reports/LICENSE.md).
