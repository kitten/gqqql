# Structural prepared-dispatch alternatives

Compared prepared dispatch designs against `320a48e` in six accepted
contention-filtered mirrored pairs per row. The entries report paired
throughput changes and 95% intervals on Node 22.23.5 and 24.22.2.

| Row | Node | Single-target cursor | Shared view frame |
|---|---:|---:|---:|
| Deep 18 warm | 22 | +1.42% [-1.16, +4.07] | +1.17% [-1.11, +3.51] |
| Deep 18 warm | 24 | -0.22% [-2.19, +1.79] | +1.18% [-0.49, +2.89] |
| Deep 18 fresh | 22 | +0.09% [-2.05, +2.27] | -0.44% [-2.44, +1.60] |
| Deep 18 fresh | 24 | -2.02% [-3.11, -0.93] | +0.83% [-0.74, +2.43] |
| Multi-root fixed | 22 | -0.14% [-2.66, +2.44] | +0.86% [-1.24, +3.00] |
| Multi-root fixed | 24 | +0.29% [-0.72, +1.31] | +0.61% [-1.82, +3.09] |
| Multi-root random | 22 | +1.21% [-2.74, +5.32] | +0.09% [-1.18, +1.39] |
| Multi-root random | 24 | -0.25% [-3.00, +2.58] | -1.07% [-6.23, +4.38] |
| Hello decoded fresh | 22 | +0.23% [-1.63, +2.12] | +0.06% [-2.86, +3.08] |
| Node POST fresh | 24 | -2.88% [-8.80, +3.42] | +3.67% [-3.95, +11.89] |

- **Single-target cursor.** Store a group's first target and its dispatch
  metadata in dedicated request-local slots. Allocate a record array only
  when another target joins the group. Reuse a one-element array inside
  synchronous dispatch and hand off to the ordinary queue at the usual
  boundaries. This did not materially help warm Deep 18 and slowed fresh
  Deep 18 on Node 24.
- **Shared resolver-view frame.** Keep variables, the signal registry and
  other request-wide metadata in one frame. Allocate a separate view for
  each rich callback and allocate signal slots when requested. This added
  a frame dereference for metadata without a clear throughput gain.
- **Indexed position arena.** Do not prototype a typed index arena in this
  round. Escaped rich resolver views, list positions, pending tickets and
  null propagation all need stable ancestry through the ordinary queue
  handoff. Replacing positions across those boundaries was disproportionate
  to the scheduler work it could remove. No timings were taken.

Prepared dispatch descriptors clear the screen without moving live resolver
lookups or changing the queue. They measured +28.97% [+26.43%, +31.56%]
and +30.51% [+26.87%, +34.24%] on warm Deep 18, about 686 ns and
669 ns saved per request. See [LLP 0009](../0009-execution.guide.md#executor).
