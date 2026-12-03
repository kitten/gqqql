# Compact fields and recyclable execution rows

The indexed scope trial used by both variants keeps singleton selection
sets and first concrete-type groups in request-local indices. Neither
variant changed resolver signatures, execution ordering, or deadlines.

- **Getter-backed fields.** Compact request field records held the AST
  field, child scope and a schema-owned descriptor. Seven property
  getters were inlined into the common resolver dispatch after cold
  collection used this shape on Node 24. Prepared fields were already
  plain records, but the dispatcher did not have independent type
  feedback for them. Use direct properties on both paths instead.
- **Indexed rows and compact public plans.** Parallel request-local
  columns held the source, result record and position references for
  recyclable queue slots. The variant also replaced the public
  `plan().scopes` trie with an indexed singleton map and exposed the
  compact root scope. It did not improve the cold result over the
  compact-field trial and clearly regressed warm execution, so neither
  change justified its extra complexity or the public shape change.

Screen versus `9a924ef`, three contention-filtered mirrored blocks.
Random documents were unique per request. Each cell is the paired
throughput change and its 95% confidence interval.

| Row | Node | Getter-backed fields | Indexed rows and compact public plan |
| --- | ---: | ---: | ---: |
| Deep 18 random | 22 | +13.01% [+7.63%, +18.66%] | +9.75% [+0.31%, +20.08%] |
| Deep 18 random | 24 | +14.52% [+4.28%, +25.77%] | +12.78% [+8.28%, +17.47%] |
| Deep 18 warm | 22 | −4.01% [−18.54%, +13.11%] | −4.63% [−6.72%, −2.50%] |
| Deep 18 warm | 24 | +2.13% [−5.46%, +10.33%] | −8.02% [−10.84%, −5.11%] |
| Multi-root fixed | 22 | +0.06% [−0.41%, +0.52%] | −7.76% [−12.62%, −2.64%] |
| Multi-root fixed | 24 | −2.27% [−2.52%, −2.02%] | −9.58% [−12.49%, −6.58%] |

## Direct records with an indexed root

The direct-record follow-up keeps immutable facts at schema lifetime but
materialises own properties on cold and prepared field records alike.
The compact trial had seven getter inlines in Node 24's shared
`resolvePerObject`, even though an instrumented warm sample dispatched
624,883 fields without encountering a getter-backed record. The common
call sites had already seen compact records from cold execution. The same
1,559-byte bytecode body produced 7,112 bytes of optimised instructions
at baseline, 7,344 with getters, and 7,120 with direct records. None of the
seven getter inlines is present in the direct-record build.

In 10,000 sampled execution-only requests per arm, random Deep 18
allocation fell from 21,295 to 17,680 B/request on Node 22 and from
21,336 to 17,790 B/request on Node 24. Warm Deep 18 was essentially
unchanged. Completion and per-resolver state are request-specific and
were not shared. No public plan shape or queue recycling change is in
this variant.

The table covers 16 complete contention-filtered mirrored blocks against
`9a924ef`. Throughput is the arm median in ops/s. Change and interval
use the paired log ratios. The latency column is the median of the
paired inverse-throughput differences in ns/request.

| Row | Node | Baseline | Direct records | Paired change (95% CI) | Δ ns/request |
| --- | ---: | ---: | ---: | ---: | ---: |
| Deep 18 fresh | 22 | 42,572 | 48,308 | +13.58% [+12.15%, +15.03%] | -2782 |
| Deep 18 fresh | 24 | 43,807 | 50,172 | +14.77% [+13.87%, +15.68%] | -3037 |
| Deep 18 warm | 22 | 410,519 | 420,496 | +2.11% [+0.40%, +3.86%] | -43 |
| Deep 18 warm | 24 | 452,538 | 451,572 | -0.26% [-1.19%, +0.69%] | +8 |
| Deep 18 random | 22 | 42,291 | 47,454 | +13.18% [+12.40%, +13.96%] | -2807 |
| Deep 18 random | 24 | 43,556 | 49,770 | +14.53% [+13.53%, +15.54%] | -2902 |
| Hello fresh | 22 | 270,060 | 263,619 | -2.27% [-3.86%, -0.66%] | +57 |
| Hello fresh | 24 | 279,679 | 281,741 | +1.36% [-0.56%, +3.32%] | -49 |
| Hello decoded fresh | 22 | 259,055 | 254,491 | -1.63% [-2.56%, -0.68%] | +65 |
| Multi-root fixed | 22 | 657,957 | 656,907 | -0.50% [-1.66%, +0.68%] | +18 |
| Multi-root fixed | 24 | 680,605 | 678,527 | -0.38% [-1.50%, +0.75%] | +13 |
| Multi-root random | 22 | 85,259 | 88,297 | +2.53% [+0.53%, +4.57%] | -357 |
| Multi-root random | 24 | 86,156 | 89,255 | +2.90% [+1.63%, +4.19%] | -260 |
| Node POST fresh | 24 | 16,935 | 16,854 | -0.99% [-2.02%, +0.06%] | +258 |
| Wide fresh | 22 | 31,416 | 32,087 | +1.21% [+0.41%, +2.01%] | -282 |
| Wide fresh | 24 | 29,120 | 29,093 | -0.24% [-1.51%, +1.04%] | +66 |

The indexed-root variant regressed both fresh Hello rows on Node 22. The original-root variant retains indexing and metadata sharing for child scopes only. Keeping the original root scope and indexing child scopes instead cleared those two rows in the 16-pair confirmation.
