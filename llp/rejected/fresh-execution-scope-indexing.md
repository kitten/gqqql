# Fresh execution planning alternatives

Trialled on `d7d0ef3` with unique random documents and four accepted mirrored
blocks per row. Table entries are paired throughput changes and their 95%
confidence intervals.

- The flat index stored one-selection-set scopes directly and kept a
  separate trie for merged sequences. It saved about 1.3–1.4 KB of sampled
  execution allocations per Deep 18 request, but changed the scope index
  exposed by `plan()` and had negative Multi-root point estimates.
- Lazy links allocated a child map only when another set extended the
  sequence. They kept the existing type declarations and saved about
  0.54–0.55 KB per Deep 18 request. The screen did not show a clear
  throughput win, and the Wide and Multi-root point estimates were mixed.
- The grammar-proof trial read the standard parser's existing brand to skip
  the fragment-argument syntax scan without a new mark or cache. It did not
  show a clear gain on either random row.

The concrete-field trial read ordinary names directly from the known object
field map and sent underscore-prefixed names through the schema lookup.

| Row | Flat index | Lazy links | Grammar proof | Concrete field lookup |
| --- | ---: | ---: | ---: | ---: |
| Deep 18 random, Node 22 | +2.78% [-3.95%, +9.97%] | +3.78% [-2.94%, +10.97%] | +2.21% [-5.57%, +10.64%] | +2.48% [-4.06%, +9.48%] |
| Deep 18 random, Node 24 | +4.05% [+2.01%, +6.13%] | +1.58% [-0.46%, +3.67%] | +2.26% [-1.21%, +5.84%] | +1.88% [+0.18%, +3.62%] |
| Multi-root random, Node 22 | -3.03% [-8.02%, +2.23%] | -1.77% [-8.31%, +5.24%] | -0.67% [-3.86%, +2.62%] | -1.74% [-5.99%, +2.70%] |
| Multi-root random, Node 24 | -0.42% [-6.04%, +5.54%] | -0.33% [-3.22%, +2.64%] | +0.67% [-3.53%, +5.05%] | +1.37% [-4.12%, +7.18%] |
| Deep 18 warm, Node 22 | +0.42% [-6.69%, +8.08%] | -0.81% [-7.08%, +5.88%] | +0.37% [-1.64%, +2.41%] | +0.61% [-1.79%, +3.08%] |
| Deep 18 warm, Node 24 | +0.26% [-2.09%, +2.67%] | +0.87% [-1.91%, +3.72%] | +0.51% [-0.82%, +1.85%] | -0.97% [-3.71%, +1.85%] |
| Wide fresh, Node 22 | -0.78% [-8.51%, +7.60%] | -2.15% [-9.49%, +5.79%] | -1.47% [-6.03%, +3.31%] | +1.16% [-0.35%, +2.69%] |
| Hello decoded fresh, Node 22 | -0.07% [-5.52%, +5.70%] | -0.14% [-3.05%, +2.85%] | -1.23% [-4.18%, +1.82%] | -2.00% [-8.90%, +5.42%] |
| Node POST fresh, Node 24 | +1.16% [-0.71%, +3.06%] | +0.64% [-0.79%, +2.09%] | +1.48% [-1.46%, +4.51%] | +0.45% [-1.24%, +2.17%] |

## Concrete field lookup confirmation

The concrete-field lookup did not clear the confirmation gate.

| Row | Node | Accepted blocks | Baseline ops/s | Trial ops/s | Paired change (95% CI) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Deep 18 warm | 22 | 16 | 412,595 | 411,115 | -0.54% [-2.54%, +1.51%] |
| Deep 18 warm | 24 | 16 | 451,101 | 451,388 | +0.01% [-0.81%, +0.84%] |
| Deep 18 fresh | 22 | 16 | 42,326 | 42,529 | +0.44% [-0.82%, +1.72%] |
| Deep 18 fresh | 24 | 16 | 43,786 | 43,787 | +0.23% [-0.56%, +1.02%] |
| Deep 18 random | 22 | 16 | 42,422 | 42,546 | +0.17% [-1.16%, +1.52%] |
| Deep 18 random | 24 | 16 | 43,805 | 43,839 | +0.61% [-0.24%, +1.46%] |
| Multi-root fixed | 22 | 16 | 662,297 | 659,232 | -0.62% [-1.49%, +0.25%] |
| Multi-root fixed | 24 | 16 | 686,238 | 683,078 | -0.35% [-1.31%, +0.61%] |
| Multi-root random | 22 | 16 | 85,554 | 85,898 | +0.91% [-0.31%, +2.14%] |
| Multi-root random | 24 | 16 | 86,463 | 85,641 | -1.10% [-1.74%, -0.45%] |
| Wide fresh | 22 | 16 | 31,741 | 31,668 | +0.25% [-1.20%, +1.73%] |
| Wide fresh | 24 | 16 | 29,038 | 29,183 | +0.53% [-0.59%, +1.66%] |
| Hello fresh | 22 | 16 | 265,333 | 267,500 | +1.24% [-1.62%, +4.18%] |
| Hello fresh | 24 | 16 | 282,725 | 283,138 | +0.22% [-1.11%, +1.57%] |
| Hello decoded fresh | 22 | 16 | 255,259 | 259,279 | +1.51% [+0.48%, +2.55%] |
| Node POST fresh | 24 | 16 | 16,873 | 16,811 | +0.01% [-0.96%, +0.99%] |
