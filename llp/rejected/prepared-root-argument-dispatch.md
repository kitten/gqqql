# Prepared root argument dispatch

Extending a prepared step to argument-bearing roots and concrete-object
lists reused the existing argument coercer and completion path. It added
root-specific tagging and dispatch checks without saving enough work to
justify them. The smaller experiment used singleton field steps on the
ordinary breadth queue and left argument-bearing fields on the ordinary
dispatcher. Neither variant landed. The production dispatcher still uses
prepared field steps on the cursor ([LLP 0009](../0009-execution.guide.md#executor)).

Four accepted contention-filtered mirrored pairs per row against
`3268ea5` on Node 22.23.5 and 24.22.2. Entries are paired throughput
changes followed by the 95% confidence interval.

| Row | Node | Singleton groups | Prepared roots |
|---|---:|---:|---:|
| Deep 18 warm | 22 | -0.47% [-3.69, +2.87] | +1.69% [-2.84, +6.42] |
| Deep 18 warm | 24 | -0.80% [-3.20, +1.65] | -0.19% [-3.78, +3.54] |
| Deep 18 fresh | 22 | -0.03% [-0.76, +0.71] | -0.60% [-1.80, +0.62] |
| Deep 18 fresh | 24 | -0.52% [-2.36, +1.35] | +0.77% [-2.31, +3.94] |
| Multi-root fixed | 22 | +8.55% [+4.85, +12.39] | +8.13% [+5.85, +10.47] |
| Multi-root fixed | 24 | +7.96% [+0.97, +15.43] | +6.97% [+3.51, +10.55] |
| Multi-root random | 22 | -0.67% [-8.93, +8.33] | +0.33% [-0.47, +1.13] |
| Multi-root random | 24 | +0.23% [-3.45, +4.05] | +0.42% [-3.07, +4.05] |
| Hello decoded fresh | 22 | -0.18% [-5.11, +5.00] | +0.79% [-3.07, +4.81] |
| Node POST fresh | 24 | -0.39% [-3.74, +3.08] | +0.91% [-0.74, +2.59] |

Singleton steps saved about 117 ns and 104 ns per fixed Multi-root request
on Node 22 and 24. Extending the steps to argument-bearing roots and
lists saved about 108 ns and 92 ns. The screen does not establish an
incremental gain from the larger variant.

## Shared singleton entry

The first singleton dispatcher shared a new optional argument with the
already-landed cursor. It gained 7.97% [+6.45%, +9.51%] and 6.73%
[+5.72%, +7.76%] on fixed Multi-root in 16 accepted pairs, but lost 1.71%
[−2.73%, −0.68%] on warm Deep 18 on Node 24. The added parameter increased
that runtime's bytecode for the cursor's dispatch method from 922 to
952 bytes. The isolated follow-up selected singleton queue dispatch
separately to keep the existing cursor entry intact.


## Isolated singleton engine

An isolated subclass extended steps to ready fixed singleton groups on
the ordinary breadth queue before the first async yield. The existing
ordinary and cursor class definitions remained byte-identical in ESM and
CommonJS, and the cursor step's bytecode returned to 922 bytes. This
cleared the warm Deep 18 guard without broadening step eligibility for
argument-bearing fields.

| Row | Node 22 | Node 24 |
|---|---:|---:|
| Deep 18 warm | −0.72% [−2.11%, +0.69%] | −0.78% [−2.28%, +0.73%] |
| Deep 18 fresh | +1.75% [−0.14%, +3.69%] | −0.84% [−2.34%, +0.68%] |
| Multi-root fixed | +6.24% [+4.20%, +8.32%] | +6.79% [+4.72%, +8.89%] |
| Multi-root random | +0.16% [−1.19%, +1.52%] | +0.41% [−0.80%, +1.64%] |
| Hello decoded fresh | +0.15% [−2.86%, +3.26%] | — |
| Node POST fresh | — | −1.14% [−2.25%, −0.02%] |

The independent confirmation used 16 accepted mirrored pairs per row
against the same baseline. It saved 88 and 95 ns per fixed Multi-root
request by paired median. Node 24 fresh Node POST missed the guard by
0.02 percentage points at the upper bound, about 417 ns slower per
request by paired median, and does not select this subclass. The cause
was not isolated. Do not ship the candidate on this result.
