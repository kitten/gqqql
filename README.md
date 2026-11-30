# gqqql

Codename for a GraphQL implementation in TypeScript that can replace
graphql-js. It aims at full conformance with the GraphQL specification. It
tracks the working draft, with the September 2026 edition as the
published-edition reference. Its two top goals are correctness and high
performance. "Reference implementation" means the correctness goal; gqqql
does not aim to be the GraphQL Foundation's official implementation.
License: MIT.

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
