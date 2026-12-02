# gqqql

Codename for a GraphQL implementation in TypeScript that can replace
graphql-js. It aims at full conformance with the GraphQL specification. It
tracks the working draft, with the September 2026 edition as the
published-edition reference. Its two top goals are correctness and high
performance. "Reference implementation" means the correctness goal; gqqql
does not aim to be the GraphQL Foundation's official implementation.
License: MIT. See the notices for the [GraphQL.js shim](packages/graphql-js/LICENSE.md),
[query parser](packages/query-parser/LICENSE.md) and [conformance reports](verification/reports/LICENSE.md).

The workspace includes executable and SDL parsing, AST printing and
visitors, schema and document validation, introspection, coordinate
resolution, value coercion, and non-incremental query, mutation and
subscription execution, opt-in incremental delivery, and a Fetch API runner
with Node HTTP, decoded-operation and WebSocket entry points. The LLPs
govern the implementation:

- `llp/`: the specification of the project (LLP map in `packages/README.md`).
- `llp/rejected/`: archived alternatives.
- `docs/support/`: maintained requirements and reference notes.
- `AGENTS.md`: rules for whoever implements the plans.

Start with `docs/support/requirements.md`, then LLP 0000 and LLP 0001.

## Clean-clone quickstart

Use Node.js 22 or newer and the pnpm version pinned in `package.json`.
From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run build
pnpm run bench
```

The tests do not require a prior build. The benchmark command runs the
default short suite. See the [verification guide](verification/README.md)
for the conformance checks.
