# Cross-request document memoisation

The project removed executor plan, coercion, feature-scan and field-schedule
memos keyed by document identity or its descendants. This includes input
coercers keyed by variable type nodes in the schema's compiler.
The shim removed document routing, editable-AST snapshots, operation
indexes, and variable layout and coercion memos. A bounded parse FIFO or a
host that retains ASTs kept the weak keys for those structures reachable.

HTTP and WebSocket no longer keep separate validation verdict stores. The
successful standard-validation stamp belongs to an immutable parsed value
and applies only to the schema it was checked against. Trusted registration
retains admitted source and readiness state. Shim provenance and view
associations preserve AST identity.

Reuse of arbitrary document identities made repeated-text benchmarks skip
work that fresh queries still paid for. The project chose bounded parsing
and request- or delivery-local execution work to limit retention and make
fresh-query throughput the public comparison.
