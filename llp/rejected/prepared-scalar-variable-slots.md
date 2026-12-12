# Prepared scalar variable slots

Rejected immutable scalar slots in the bounded operation recipe. The slots held
names, scalar types, nullability and primitive defaults, while per-request own
reads, coercion, error paths and deadlines remained unchanged. Other inputs
used the ordinary compiler.

Eight mirrored Node 22/24 pairs found warm Multi-root gains only on Node 22.
Node 22 warm Deep 18 regressed 1.54% [−3.02%, −0.03%], and random Deep 18
regressed 0.92% [−1.61%, −0.22%] despite having no variables or reused plan.
Preparation bytecode grew from 522 to 551 bytes without a lost operation-entry
inline; the cause of the random loss was not established.

Execution-only allocation fell from 4,735 to 4,115 B/request on Node 22 and
4,556 to 3,931 on Node 24 for warm Multi-root. Random allocation was nearly
unchanged. Lower allocation did not establish a throughput win on both runtimes.
