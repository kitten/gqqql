# Prepared plan milestone measurements

Each row is an independent comparison against the named baseline. It uses
16 accepted mirrored pairs with the benchmark harness's contention filter.
Values are the paired throughput change and its 95% confidence interval.
N22 is Node 22.23.5 and N24 is Node 24.22.2. The warm arm reuses a parsed
document. Fresh Deep 18 and random Multi-root do not reuse its plan.

The changes cover the native structural plan, variable-argument recipes,
a prepared breadth cursor, prepared scalar completion and indexed dispatch,
in that order. Do not multiply the rows or use them as current absolute
throughput measurements.

## Warm with reuse

| Baseline → result | Deep 18 N22 | Deep 18 N24 | Multi-root fixed N22 | Multi-root fixed N24 |
|---|---:|---:|---:|---:|
| `983a5bc` → `168d510` | +85.37% [+82.24%, +88.56%] | +89.82% [+86.75%, +92.94%] | +33.79% [+32.13%, +35.46%] | +33.86% [+32.43%, +35.31%] |
| `168d510` → `c02bd8b` | +0.44% [−1.29%, +2.21%] | +0.39% [−0.89%, +1.69%] | +8.99% [+7.95%, +10.05%] | +12.11% [+10.50%, +13.75%] |
| `c02bd8b` → `3175b06` | +39.37% [+37.39%, +41.37%] | +42.29% [+40.98%, +43.60%] | +1.22% [+0.16%, +2.30%] | +0.86% [+0.09%, +1.65%] |
| `3175b06` → `e236c65` | +0.43% [−1.41%, +2.31%] | −0.10% [−1.20%, +1.00%] | +6.56% [+5.14%, +7.99%] | +8.38% [+6.62%, +10.17%] |
| `e236c65` → `11f717f` | +10.25% [+8.65%, +11.86%] | +9.28% [+8.36%, +10.21%] | +0.13% [−1.10%, +1.38%] | +1.16% [−0.48%, +2.84%] |

## Fresh and random guards

| Baseline → result | Deep 18 fresh N22 | Deep 18 fresh N24 | Multi-root random N22 | Multi-root random N24 |
|---|---:|---:|---:|---:|
| `983a5bc` → `168d510` | +1.07% [−0.40%, +2.56%] | +0.40% [−1.17%, +1.99%] | +1.83% [−0.23%, +3.93%] | +0.63% [−0.45%, +1.72%] |
| `168d510` → `c02bd8b` | −0.03% [−2.28%, +2.26%] | +0.89% [−0.23%, +2.02%] | +1.15% [−1.15%, +3.50%] | +0.08% [−0.73%, +0.88%] |
| `c02bd8b` → `3175b06` | +0.27% [−1.22%, +1.78%] | +0.57% [−0.58%, +1.73%] | −1.27% [−3.12%, +0.61%] | −0.09% [−1.17%, +0.99%] |
| `3175b06` → `e236c65` | −0.44% [−2.07%, +1.22%] | +1.30% [−0.36%, +2.98%] | −0.74% [−2.06%, +0.60%] | −0.45% [−1.96%, +1.08%] |
| `e236c65` → `11f717f` | −0.77% [−1.67%, +0.14%] | +0.17% [−0.96%, +1.32%] | +0.31% [−0.84%, +1.48%] | −0.31% [−1.96%, +1.37%] |
