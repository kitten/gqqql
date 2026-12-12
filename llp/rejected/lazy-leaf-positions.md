# Shared resolver frame and lazy leaf positions

Rejected a request-wide resolver frame with lazy leaf positions. It kept
breadth scheduling, distinct callback views and existing timed/staged/batch
positions, but made views survive escape analysis. Deep 18 constructed 19
instead of 37 positions yet allocated about 1.7 KB more per request; Node 24
optimized dispatch grew from 4,624 to 6,004 bytes.

Six contention-filtered mirrored pairs on Node 22/24 found warm Deep 18
changes of −4.32% [−7.26%, −1.30%] / −2.50% [−5.51%, +0.60%]. Random
Multi-root on Node 22 and warm Flat 50,000 callbacks on Node 24 also regressed.
Fewer constructor calls did not imply fewer physical allocations. A retrial
must preserve elimination of unused resolver views.

An earlier flat prepared scheduling tape, with ordinary views and positions,
separately regressed warm Deep 18 by 15.23% / 15.66%. A packed-shim control
found no clear warm Flat 50,000 callback change: −0.18% [−2.06%, +1.73%].
