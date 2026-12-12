# Compact fields and recyclable execution rows

Rejected getter-backed request fields and parallel recyclable queue columns.
Both used request-local singleton/type indices without changing resolver
signatures, execution order or deadlines.

- Compact fields held the AST field, child scope and schema descriptor behind
  seven getters. Cold execution polluted shared dispatch feedback: Node 24
  inlined all seven getters even when warm prepared dispatch saw none.
- Indexed rows also changed public `plan().scopes` to a compact singleton map.
  Three mirrored pairs found warm Deep 18 losses of 4.63%/8.02% and fixed
  Multi-root losses of 7.76%/9.58% on Node 22/24. Complexity and public shape
  changes were unjustified.

Direct-record follow-up removed getter inlines: optimized dispatch was 7,120
bytes versus 7,112 baseline and 7,344 with getters. Random Deep 18 allocation
fell from 21,295/21,336 to 17,680/17,790 B/request. Across 16 mirrored pairs,
fresh Deep 18 gained 13.58%/14.77%, but the indexed-root variant regressed
Node 22 fresh Hello by 2.27% [−3.86%, −0.66%] and decoded Hello by 1.63%
[−2.56%, −0.68%]. Keeping the original root and indexing only child scopes
cleared those guards. Request-specific completion/resolver state stayed local.
