# Prepared root argument dispatch

Rejected extending prepared steps to argument-bearing roots and concrete-object
lists: extra tags and dispatch checks added no incremental benefit over singleton
steps on the breadth queue. Four mirrored Node 22/24 pairs saved 117/104 ns on
fixed Multi-root with singleton steps, versus 108/92 ns with prepared roots.
See [LLP 0009](../0009-execution.guide.md#executor) for current dispatch.

A shared singleton entry gained 7.97%/6.73% on fixed Multi-root across 16 pairs
but regressed warm Deep 18 on Node 24 by 1.71% [−2.73%, −0.68%]. Its optional
argument grew cursor bytecode from 922 to 952 bytes.

An isolated singleton-engine subclass restored the 922-byte cursor and cleared
that guard, saving 88/95 ns on fixed Multi-root. It still failed fresh Node POST
on Node 24: −1.14% [−2.25%, −0.02%], about 417 ns slower. The cause was not
isolated; neither variant shipped.
