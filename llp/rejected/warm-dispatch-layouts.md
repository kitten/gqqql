# Warm dispatch layouts

These designs were compared against the existing prepared executor in six
contention-filtered mirrored pairs per workload on Node 22.23.5 and 24.22.2.
Changes below are paired throughput estimates and 95% intervals.

| Variant | Warm Deep 18 on Node 22 | Warm Deep 18 on Node 24 |
|---|---:|---:|
| Store property and leaf classification on frozen field records | +1.95% [−1.09%, +5.09%] | +0.36% [−1.01%, +1.74%] |
| Reuse ready-group frames and clear their record arrays | −13.28% [−14.45%, −12.09%] | −12.77% [−13.85%, −11.67%] |
| Move batch handling out of the ordinary dispatch method | −0.58% [−2.59%, +1.48%] | +0.89% [−1.15%, +2.96%] |
| Pass shared empty arguments directly instead of reading a success result | −0.59% [−3.40%, +2.31%] | −0.41% [−3.72%, +3.00%] |

Reusing the mutable cursor frames added about 507 ns and 448 ns per warm
Deep 18 request. The other variants did not establish a gain on both nodes.
Walk the existing frozen groups and fields by index instead
([LLP 0009](../0009-execution.guide.md#executor)).
