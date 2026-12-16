# gqqql

gqqql is a TypeScript GraphQL engine that parses, validates and executes queries without generating code at runtime.

```ts
import { createGraphQL } from '@gqqql/runtime';

const gql = createGraphQL();
const schema = gql.schemaFromSDL('type Query { stock: Int! }');
const document = gql.parse('{ stock }');
const result = await gql.execute({ schema, document, root: { stock: 12 }, validate: true });
console.log(JSON.stringify(result)); // {"data":{"stock":12}}
```

Every product page in your shop asks for the same fields. Only the product
ID changes. You could cache the response, but then a customer might see
yesterday's stock count. What can you reuse if you need a fresh answer?

- **[Query plans.](#how-a-request-runs)** The runner can reuse a parsed document and its plan. Each request supplies its own variables and gets fresh resolver results.
- **[Batch loading.](packages/execution/README.md)** A loader can fetch suppliers for a whole page of products in one call, even if several products share a supplier.
- **[Typed schemas.](packages/builder/README.md)** Define fields in TypeScript and infer resolver arguments from their input types.
- **[HTTP and subscriptions.](packages/runtime/README.md)** Serve a schema over Fetch or Node HTTP and deliver subscription events over server-sent events or WebSockets.
- **[Request limits.](#serving-untrusted-queries)** The native runner bounds query depth and expansion before your resolvers run.
- **[GraphQL.js compatibility.](packages/graphql-js/README.md)** The shim exposes familiar functions such as `buildSchema` and `graphql` and converts between native and GraphQL.js syntax trees.

[Skip to installation](#installation)

## Installation

For the examples on this page, install the runtime in an ES module project.

```sh
pnpm add @gqqql/runtime
```

Save either example as `example.ts`. Node.js 24 can run it directly.

```sh
pnpm exec node example.ts
```

### Building from source

To try the version in this checkout, build from the repository root with
pnpm 12.14.0 and Node.js 22 or newer.

```sh
pnpm install --frozen-lockfile
pnpm run build
```

Save the example as `verification/example.ts` in the checkout. That workspace
already depends on the built packages. From the root, run it with Node.js 24.

```sh
pnpm exec node verification/example.ts
```

## Start here

Use [runtime](packages/runtime/README.md) if you already have a schema in
GraphQL's schema definition language (SDL). With [builder](packages/builder/README.md)
you can write the schema and resolvers together in TypeScript.
For an existing GraphQL.js integration, check the
[shim's compatibility table](packages/graphql-js/README.md#differences-from-graphqljs-171)
against the APIs you use.

### Look up stock over HTTP

Give the query a variable so the client can ask for another product without
changing the document. The resolver looks up the ID in a map. A missing
product returns `null`, which distinguishes it from a product with no stock.

```ts
import { createGraphQL } from '@gqqql/runtime';

const gql = createGraphQL();
const schema = gql.schemaFromSDL('type Query { stock(id: ID!): Int }');
const inventory = new Map([['pen', 12], ['pad', 0]]);
const handle = gql.createRunner({
  schema,
  plainResolvers: {
    'Query.stock': (_, { id }: { id: string }) => inventory.get(id) ?? null,
  },
});

for (const id of ['pen', 'pad', 'book']) {
  const response = await handle(new Request('https://example.test/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'query Stock($id: ID!) { stock(id: $id) }',
      variables: { id },
    }),
  }));
  console.log(id, await response.text());
}
```

```text
pen {"data":{"stock":12}}
pad {"data":{"stock":0}}
book {"data":{"stock":null}}
```

The example calls the Fetch handler in memory. In a server, pass the
incoming `Request` to `handle` and return its `Response`. For a host that
already decoded the body, [`runOperation`](packages/runtime/README.md)
accepts the query and variables directly.

## How a request runs

**Parse.** The runner keeps a bounded cache of parsed documents. The query
text stays the same in the stock example, so the runner can reuse the tree
after the first request.

**Validate and plan.** Validation rules share a walk of the tree. The runner
can reuse completed checks for the same schema and rules. A plan describes
which fields to resolve and where their results go.

**Execute.** Each request binds its own inputs. The executor groups ready
work at the same depth so loaders can batch calls across list items.
Top-level mutation fields run serially. The plan can stay the same even as
items sell out.

## Feature settings

Pass `features` to `createGraphQL` or `createBuilder`. A schema retains its
[feature settings](llp/0017-feature-profiles.guide.md) so parsing, validation
and execution agree on which extensions are available.

| Setting | Purpose | Default |
| --- | --- | --- |
| `oneOf` | Require a single entry with a non-null value in a `@oneOf` input. Disabling it rejects schemas that use the directive. | `true` |
| `fragmentArguments` | Allow parameters on fragment definitions and arguments on spreads. Check that your client tools accept the extended syntax. | `false` |
| `incrementalDelivery` | Enable `@defer` and `@stream`. Clients need a streaming transport to receive separate updates. | `false` |

## Serving untrusted queries

For client-supplied queries, native runners limit request size, query
complexity and introspection.
Execution deadlines (`queryMs`, `mutationMs` and `subscriptionEventMs`) are
disabled by default (`Infinity`) across `createRunner`, HTTP, `runOperation`
and WebSockets (including subscription events), so default execution arms no
timer and performs no deadline clock sampling; configure finite millisecond
budgets under `security.deadlines` to enforce per-depth deadlines.
Unexpected errors are masked because a resolver exception can contain
private data. Standalone execution and the GraphQL.js shim don't apply the
[runner's defaults](llp/0018-runner-security.guide.md#public-contract).

Your host handles authentication, CORS and WebSocket upgrades. Check access
to each product in your own application. Even a
[registered query](llp/0015-trusted-documents.guide.md) can take a product ID
from an untrusted caller. GET and HEAD requests need a nonempty
`GraphQL-Require-Preflight` header by default.

## Packages

| Package | Role |
|---|---|
| [@gqqql/builder](packages/builder/README.md) | Typed code-first schemas, loaders and resolver bundles |
| [@gqqql/runtime](packages/runtime/README.md) | Fetch, Node HTTP and WebSocket handlers, request limits and response encoders |
| [@gqqql/graphql-js](packages/graphql-js/README.md) | GraphQL.js-compatible syntax trees, schemas, errors and execution |
| [@gqqql/ast](packages/ast/README.md) | Native syntax tree types and numeric kind tags |
| [@gqqql/errors](packages/errors/README.md) | Native error records and response formatting |
| [@gqqql/query-parser](packages/query-parser/README.md) | Parsing for queries, values, types and schema coordinates |
| [@gqqql/schema-parser](packages/schema-parser/README.md) | Schema and extension document parsing |
| [@gqqql/printer](packages/printer/README.md) | Formatting syntax trees as GraphQL text |
| [@gqqql/visitor](packages/visitor/README.md) | Walking and transforming syntax trees |
| [@gqqql/schema](packages/schema/README.md) | Schema construction, validation, introspection and coordinates |
| [@gqqql/validation](packages/validation/README.md) | Executable-document validation and custom rules |
| [@gqqql/values](packages/values/README.md) | Variable, argument and scalar coercion |
| [@gqqql/execution](packages/execution/README.md) | Query, mutation, subscription and incremental execution |

## Conformance and limits

gqqql tracks the [GraphQL working draft](https://spec.graphql.org/draft/)
and uses the [September 2026 edition](https://spec.graphql.org/September2026/)
as its published reference. Ordinary native validation and execution errors
omit the source locations recommended by the specification. The shim targets
GraphQL.js 17.1 and doesn't support `graphql-jit` or Mercurius JIT mode.

In a local run on 16 December 2026 at `5b829c5e`, all 4,126 tests in the
default suite passed. In the separate [graphql-tla comparison](verification/README.md),
gqqql matched the reference on all 3,357 graded validation cases.
The remaining 13 cases had no specified verdict.

To repeat both checks, run these commands from the root of a
[source build](#building-from-source).

```sh
pnpm test
pnpm --filter ./verification run conformance:built
```

The [execution report](verification/reports/execution.json) records where
locations were missing. A separate suite runs the [published examples](verification/spec-examples/README.md)
against the rules they illustrate. Bounded [TLA+ models](packages/execution/tla/README.md)
explore schedules that are hard to reproduce in a test, such as cancelling
a subscription while the next event is in flight.

The [architecture map](packages/README.md) links each package to its design
notes. For local development, see [Contributing](CONTRIBUTING.md).

## License

[MIT](LICENSE.md). Package-specific notices accompany the
[shim](packages/graphql-js/LICENSE.md), [query parser](packages/query-parser/LICENSE.md),
[schema parser](packages/schema-parser/LICENSE.md) and [conformance reports](verification/reports/LICENSE.md).
