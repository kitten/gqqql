# Specialised validation child walk

The standard validation walk tried named executable-node child reads in
place of the generic child table, with the same enter/leave order and
the generic fallback for other syntax. This removes keyed child reads
and runtime array discrimination, but duplicates the child order and
needs a second traversal definition to maintain.

Four accepted, contention-filtered mirrored pairs per row against
`ab54aec` used unique source text in both fresh and random modes. Values
are paired throughput changes and 95% confidence intervals.

| Row | Node 22.23.5 | Node 24.22.2 |
| --- | ---: | ---: |
| Multi-root random | −0.08% [−3.38%, +3.34%] | +1.19% [−1.73%, +4.19%] |
| Deep 18 random | +2.89% [+0.12%, +5.74%] | +2.92% [−0.18%, +6.12%] |
| Wide fresh | −2.03% [−8.74%, +5.18%] | −0.30% [−1.39%, +0.81%] |
| Hello fresh | +1.27% [−4.71%, +7.63%] | +1.19% [−3.09%, +5.65%] |
| Deep 18 warm | +0.45% [−0.80%, +1.71%] | — |
| Multi-root fixed | — | −0.04% [−4.18%, +4.27%] |
| Hello decoded fresh | −1.82% [−7.32%, +4.00%] | — |
| Node POST fresh | — | +0.14% [−2.85%, +3.23%] |

The Deep 18 result did not carry over to Multi-root. Wide fresh on Node
22 took about 1.11 µs longer per request by paired median, although its
throughput interval includes zero. Keep one child-order table. The
performance screen did not justify maintaining the second traversal.
