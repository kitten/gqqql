# Closure completion and singleton scheduling

Measured on 2026-11-28 against the built interpreter at `8f87326` on
Apple M3 Ultra, Node 22.23.5, arm64 Darwin 27.0.0 and Low Power Mode off.
The two trials follow the closure control in
[LLP 0014's experiment](llp-0014-projection-completion.md) and the
singleton-level option in LLP 0009.

## What changed in the trials

- **Completion closures.** Build one completion function for a type
  reference on first use under a schema. The function captures the
  known leaf or object type, or the list item type and item completion
  function. The existing completion entry still checks positions,
  lazy values, thenables, exceptions and null propagation. The field
  resolves its completion function before looping over parents. This
  covers synchronous and asynchronous object and batch resolution in one
  interpreter.
- **Field groups.** Cache concrete field groups by selection scope and
  concrete type when inclusion does not consult request variables.
  Variable-driven scopes and incremental partitions still use existing
  collection. In the original combined trial, the collector checks for
  variable dependencies separately. In the groups-only trial it records
  the dependency while reading the existing inclusion directive.
- **Singleton slot.** While a single object is ready, store its work
  record directly. Two ready objects trigger promotion to the original
  depth, scope and concrete-type maps, seeded with the older record.
  In the first variant the engine can use the slot again when the maps
  become empty. In the adaptive variant it allocates the maps only at
  first promotion and keeps them for the rest of that execution.
  Both variants retain the existing wave boundaries, lazy drain and
  mutation checks. An eager recursive descent could run a child's
  resolver before a ready sibling. The trials drain the singleton at
  the same scheduler boundary as an ordinary one-record wave.

## Measurement

The timing driver uses LLP 0013's existing authored execution fixtures,
output preflight, rotating sample windows and latency statistics. All
entrants use built ES modules. A second independently loaded copy of
the same baseline estimates runtime drift. The first screen ran 12
shapes in six modes, including fresh-plan sync and async per-object
execution. The decomposition repeated six shapes in four modes. The
confirmation split the selected shapes into small process groups to
reduce carry-over from large arrays and promise-heavy cases.

For fresh-plan measurements, the parsed document gets a new top-level
identity on every call. This forces a fresh execution plan and scope
cache under the existing schema. The timing includes grouping, coercion
setup and any new completion handlers. Parsing and schema construction
are excluded so their cost cannot hide a first-execution difference.

## Completion decision

Keep the existing completion path. The combined prototype gained a
median 27.9% on synchronous batch workloads in the 12-shape screen,
while its median fresh-plan asynchronous per-object throughput fell
8.0%. The warm result mixes two effects. The decomposition shows
that static field-group reuse saves request work and accounts for
most of the first-plan cost on very small queries. On flat 1 sync
per-object, group caching alone was 34.2% faster warm and 11.1%
slower with a fresh plan. In the allocation sample it raised the
fresh-plan allocation from 14,836 to 15,245 bytes per request.

Completion closures alone preserved several useful wins in isolated
processes. Flat 1,000 sync per-object gained 13.1% warm and 16.0%
with a fresh plan using already bound output types. Nested arrays
gained 11.9% warm and 12.6% with a fresh plan. In the separate flat
1,000 async batch confirmation, they gained a paired median 24.0%.
The sampled allocation for that workload fell from 1,146,980 bytes
per operation to 753,240. Generic completion was the top CPU frame
in the baseline. With closures the list loop called a captured item
handler and avoided repeated return-type dispatch.

The first-plan result for a known schema does not charge the first
type bindings. A second experiment gives each call a new schema
identity as well as a new document identity. The prepared type data
stays the same, so the timing isolates execution setup from schema
construction. On flat 1, fresh type bindings reduced sync per-object
throughput 17.1% and async throughput 14.0%. The corresponding duplicate
controls were +0.9% and −1.7%. Flat 1 warm sync was already within
0.2% of baseline in the isolated measurements. Introspection and
few-resolver one-offs also lost throughput when the handler cache
started empty. The extra schema and type cache entries and closure
construction are paid before the first result can use them. The
warm large-list gains did not justify that default-path cost.
