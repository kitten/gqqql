# Shared-plan dispatch alternatives

- **Depth-first dispatch.** Reject before timing. Dispatching a child
  ahead of its parent's siblings can invoke a resolver that a later
  non-null sibling failure would have invalidated. A promise handoff
  cannot undo calls or errors already observed.
- **Cursor checks in the ordinary engine.** This gained 36.4% and 42.7%
  on warm Deep 18 on Node 22 and 24. On Node 24 fresh Deep 18 it lost
  1.73% (95% interval −2.63% to −0.84%, about 291 ns per request) in
  16 mirrored pairs. The modified scheduler charged misses for checks
  that could never select a prepared group.
- **Unconditional cursor with replaying handoff.** Fixed Multi-root never
  drained a cursor group. It staged a group, encountered a competing
  group, and replayed the first one through enqueue. Adding the cursor
  to direct reads cost 35.6 ns per request on Node 24 (95% interval
  9.2 to 62.0 ns) across 16 mirrored pairs. Handing the group directly
  to the queue removed the replay but still cost 28.6 ns on Node 22
  versus the ordinary baseline (95% interval 10.4 to 46.8 ns). Select
  the cursor at recipe entry only for eligible root shapes as described
  in [LLP 0009](../0009-execution.guide.md#executor).
