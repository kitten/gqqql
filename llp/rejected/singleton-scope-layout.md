# Direct singleton selection scopes

Rejected canonicalizing singleton selection sets directly in the request index,
bypassing the merged-scope trie and lazily materializing the observable list.
The trial left public plans, resolver views, positions, scheduling, callback
lifetimes, deadlines and admission unchanged.

Execution-only sampling of 10,000 random Deep 18 requests reduced allocation
from 18,411 to 17,550 B/request on Node 22 and 18,477 to 17,602 on Node 24.
Six mirrored pairs established no target throughput gain: −0.88%
[−3.06%, +1.36%] / −0.19% [−1.92%, +1.57%]. No guard interval was wholly
negative, but the 10% target on both runtimes was missed; the full landing
gate was not run.
