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

## Pathless default validation walk

Rejected. The candidate added an opt-in visitor mode without path tracking
and used it only for built-in validation rules. Custom rules continued to
receive the full path. The edit targeted the shared walk, which sampled
48.0% of CPU time on wide validation.

Six 230 ms samples per variant showed wide validation at 17,396 baseline
and 17,325 candidate ops/s (−0.4%). Deep validation changed from 10,019
to 10,176 (+1.6%), overlapping fragments from 4,664 to 4,736 (+1.5%), and
cross-fragment variables from 3,592 to 3,567 (−0.7%). Invalid selections
changed −0.4% and the directive/input fixture changed −0.2%. The
standalone field-merging control, whose code was identical, moved +2.4%.
Warm Fetch POST moved +5.7%, even though warm requests reuse the validation
result and bypass the edited path. Neither the mixed results nor the control
support adding an opt-out API.
