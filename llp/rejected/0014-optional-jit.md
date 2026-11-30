# LLP 0014: Optional JIT

The project evaluated generated projection and completion alongside the
breadth interpreter. The general JIT prototype retained per-item execution
state and did not provide a consistent gain across synchronous, asynchronous,
batch and cold workloads. Compilation frequently cost more than it saved.

A fixed-shape scaled retrial removed positions from a closed projection
and showed gains with both closures and generated code. That control
excluded parts of the general execution contract, including application
callbacks, custom coercion, iterators, error propagation, cancellation
and staged delivery. Generated functions also require a runtime that
allows dynamic compilation. The proposal was rejected and the workspace
has no JIT package.

The original LLP, control scripts and evidence are available in Git at
`d0df92f`. The active executor contract is in
[LLP 0009](../0009-execution.guide.md).
