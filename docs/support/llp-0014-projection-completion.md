# Optional JIT projection and completion

Measured 2026-11-28 from interpreter revision `89cc671`, following the interpreted optimisations and the
direct Node adapter. Scope comes from
[the interpreted hotspot report](interpreted-hotspots.md#interpreter-and-generated-execution).

## What the prototype tested

After validating the document against the schema, the compiler collected
field groups for the operation's concrete selection scopes. The generated
group calls embed the ordered fields, response keys, and nullability.
Generated completion resolves the known leaf or object handler or emits a
loop for a known list item type. The closure control precomputes the same
groups and type choices and dispatches through JavaScript closures.
Both use the same resolver invocation, lifecycle, positions, lazy loading,
settlement, and error propagation as the existing breadth engine. Abstract
completion uses the existing resolver. Incremental delivery keeps its
partition, scheduler, and publication and can use specialised completion
for fields whose types are known. Subscription source and publication
keep the existing path. Generated code handles eligible event selections.
Variable-driven inclusion and documents failing full validation use the
interpreter. Every timed execution fixture used generated projection.

Only the prototype JIT package called `new Function`. The source consists
of fixed templates, numeric indexes into compiler-owned tables, and
escaped response keys from the validated plan. Query text, variables and
resolver values never become JavaScript source. Browser policies that
block string compilation via `script-src` also block this constructor.
Workers can permit it during startup via a compatibility flag and still
disallow the request-time path tested here. Node's
`--disallow-code-generation-from-strings` is a local check of that condition.
[Content Security Policy Level 3](https://www.w3.org/TR/CSP3/#can-compile-strings),
[Cloudflare Workers JavaScript standards](https://developers.cloudflare.com/workers/runtime-apis/web-standards/#javascript-standards),
[Cloudflare's startup-only flag](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#enable-eval-during-startup).

## Method

The same Apple M3 Ultra used for the prior passes ran Node 22.23.5, arm64
Darwin 27.0.0, with Low Power Mode off. LLP 0013's built ESM measurement
harness checked fixture output before timing, then rotated the execution
variants over three 100 ms sample windows. Each prepared fixture used the
same schema, document text, variables, resolver functions and expected
data. Native batch fixtures use the batch resolver contract. The pinned
reference execution variants use their own per-object resolver contract.
`graphql-jit@0.10.1` has no equivalent for native lazy loading or batch.
Generated cold recompiles against the prepared schema and AST, including
the validation admission check, in each timed call. Warm reuses the
compiled function by schema, document and operation identity. The
`graphql-jit` compile-and-run column charges `compileQuery` against its
prepared schema and AST, with validation outside that call. The
interpreter uses its ordinary warm plan path throughout.

## Execution results

Every one of the 34 execution shapes ran in synchronous and asynchronous
per-object and batch modes. The 808 timed variants include 136 rows each
for the interpreter, warm generated code, compile-and-run and closures.
The reference rows cover 66 per-object cases each for graphql-js 16 and
17 and warm and compile-and-run graphql-jit. The lazy field uses a native
loader, so it has no reference counterpart.

| Mode | Generated vs interpreter, median | Closure control vs interpreter, median | Generate and run vs interpreter, median | graphql-jit warm / compile and run vs interpreter, median |
|---|---:|---:|---:|---:|
| Sync per-object | −3.5% | −5.3% | −82.7% | +989.0% / −86.0% |
| Async per-object | −15.2% | −6.8% | −81.2% | +538.8% / −85.0% |
| Sync batch | +19.4% | +18.2% | −76.8% | — |
| Async batch | +14.3% | +13.7% | −75.4% | — |

The median above treats each shape equally. Compile and run was slower in
133 of the 136 native rows. The three positive throughput results were flat 1,000 sync batch and
the lazy-list sync batch and async per-object variants.
The reference's warm advantage shows the headroom in its execution model.
It exercises a different resolver contract and omits gqqql's batch and
lazy modes. The comparison alone cannot attribute that advantage to
projection or completion.

Promising warm rows were repeated in three fresh processes, each with
three 240 ms windows. Variant order rotated across and within the
processes. Two independently loaded copies of the same built interpreter
provide a control for process and V8 effects. Values
below are the median throughput across those nine windows except the
last two columns, which give the median of per-window ratios.

| Workload | Interpreter ops/s | Duplicate ops/s | Generated ops/s | Closures ops/s | Generated over closures | Duplicate over interpreter |
|---|---:|---:|---:|---:|---:|---:|
| Flat 100, sync batch | 24,223 | 24,090 | 30,384 | 29,467 | +2.7% | −0.5% |
| Flat 1,000, sync batch | 2,635 | 2,648 | 3,308 | 3,194 | +3.5% | +0.7% |
| Flat 10,000, sync per-object | 116 | 128 | 158 | 187 | −17.6% | +4.0% |
| Tree in list 18 × 10, sync batch | 10,203 | 10,271 | 12,094 | 11,734 | +1.0% | +0.8% |
| Deep narrow 4, sync batch | 130,507 | 131,645 | 156,972 | 155,578 | +1.3% | +0.8% |
| Deep narrow 18, sync per-object | 36,366 | 36,331 | 56,064 | 54,532 | +2.4% | +1.0% |
| Few resolvers, sync per-object | 102,248 | 107,385 | 122,326 | 116,668 | +3.6% | +4.2% |
| Many resolvers, sync per-object | 63,812 | 56,252 | 75,657 | 76,105 | +1.4% | +0.6% |

The initial +44.2% generated advantage over closures on flat 1,000
sync batch fell to a +3.5% paired median with longer windows. The
individual ratios ranged from −0.5% to +7.5%, and the duplicate
interpreter ranged from −5.8% to +5.4%. Flat 100 showed a small uplift
in eight of nine windows. The result supports precomputing field groups
and completion choices. It leaves a small incremental benefit from
source generation and a substantial async per-object cost. The generated
path still builds position and parent arrays, invokes the shared resolver
path and performs the runtime checks needed for lazy values, promises,
and error propagation.

The compile break-even estimate uses median latency. If warm compiled
execution saves time per request, the reuse count is the first integer
greater than `(cold − warm) / (interpreted − warm)`. The initial execution
matrix estimated 2 calls for flat 1,000 sync batch, 9 for deep narrow 18
sync per-object, and 32 for few resolvers sync per-object. Those figures
compare with the interpreter and include validation on the compile side.
They do not establish payback over closures. In the comparable
`graphql-jit` rows, flat 1 sync per-object took about 14 calls to repay
compile, while flat 10,000 sync per-object was already ahead on its first
call. Medians describe that benchmark's distribution and cannot guarantee
payback for live requests.

## Allocation and CPU

LLP 0013's V8 sampling profiler ran separate 350 ms CPU and allocation
windows after warmup. The values below are sampled JavaScript bytes per
operation, rounded to the nearest KiB. Code-space memory is outside the
allocation sampler.

| Sync per-object | Interpreter | Generated | Closures | Generate and run | graphql-jit warm |
|---|---:|---:|---:|---:|---:|
| Flat 1 | 10 | 7 | 7 | 66 | 2 |
| Flat 10,000 | 19,378 | 17,869 | 15,689 | 18,813 | 11,849 |
| Deep narrow 18 | 93 | 65 | 63 | 221 | 29 |
| Introspection | 77 | 58 | 54 | 228 | 43 |
| Few resolvers | 37 | 27 | 25 | 163 | 5 |
| Nested arrays | 1,410 | 1,231 | 1,138 | 1,485 | 793 |

Interpreter profiles often included field merging or generic completion.
Generated profiles put more of their time in the shared field and
resolver paths. On flat 10,000, resolver metadata and garbage collection
remained among the top sampled frames in the generated engine. The
closure control allocated fewer sampled bytes than code generation on
all six listed rows. In graphql-jit, the generated map handlers show
up in both the wide-list and nested-array samples. It avoids more
allocation than this prototype, which preserves gqqql's resolver fields,
response positions and breadth work records.

## Reproduce the experiment

The local branch `@kitten/experiment/llp-0014-projection-completion`
contains the prototype and fixture wiring. The initial experiment is
`0d8b180`. The last timing driver is `8db0640`. Use a separate clean checkout of `89cc671` for the interpreter.
Run `pnpm install --frozen-lockfile` and `pnpm run build` in each checkout.
Set `GQQQL_JIT_BASELINE` to the absolute path to the baseline's
`packages/execution/dist/index.js` before running the execution matrix in
the experiment checkout.

```sh
GQQQL_MEASURE_MS=100 pnpm --filter ./bench run bench:measure execution execution.json
pnpm --filter ./bench exec node jit-coverage.mjs
pnpm --filter ./bench exec node jit-parity.mjs
pnpm --filter ./bench exec node --disallow-code-generation-from-strings jit-parity.mjs
NODE_OPTIONS="--import=$PWD/bench/jit-hooks.mjs" pnpm run verify:kit
pnpm exec node verification/spec-examples/generate.mjs "$SPEC_HTML"
pnpm run test:spec-examples
pnpm exec vitest run --project execution
```

Run the remaining phases from the original checkout for the interpreter.
Run the same phases in the experiment with
`NODE_OPTIONS="--import=$PWD/bench/jit-hooks.mjs"` and `GQQQL_JIT_MODE`
set to `warm` or `cold`. The hook selects the execution entry in the
experiment, allowing the same built runner, subscription and streaming
fixtures to exercise the compiler. The hook is a measurement tool.
Neither a public runner option nor a shim option was added.

```sh
phases=parse,print,parser-hot-path,printer-hot-path,validate,coerce,execution-hot-path,execution-planning,introspection,subscription,incremental,runner,runner-cache,http-json,shim-engine,shim-boundary,trusted,document-identity
GQQQL_MEASURE_MS=65 pnpm --filter ./bench run bench:measure "$phases" matrix.json
GQQQL_MEASURE_MS=260 pnpm --filter ./bench run bench:node-http node.json
```
