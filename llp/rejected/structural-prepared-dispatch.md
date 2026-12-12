# Structural prepared-dispatch alternatives

Six mirrored Node 22/24 pairs rejected two layouts:

- A single-target cursor kept the first target/metadata in request slots and
  allocated an array only for subsequent targets. Synchronous dispatch reused
  a one-element array before ordinary queue handoff. Warm Deep 18 did not
  improve materially; fresh Deep 18 on Node 24 regressed 2.02%
  [−3.11%, −0.93%].
- A shared resolver-view frame retained request-wide metadata behind an extra
  dereference, while keeping separate callback views and lazy signal slots.
  No clear throughput gain justified it.

A typed position arena was not prototyped: escaped views, list positions,
pending tickets and null propagation require stable ancestry across queue
handoff, making replacement disproportionate to the scheduler saving.

Prepared dispatch descriptors instead preserved live resolver lookup and the
queue, gaining 28.97%/30.51% on warm Deep 18 (about 686/669 ns per request).
See [LLP 0009](../0009-execution.guide.md#executor).
