# LLP 0011 benchmark measurements

Measured from built entry points at `3a67417`, with Node 22.23.5 and
Vitest 4.1.12 on an Apple M3 Ultra, arm64 Darwin 27.0.0, low-power mode off.
Each case used 250 ms warmup and 500 ms measurement. Native gqqql and Yoga
with graphql-js 17.1.0 ran together. Yoga 6.1.1 with the packed shim ran
immediately afterwards in a separate pnpm override fixture. The shim
fixture uses Envelop's `useEngine` to call gqqql. Figures describe this
session and these warm Fetch workloads. Allocation and GC were not sampled.

| Fetch workload | Implementation | Ops/s | Median µs | p75 µs | p99 µs | Samples |
|---|---|---:|---:|---:|---:|---:|
| GET simple query | gqqql runner | 104,321 | 8.625 | 8.792 | 14.042 | 52,184 |
| GET simple query | Yoga + graphql-js | 62,582 | 15.292 | 15.542 | 21.208 | 31,292 |
| GET simple query | Yoga + shim | 41,681 | 19.625 | 21.416 | 47.167 | 20,841 |
| POST variables and async list | gqqql runner | 52,824 | 16.708 | 16.958 | 28.084 | 26,412 |
| POST variables and async list | Yoga + graphql-js | 29,033 | 32.334 | 32.833 | 49.917 | 14,517 |
| POST variables and async list | Yoga + shim | 21,313 | 40.000 | 44.666 | 128.666 | 10,657 |

## Boundary workloads

The cold schema case creates a fresh schema identity around the same native
metadata and reads a field. The warm case reuses the same view. Resolver
info cases measure complete, warmed shim execution with and without reading
the compatibility fields. They use the same document, variable values and
response.

| Workload | Ops/s | Median µs | p75 µs | p99 µs | Samples |
|---|---:|---:|---:|---:|---:|
| Native AST to editable document | 584,634 | 1.667 | 1.667 | 2.292 | 292,317 |
| Editable document to native | 1,056,765 | 0.916 | 0.917 | 1.334 | 528,383 |
| Lazy document to cached native | 27,058,766 | 0.042 | 0.042 | 0.042 | 13,529,384 |
| Wrap fresh schema identity and read field | 140,105 | 4.542 | 4.666 | 6.416 | 70,053 |
| Read cached schema view | 15,285,183 | 0.083 | 0.083 | 0.084 | 7,642,592 |
| Construct GraphQLError view | 277,317 | 3.417 | 3.500 | 4.750 | 138,659 |
| Format cached GraphQLError | 18,497,971 | 0.042 | 0.042 | 0.084 | 9,248,986 |
| Execution with default property access | 180,381 | 3.416 | 3.500 | 7.459 | 90,319 |
| Execution reading resolver info | 129,778 | 5.416 | 5.542 | 11.042 | 64,889 |

Reproduction commands are in [LLP 0013](../../llp/0013-benchmark-harness.guide.md).
