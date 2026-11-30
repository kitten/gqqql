# LLP 0009: Values and execution

**Type:** Guide\
**Status:** Active\
**Systems:** Values, Execution, Response\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0010, LLP 0012


## Scope

`@gqqql/values` owns variable, argument and scalar coercion. The
[executor](../packages/execution/src/index.ts) owns query, mutation and
subscription execution and returns native result records. Incremental
delivery uses LLP 0010. The response encoders belong to LLP 0016.

## Field plans

Plan by schema, document and operation identity. Compile fields lazily per
concrete type. Fields hold their response key, definition, child scope and
nullability. Collection evaluates directives and merges in first-seen
response order. The first collection for an unbound plan uses the general collector. Later
collections can retain a fixed field list for each scope and concrete type
once the selections have no variable-dependent inclusion. Ordinary query
engines using that collector probe the fixed schedule before consulting the
request-local field map. A miss falls back to ordinary collection and
caching. Fragment bindings and staged collection stay on their scoped paths.

Compile input coercion per operation and scalar registry. Coerce variables
per request. Cache argument coercion plans by field definition and node,
with request-local argument results where a dispatch can be repeated.
Fragment bindings are part of the argument scope (LLP 0017).
Argumentless native calls share the frozen empty map. Pass arguments as
read-only values. `Arguments<T>` applies the deep readonly `ValueMap<T>`
type, including nested input objects and lists. Repeated field dispatch can
share coerced values within the request.

## Executor

Take the shallowest ready wave. At that depth, group work by selection scope
and concrete type and preserve insertion order. Dispatch fields across their
ready parents, with one batch call for the group. The mutation root advances
serially. Loaders drain at the current boundary before the next ready depth.
Pending results settle independently. Null propagation follows the nearest
nullable ancestor and invalidates its descendants immediately.

A response position carries its enclosing write target and ancestry. Output
records are updated in place. Ordinary scalar property completion can write
synchronous primitives without a field position. The breadth property loop tries canonical built-in coercion for groups of
at least eight when no scalar registry is supplied. Other groups use the
ordinary leaf coercer.
An exceptional value is handed to ordinary completion using the value
already read. Failures, promises and callable defaults retain their
positions and paths.

### Per-object resolver info

Native rich resolvers receive a field-plan view with arguments, variables,
path and signal access. The view retains its own position when kept by the
resolver. Paths and per-position signals are built on demand. Plain
resolvers take parent, arguments and context without a field view. Batch
views expose indexed paths and signals. The shim adapts rich views to its
compatibility surface (LLP 0011).

### Subscription source failures

Subscription source selection runs before opening the iterator. Each event
executes with its own response state. Pulls preserve source order and
cancellation closes the source. A source-open failure is a request error without data or a response path.
A rejected pull surfaces the original cause, even if iterator cleanup fails.
The runner maps that failure to its transport representation (LLP 0016).

### Result representation

Import `ExecutionResult`, `RequestError`, `GraphQLResult` and incremental
payload types from `@gqqql/execution`. `ExecutionResult` has data and
optional errors. `RequestError` has errors and omits data. Response data
maps use a null prototype. On final drain, the engine puts completed data
into the result and releases its root write target. Error records expose
paths and coordinates where applicable. See LLP 0003 for error causes and
Q38's source-location boundary.

## Default-property scheduling contract

Execution assumes side-effect-free, stable resolver and scalar callbacks,
property inspection (including getters, proxy traps and thenable
classification), resolver registries, request options and intrinsics
for the duration of a request (Spec §§6.3.3–6.3.4). A pure inspection
may throw or supply a different value from an underlying object.
Code may omit repeated probes or move independent reads ahead of their
logical breadth wave. Synchronously aborting from an inspection or
using one to mutate a sibling or rebind a resolver is outside the
contract. Callers may change bindings and inputs between requests.

The engine checks cancellation at real dispatch and settlement
boundaries. Synchronous failures can still invalidate later rows in
the same wave. Each resolver is invoked once per dispatch, each
thenable is subscribed once, and custom iterators retain their values
and cleanup. Field failures, paths, abort signals, and mutation
sequencing retain their publication and lifetime guarantees.

Resolver callbacks, including callable defaults, use the live
breadth frontier and its batch grouping. Scalar hooks, custom
iterators, loaders and pending values use their existing
completion and settlement paths.

Field failures are applied and published in logical wave order. Errors
use the original field and list order within the wave. The first live
failure to bubble to a shared nullable boundary owns the null and its
error path. Later failures under that boundary are suppressed. Sorting
a finished error list cannot recover that choice. Projected completion writes
speculative values into a private result and uses the ordinary breadth
path for the entire island if any part fails or needs a callback.
Failed speculation has no effect on the published value or boundary.

The [schedule model](../packages/execution/tla/BreadthSchedule.tla)
allows hidden preparation of an eligible default job. The bounded
[default-work driver](../packages/execution/tla/BreadthDefault.tla)
can prepare one successful leaf while a shallower resolver is ready.
Its mutants independently admit real-resolver preparation, publish
ahead of the frontier, choose a later error for a shared null, and
write after an earlier row invalidates its list. The existing
[cancellation model](../packages/execution/tla/cancel.ts) observes
resumption before or after cancellation, with a synchronous prefix
as one transition. Its mutants cover both skipping a live resumed
prefix and running one for a cancelled pull. The same models cover
the retained dispatch and publication boundaries.


### Projected completion

An eligible single query root can complete a closed concrete default-property
subtree into private output storage. Admission uses the selected coordinates
and the request's resolver registries. Custom scalar registries, conditional
or unsupported child shapes and staged work use ordinary breadth completion.
A failed attempt discards private output. Ordinary completion still owns
callback dispatch and error publication.

## Verification and completion

The execution, breadth, cancellation and subscription models cover observable
scheduling and lifetime. Run the strict kit and published examples for
conformance changes. Verify changed models with the spec gate (LLP 0012).
