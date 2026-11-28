# Continuous performance trials

Baseline `22d3183`, built ESM on Apple M3 Ultra with Node 22.23.5. CPU and
heap profiles use warm workloads from LLP 0013. Candidate decisions use
paired runs in baseline/candidate/candidate/baseline order. Changes to
request guarantees or observable results are excluded from comparisons.

## SHA-256 registration barrier

Rejected. The candidate cleared the registration promise only after every
digest succeeded. A rejection kept the barrier in place, and all seven
trusted-document tests passed. The digest and the first request still had
to finish before timing the warmed requests.

Each workload verified both status and response bytes. Rates are medians
and observed ranges in operations per second, with ten 300 ms samples per
variant after warmup and workload-order rotation.

| Warm Fetch GET | Baseline | Candidate | Median change |
|---|---:|---:|---:|
| SHA-256 ID | 134,531 (120,619–137,810) | 134,770 (127,701–138,643) | +0.2% |
| Host ID in a registry with digests | 142,172 (139,492–144,372) | 140,696 (135,724–144,831) | −1.0% |
| Host ID without digests | 144,033 (127,555–145,029) | 141,386 (136,829–144,631) | −1.8% |
| Ordinary query control | 136,972 (118,283–139,604) | 136,033 (129,344–140,647) | −0.7% |

The SHA-256 case and both untouched controls overlap substantially. That
does not establish a win for maintaining a mutable registration barrier.
