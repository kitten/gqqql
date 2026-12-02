# Additional document memo stores

Rejected retaining shim document routing, editable-AST snapshots, operation
indexes, and variable layout and coercion memos. A host that retains the ASTs
also keeps their weak keys reachable. Shim provenance and view associations
are separate and preserve AST identity.

Rejected memoising input coercers by variable type nodes in the schema
compiler and keeping separate HTTP and WebSocket validation verdict stores.
Successful standard validation is stamped on the parsed value with its
matching proof. Trusted admission retains source and readiness, not an AST.

These stores let repeated documents skip work that fresh queries still pay
for. This rejection does not apply to the capped native structural plan,
which reuses immutable selections without retaining request state.
