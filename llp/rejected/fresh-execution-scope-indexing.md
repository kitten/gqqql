# Fresh execution planning alternatives

Rejected the following request-local scope variants after paired Node 22/24
screens with unique random documents:

- Flat singleton index plus merged-sequence trie saved 1.3–1.4 KB per Deep 18
  request, but changed public `plan()` shape and had negative Multi-root estimates.
- Lazy child links saved 0.54–0.55 KB without type changes, but did not establish
  a throughput gain; Wide and Multi-root estimates were mixed.
- Reusing the parser's standard-grammar brand to skip fragment-argument scanning
  established no gain on either random workload.
- Direct concrete-field lookup, with schema fallback for underscore names,
  failed its 16-pair confirmation. Random Multi-root on Node 24 regressed
  1.10% [−1.74%, −0.45%]; other target intervals included zero.
