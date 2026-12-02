# Per-field shared-plan dispatch checks

Do not branch on shared-plan state in the ordinary resolver dispatch.
The variant tested against `983a5bc` put a plan check and an optional
indexed resolver binding in the field-dispatch path. Sharing the runner's
structural plan with direct execution raised warm Deep 18 throughput by
95.44% on Node 22 and 97.47% on Node 24, and fixed Multi-root by 33.72%
and 34.14%. The 16-pair contention-filtered comparison still found cold
regressions on both versions: Deep 18 fresh fell 1.36% and 2.73%, and
Multi-root random fell 2.17% and 4.45%. All four paired 95% intervals
were below zero. First sightings did not compile a retained plan, so
admission delay alone did not preserve the ordinary path.

Removing only the dispatch checks did not reliably recover the loss on
Node 24. The paired cold cost estimates were −68 ns for Deep 18 and
−53 ns for random Multi-root, with both 95% intervals spanning zero.

## Document sighting costs

Do not attach a separately allocated sighting object with a property
descriptor after parsing. Removing that mark from the split executor
saved 349 ns [40, 659] on Node 24 Deep 18 fresh. Do not record every
first sighting in the plan WeakMap. With the same parser provenance
slot, the entry-time WeakMap variant lost 231 ns [40, 422] on Node 22
random Multi-root and 346 ns [155, 538] on Node 24 fresh Deep 18
against `983a5bc`. Runner-only observation left the direct warm rows
at baseline, so it did not replace direct admission.
