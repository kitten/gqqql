# LLP 0009: Values and execution

**Type:** Guide\
**Status:** Active\
**Systems:** Values, Execution, Response\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0010, LLP 0012, LLP 0019


## Scope

`@gqqql/values` owns variable, argument and scalar coercion. The
[executor](../packages/execution/src/execute.ts) owns query, mutation and
subscription execution and returns native result records. Incremental
delivery uses LLP 0010. The response encoders belong to LLP 0016.
Admit the schema once at each standalone execution or coercion entry (LLP 0007).
Use the same graph for validation, planning, variable and argument coercion
and all deliveries.
The native runner passes opt-in schema field policies into input
preparation. Reuse the request's applied arguments in execution. Observe
runner deadlines at dispatch and completion boundaries and retain an
independent deadline for each subscription event. Apply null propagation
to unfinished work without discarding completed siblings (LLP 0018).

## Field plans

Build a request-local execution view for each execution or delivery. Compile
fields lazily per concrete type and selection scope when a document plan
supplies no group. Fields hold the response key,
definition, child scope and nullability. Collection evaluates directives and
merges in first-seen response order. Collect fields once for a reusable
selection scope, concrete object type and set of bindings. Share those
fields across phases of the execution and events of the same subscription.
For ordinary queries without fragment arguments, apply request-local
indices to child scopes. Keep the root scope on the ordinary path. Intern
single-set child scopes in one lazy index and use the ordered trie for
merged scopes. Store the first concrete child group by scope index and
use the ordinary group map for additional concrete types.
Create a plain children scope with its concrete map only when resolver
metadata exposes it, and retain that view's identity within the request.
Keep the public `plan()` scope layout unchanged.

Use schema membership checks for abstract completion and fragment conditions
so both can use the existing possible-type index (LLP 0007).

Reuse schema-owned return type, coordinate and nullability facts for each
concrete field. Keep the cache weakly tied to schema identity and do not
store AST nodes or request state in it. Materialise those facts as direct
properties of collected field records, just as for prepared field records.
A later execution builds its own local state even when it receives a
shared structural plan.

### Operation recipes

Keep one private WeakMap keyed by the exact native Document object. Do not
hash or print the document to find a plan. Retain one slot for its selected
operation and exact schema identity, held weakly. Keep the admitted slot for
the document's lifetime. Send a different schema or operation through
ordinary execution without replacing the slot or retrying admission.
Choose bounded reuse for warm performance while preserving fresh throughput.
Allocate a private sighting slot in
the parser-owned document at construction. Set it on the first direct
execution without touching the WeakMap or attaching a separate mark.
Keep caller-supplied structural roots request-local. Attempt bounded admission on
the second direct execution or the third eligible HTTP validation-stamp hit.
Inline-profile execution observes the parser-owned sighting slot but never admits
an ordinary recipe. Select inline completion at cold operation/recipe admission;
a truthy shared recipe already proves a non-incremental immutable schema identity,
so its warm entry does not reread the profile. Preserve selected-operation identity
when an internal prepared entry selects inline completion.

Direct execution borrows readonly documents by identity (LLP 0003).
Replace a changed document with a new identity. Require complete standard
validation and exact operation selection before admitting a direct plan.
Native and shim calls share direct admission and the recipe lifecycle
for parser-owned documents (LLP 0011).
Runner execution uses its own selected operation entry even when reuse
is disabled. When the request already ran the same standard validation,
use its completed success result. A zero error
budget or replacement rules cannot supply this evidence. Run requested
checks even on a recipe hit and bind the recipe without rebuilding a plan. Treat completed static checks
separately from plan eligibility. Keep request-dependent input checks,
literal coercion and operation selection live. The HTTP runner uses the
same WeakMap after matching standard-validation stamp hits on its readonly
default FIFO documents (LLP 0016 and LLP 0018).

Choose shared or ordinary planning at operation entry. On a miss, use
the ordinary collector and executor without plan-specific dispatch
checks. Both routes use the same field completion.

Retain only fixed projection instructions, fixed-inclusion field groups by selection scope and concrete
type, their scope index, schema field metadata, a fixed-root scheduler flag,
and one readonly descriptor per prepared field. Bind callbacks from the
current request's resolver registries once for each grouped field dispatch,
before walking its parents. Do not retain functions supplied by a request or assume that
the same schema supplies the same registries.
Share readonly selection-set lists and merge arrays with resolver views.
Create child scope views and their concrete maps lazily per request.
Keep execution caches private. Recompute variables, arguments, conditional inclusion,
abstract-type resolution, deadlines, cancellation and response state.
Use the ordinary collector for variable-dependent scopes and ordinary
planning for fragment-argument and incremental operations.

For a fixed field whose built-in scalar arguments all bind directly to
variables, a recipe can retain the argument names, variable names,
required flags and pure schema defaults as data. Read the current
coerced variables to build a fresh readonly argument record. Use a
schema default only when its variable is absent. Keep the ordinary
binder for literal or omitted arguments, other input types and missing
bindings. Check deadlines at the same coercion boundaries (LLP 0018).

Keep the plan within a structural accounting budget of 512 bytes per
authored definition or selection, capped at 32 KiB. Charge the fragment
index, scope and concrete-type entries, descriptors and retained pointer
lists. Charge 96 bytes for the optional argument index, 64 bytes per
field entry and 64 bytes per binding. Charge each field's prepared dispatch
descriptor eight bytes, within the same structural cap. Reserve 16 bytes
for the projection slot and budget. On first eligible root projection, retain
its static program if the remaining budget covers 128 bytes of fixed storage,
48 per output, 96 per instruction including its coordinate entry and two per
response-key code unit. Remember an unsupported shape. Recheck all current
resolver registries and array eligibility on each attempt. Leave oversize plans
request-local and skip argument recipes that do not fit. These are accounting units,
not exact heap byte sizes. The weak document key cannot keep the AST
alive. Retain no per-request data in the plan. Keep plan construction in
its own private runtime chunk.

Use one field collector for direct selections, directives, fragments and
scoped bindings. Append plans in first-seen response-key order. Scan the
ordered plans for matching keys until a ninth distinct key needs an index.
Track and merge only the keys selected more than once. Reuse field plans
already compiled for the same concrete type. Look up a single unconditional
root field directly. Dispatch multi-field roots through the ordinary
record path, including roots with repeated keys. Collect them once per
dispatch without constructing a separate direct schedule. Cache direct
child schedules for projection only for directive-free, known fields with
distinct response keys. Reuse the field array on breadth fallback and
materialise selection wrappers only for public scope inspection.
When the input-policy walk collects the ordinary query or mutation root,
reuse that group within the same request and bindings. Leave prepared
roots on their own dispatch path. Charge every selected
occurrence under LLP 0018 before dispatch. Leave strict subscription collection
and incremental partitioning separate and release speculative abstract groups.

Coerce request variables directly for built-in scalars and fall back to the
input compiler for enums, lists, input objects, custom scalars and unknown
types. Bind direct references to already coerced variables before compiling
raw input coercers. Check the input type and read only own properties.
An omitted value takes the slot default or the list item’s null coercion.
Compile the list item position into its coercer so a missing variable
becomes null there without a separate variable lookup by the list loop.
Compile nested slots only when coercion reaches their object or list.
Keep call-stack use bounded across lists, input objects and omitted defaults,
including chains whose depth comes from the schema. Preserve evaluation
order and never replay a child when resuming its parent.
Scope cycle checks to the current coercion. Track raw inputs by input type
and active defaults by definition. A getter or scalar hook can start an
independent coercion through the same compiled schema.
Omitting an argument must not walk the input type graph.
Use the enclosing input plan for validated argument and default constants
(LLP 0008). Keep separate programs for differing concrete field signatures.
Pass current variables to hook-dependent children of a mixed literal even
when the child itself is constant. Evaluate omitted defaults lazily.
Keep leaf programs local to execution or delivery.
For consecutive uses of one field definition without scalar hooks or
fragment arguments, compile its input slots once per run of aliases.
Limit the reverse lookup to eight supplied and eight declared arguments.
Read the last supplied occurrence on unchecked documents, apply defaults
and errors in definition order and return a fresh record per alias. Keep
the ordinary binder for wider fields and scoped or hook-dependent inputs.
Fragment bindings are part of the argument scope (LLP 0017).
Argumentless native calls share the readonly empty map. Pass arguments as
read-only values. `Arguments<T>` applies the deep readonly `ValueMap<T>`
type, including nested input objects and lists. Repeated field dispatch can
share coerced values. Treat opaque scalar results as immutable and pass
them through unchanged. Never cache a failed coercion as a success.
Link input error segments during propagation. Materialize the path only
when a consumer reads it.

Select accessor specialisation from general field-plan facts. Use fixed,
handwritten accessors and price the work of choosing them on fresh requests
(LLP 0005).

## Executor

Take the shallowest ready wave. At that depth, group work by selection scope
and concrete type and preserve insertion order. Dispatch fields across their
ready parents, with one batch call for the group. The mutation root advances
serially. Loaders drain at the current boundary before the next ready depth.
Pending results settle independently. Null propagation follows the nearest
nullable ancestor and invalidates its descendants immediately.

Keep a live signal set per Engine. On first use index single-position
signals by nullable ancestor and track shared signals separately. Remove
registrations when their work completes or is cancelled. A field failure
visits the nulled boundary's signal and list cursor entries and removes
each from its ancestor sets. Shared signals and unindexed pending tickets
still require scans. Resume each liveness check at its last live slot,
wrapping to include swapped or appended loader destinations. Before the
pending index exists, cancellation can scan all active tickets. Root
cancellation and deadline capture still visit request-wide work.

On reused query plans, read fixed groups directly from the recipe. Inspect
the readonly concrete-type group array by index. Collect the remaining
groups per request. When building the recipe, mark a fixed
root selection as eligible for the single-ready-group cursor when exactly
one field has a concrete object as its named return type and no field has
an abstract return type. Scalar fields do not create ready groups. Choose
the cursor or the prepared-column dispatcher on the ordinary depth queue
at query entry. Misses, incremental delivery and serial mutations use
the ordinary scheduler.

Dispatch the root before entering the cursor. For each descendant group,
walk its prepared field array by index in plan order and dispatch each
field across its parents before advancing. On a competing or unprepared
group, a pending result, a lazy value or an abstract completion, transfer
queued work to the ordinary depth queue and use that queue for the rest of
the request. Share completion, positions and deadline checks across
the schedulers. Bind resolvers from the current request. Retain no
scheduler state or callbacks on the recipe.

For an untimed cursor group with one live parent, use
a prepared dispatch descriptor for an ordinary argumentless field with
a named leaf or concrete object result. The descriptor identifies the
completion kind without retaining any resolver binding. At the field's
dispatch turn, select a resolver using the same batch, rich, plain and
fallback precedence and default-method behavior. Share
batch dispatch and all exceptional and pending completion with
ordinary execution. Write successful canonical built-in leaf results and
synchronous concrete object results directly, enqueueing child selections
without entering generic completion. Build a
position whenever the callback needs a view or the result needs queueing,
error or suspension handling. Timed and other ineligible fields use the
ordinary field dispatcher.

On the ordinary depth queue, dispatch fixed recipe groups by index.
For untimed fields without rich, batch or fallback
registries, use the prepared leaf descriptor to enter the ordinary
primitive prefix loop directly. Use the same argument coercer before
reading a plain resolver for a concrete root. Read the live registry
at that field's turn. A callable default or a value that leaves the
primitive prefix continues from the value already read, using ordinary
view construction, completion and settlement. Finished primitive
prefixes allocate neither a field position nor a resolver view.

A response position carries its enclosing write target and ancestry. Output
records are updated in place. In untimed per-object dispatch, let
synchronous completion write the result slot. Reserve a null slot before
promise, lazy or abstract completion can suspend, preserving field order.
Keep the pre-completion reservation on timed dispatch. Allocate breadth
queue entries, argument caches, pending sets, loader queues, error lists,
recipe fallback maps and position state when needed. Initialize the signal
set and the recipe's resolver-view cache at engine construction to keep
the per-object resolver-view path unchanged.
Store shallow breadth waves in a depth-indexed array with a small ordered
group array before promoting to nested maps, and fall back to a depth map
at greater depths.
Apply cheap root and other concrete object completion to eligible shapes.
Ordinary scalar property completion can write
synchronous primitives without a field position. The breadth property loop tries canonical built-in coercion for groups of
at least eight. Route Boolean, ID, Int and String by the actual leaf type
even when the request supplies custom scalars. Use the same completion
and deadline boundaries. Keep the ordinary leaf coercer for other types. Do not retain any additional
per-field coercion data on the recipe.
For an admitted direct primitive root with no prepared coercion, call its
canonical built-in coercer directly rather than through the default leaf adapter.
Keep prepared/custom coercion, exceptional settlement and deadline checks intact.

An exceptional value is handed to ordinary completion using the value
already read. Failures, promises and callable defaults retain their
positions and paths.

### Loader scopes and loadable objects

Use createLoader({batch,cacheKey?,cache?}) from execution to create an immutable,
noncallable LoaderHandle. Its load(key,select?) returns a typed lazy token using
the same constructor as lazy(source,key,select?). Neither form fetches, schedules
nor creates a promise. Keep bare Loader functions compatible. Group handles by
handle identity, not their batch callback: two handles can deliberately choose
different canonicalization/cache policies for the same callback. Invoke a handle's
stored batch directly, without a forwarding resolver. Sync batches and cache hits
complete with no mandatory microtask.

Keep the ordinary failure/lazy classifiers as small presence-brand predicates.
Validate the reserved record's true tag, payload and loader/projection shape only
when consuming it, reporting malformed records at their own response positions.
Do not add protocol-shape probes to every ordinary result classification.

Dedupe every flush by Map SameValueZero or the configured cacheKey, including
cache:false and bare functions. Pass first-live representative keys in first-seen
order and require an array of the unique miss count. Fan raw results to every live
destination. Cache successful raw domain values only for configured caching handles;
keep undefined/null distinguishable from absence. Await per-key promises before
selection, never cache lazy tokens or failures, and project separately per
requesting destination before ordinary scalar/nullability completion. Batch throws
and malformed arrays fail their live destinations; fieldFailure is key-local;
projection/cacheKey failures are destination-local and not cached. Preserve field
order when synchronous loader groups produce errors. Independent pending values
retain ordinary settlement semantics.

Keep order and memo state on the existing lazily allocated loader queue,
preserving the loader-free Engine layout. Detach only the pending wave at flush.
Keep fresh destinations in request order as each joins its key, including
duplicates. Subscribers to an earlier pending batch stay with that batch.
Allocate the memo privately on first
configured use in each Engine. Use the existing serial cursor increment as the logical epoch change immediately
before the next mutation root, after the prior root's descendants settle. An
out-of-epoch memo is logically empty; check the queue's cacheEpoch before every
configured cache read and replace the expired physical map on first reuse. This
keeps reset work off loader-free mutation dispatch without exposing stale data.
Fresh deferred/stream Engines and subscription event Engines start empty even
when their context is shared. Store no response positions, field errors, paths or
signals in settled entries. Pending entries own live subscribers; one dead
subscriber cannot cancel another. Do not let completed consumers keep batch
signals live, write to dead positions or reuse an already aborted pending entry.
Recheck outstanding liveness when a destination settles after cancellation; abort
the shared signal if only abandoned rows remain, without scanning ordinary
synchronous batches after every row.
Keep loader state out of shared recipes and contexts. Check each destination's
deadline around key normalization and selection, and immediately before backend
dispatch. If preparation expires, evict fresh misses without starting a batch;
continue observing promises from work that already started. Order this flush's
timeouts by destination while retaining older pending timeouts first.

When list admission crosses a deadline, invalidate the list itself before the
first global timeout capture, excluding new pending/lazy descendants below it.
Keep ancestor and unrelated sibling positions live during that capture, then
force the list's own timeout into the captured set and propagate its nullable
boundary. This order preserves unrelated pending timeouts even when a required
list nulls the root. Retain every timeout already captured before the cutoff;
never remove an earlier descendant timeout retroactively. Apply this timed-only
cutoff to concrete/abstract arrays, generic iterables and incremental lists,
with and without objectLoaders and independent of list/item nullability. Observe
promises already read at the cutoff and previously admitted pending work while
suppressing late publication. Leave untimed list loops on their existing path.
Apply the same list cutoff when an iterator read throws or an asynchronous pull
rejects after expiry, before ticket settlement can capture descendant deadlines.
Before expiry, preserve the iterator's ordinary failure.

objectLoaders maps concrete object names to {loader,isKey}. At ordinary concrete
completion classify a key and resume expansion after its loader finishes; use a
private response-position marker to bypass classification of the fetched object
at that named target through nested lazy/promise settlement. Assign the optional
marker only after a configured classifier matches a key; leave ordinary position
construction and completion method arities unchanged. This keeps the loadable
continuation state off ordinary calls and preserves the loader-free allocation
shape. Never mark application objects; child/list positions start unmarked.
Preserve full objects, promises/lazy/failure values and null propagation. Do not
create per-field wrappers. Lists, callable defaults and batch entries use this
same completion. Select the prepared-column scheduler once when objectLoaders
is supplied, keeping adapter admission out of the per-step cursor loop.
Disable projected/direct-object shortcuts for loadable targets
unless they perform equivalent adaptation; retain ordinary no-loader paths.
Abstract values must first become actual objects, including callable objects;
read their implicit __typename consistently. A bare key cannot select a concrete
abstract member. Native runtime forwards the registry unchanged.

A returned `Error` is an ordinary value to native resolvers; use `fieldFailure`.
An internal integration option completes returned `Error` values as field
failures with the value as cause for the graphql-js shim (LLP 0011).

Export nameable FieldFailure and Arguments plus trailing parent/result generics
on PlainFieldResolver, FieldResolver and BatchResolver. Inputs remain deeply
readonly, batch args remain already coerced, and result hooks run at each
completion even for cached/projected results. orderResults matches unordered
rows by canonical key, rejects duplicate requested row keys, ignores unsolicited
rows and returns failures for missing keys unless a missing callback is supplied.
The exact public declarations and builder consumer contract are in
[LLP 0019](0019-code-first-builder.guide.md#context-bound-loader-handles-and-loadable-objects).

### Per-object resolver info

Preserve callback signatures. Use the lazy field-view contract wherever
native execution supplies resolver metadata.
Native rich resolvers receive a field-plan view with arguments, variables,
path and signal access. The view retains its own position when kept by the
resolver. Paths and per-position signals are built on demand. Plain
resolvers take parent, arguments and context without a field view. Batch
views expose indexed paths and signals. The shim adapts rich views to its
compatibility surface (LLP 0011).
Shared prototype methods and getters provide the native view members.
Use `field.path()`, `field.signal` and `field.signalAt(index)`; copying
the view's own properties does not copy the metadata.

### Subscription source failures

Select the subscription source before opening its iterator. Admit one
source pull per consumer read and serialize pulls. Requested events may
execute concurrently with separate response state. Deliver results and
failures in source order. Allow cancellation between deliveries, including
when the next event has already settled. Release outstanding reads and
cancel active events on unsubscribe. Close the source at most once and
leave an exhausted iterator alone. Keep internal cancellation callbacks
non-throwing so each pending operation receives cancellation. Scope ordinary
event resolver signals to their work. Only incremental deliveries extend
resolver signal lifetimes across detached stages (LLP 0010).

A source-open failure is a request error without data or a response path.
A rejected pull surfaces the original cause, even if iterator cleanup fails.
The runner maps that failure to its transport representation (LLP 0016).

### Discarded resolver values

Observe cancellation from the first synchronous resolver, including serial
mutations. After a callback aborts execution, discard its result before registering
pending work. On event timeout, release any overlapping source pull while
delivering the timeout in order.

When abort, deadline, failed thenable inspection or null propagation discards a resolver result,
observe rejections on same-realm native promises already supplied. Scan
one level of an array's own indexed data properties. Apply the same
scan to an array delivered by a discarded native promise even when
the deadline passed before the resolver returned. For a discarded or
malformed batch or loader array, apply the same rule to each result.
When a loader returns, read a row only if it still has a live subscriber.
Retire abandoned slots without caching or projecting their values.
Isolate descriptor failures per entry. Skip accessors, inherited entries,
arbitrary thenables and deeper nesting. Resolver code owns promises
hidden behind those boundaries.

On early list exit observe the item already pulled. Scan stored array
entries from the start because a custom iterator may yield in any order.
Never pull another item for cleanup.
Keep the original promise for ordinary completion so a live rejection
still produces one error at its response path.
The [regression tests](../packages/execution/src/__tests__/engine.discarded-values.test.ts)
watch the process for unhandled rejections in each case. LLP 0010 covers
streamed arrays.

### Result representation

Import `ExecutionResult`, `RequestError`, `GraphQLResult` and incremental
payload types from `@gqqql/execution`. `ExecutionResult` has data and
optional errors. `RequestError` has errors and omits data. Response data
maps use a null prototype. On final drain, the engine puts completed data
into the result and releases its root write target. Error records expose
paths and coordinates where applicable. See LLP 0003 for error causes and
the source-location boundary.

Use null-prototype records for response names and scoped input bindings.
Store aliases as ordered own data properties, including `__proto__` and names present on `Object.prototype`.
Allocate response and coerced-input records with an empty leading
spread followed by `__proto__: null`. This keeps the prototype null from
creation, and lets V8 clone a fast-property map. Keep fixed-shape scheduler
records in ordinary objects.

Read the failure, lazy-value, and thenable classifier bindings once before
visiting entries in an object list. Use those same classifiers for each entry.

### Projector module

Keep projection and record writes in
[`projector.ts`](../packages/execution/src/projector.ts) with the iterator
checks, compile-time numeric output tags, scalar coercers, and shared
[`resolver-values.ts`](../packages/execution/src/resolver-values.ts) tags
and predicates. Emit those two sources as one private chunk in ESM and
CommonJS. The [Rollup build](../scripts/rollup.config.mjs) checks that
the entry imports that chunk and that its runtime dependencies are external
to the execution package. Keep depth planning and breadth execution in the
entry and recipe construction in the recipe chunk. This keeps their
bindings out of the projector's module context and preserves a compact
layout for its hot loads.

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
Treat mutation of resolver arguments or shared coerced input during a request
as outside the contract. Pass the same request-local values without
defensive deep copies. Use deeply readonly types for structured callback
inputs where the native types describe their shape. Opaque values and
compatibility signatures retain their existing types.

The engine checks cancellation at real dispatch and settlement
boundaries. Omit liveness rechecks and descriptor probes that exist only to
recover from a side-effectful read inside a synchronous wave. Synchronous
failures can still invalidate later rows in
the same wave. Each resolver is invoked once per dispatch, each
thenable is subscribed once, and custom iterators retain their values
and cleanup. Field failures, paths, abort signals, and mutation
sequencing retain their publication and lifetime guarantees.
Use the shared `pending` helper for native thenable classification.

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
and the request's resolver registries. Custom scalar leaves, conditional
or unsupported child shapes and staged work use ordinary breadth completion.
Read each projected property once. Dispatch by output kind and let the
canonical built-in scalar coercers check their inputs.
A failed attempt discards private output. Ordinary completion still owns
callback dispatch and error publication.

## Verification and completion

The execution, breadth, cancellation and subscription models cover observable
scheduling and lifetime. Run the strict kit and published examples for
conformance changes. Verify changed models with the spec gate (LLP 0012).
