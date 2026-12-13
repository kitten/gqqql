# LLP 0019: Code-first schemas and breadth-aligned loading

**Type:** Guide\
**Status:** Active\
**Systems:** Builder, Execution, Values, Runtime, Packaging\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0007, LLP 0009, LLP 0010, LLP 0012, LLP 0013, LLP 0016, LLP 0017, LLP 0018

## Boundary and outcome

Implement a refs-first, nullable-by-default `@gqqql/builder`. Return a native
schema and resolver bundle, directly spreadable into execution or a runner.
Save SDL during development through an explicit invocation; generate no code.
Support queries, mutations, subscriptions, interfaces, unions, name-only enums,
inputs, OneOf, custom scalars and profile-gated asynchronous lists in v1.
Keep custom schema directives, mapped enum values, plugins and gql.tada schema
contracts/type emission out of v1. Leave development serialization separate
from runtime construction so a later type-file writer has a natural boundary.

The core execution/runtime contracts in this LLP are implemented in Round 2;
[LLP 0009](0009-execution.guide.md#loader-scopes-and-loadable-objects) owns their
maintained behavior. The builder declarations specify the implemented Round 3 package. Preserve all
thirteen packages at version 0.0.0. Update active owning LLPs alongside implementation. Use the refined public surface below; preserve
existing names and guarantees outside the explicitly described additions.
Correctness decides cache lifetime and error behavior; performance decides
scheduler integration; explicit derived types decide inference ergonomics.

## Verified starting point

The source snapshot is 7e54b8504ea09e2b67fc0d961af91b27e5256b82, inspected
on 2026-12-13. Source references below identify modules and symbols rather than
line numbers, so edits do not silently redirect them.

| Area | Current contract and implication |
|---|---|
| [Schema configuration](../packages/schema/src/model.ts), `SchemaConfig` | Raw AST type definitions, roots and coordinate-keyed `fieldPolicies`. `schemaFromConfig` in [build](../packages/schema/src/build.ts) builds native metadata. Construct AST directly; do not call `typeRef`, even through the internal schema entry. |
| [AST](../packages/ast/src/index.ts) | Numeric `Kind` tags, string names and native value records. No GraphQL.js classes or AST conversion belongs in the builder. |
| [Resolver values](../packages/execution/src/resolver-values.ts) | `Loader<Key, Context>` returns `PromiseOrValue<readonly unknown[]>`; `LazyValue<Key, Context>` records loader and key but no result type. |
| [Resolvers](../packages/execution/src/resolvers.ts) | Plain `(parent,args,context)`; rich `(parent,args,context,field)`; batch `(field,parents,context)`. `ResolverField` has `path()`, `signal`, `signalAt(index)`, args and variables. Registries use exact own coordinate keys. |
| [Engine](../packages/execution/src/engine.ts), `resolveBatch`, `completeLazy`, `drainLoaders` | Breadth dispatch shares already-coerced arguments across parents. Batch arrays require one entry per parent; entries enter normal completion, including lazy values and promises. Loader queues group by function identity; keys currently retain duplicates. Sync loader completion takes no mandatory microtask. |
| Engine default dispatch | Precedence is batch, rich, plain, fallback, default. An unmatched coordinate is not diagnosed by registry lookup: property read supplies the field, or a callable property is invoked using the native default-method convention. A misspelled registry key can therefore silently fall through. |
| Engine variants | `DirectRecipeEngine` reuses collected fields, `PreparedColumnEngine` dispatches prepared columns, `PreparedEngine` uses a single-ready-group cursor and transfers to ordinary queues on lazy/pending/competing work. No new loader scheduler belongs in a recipe or prepared plan. |
| [Execution](../packages/execution/src/execute.ts) | `ExecutionRequest` carries scalar hooks, all registries, root and context. Variables/arguments and leaf results already use core coercion. Each subscription event constructs a new Engine. Serial mutation roots share one Engine. |
| [Incremental delivery](../packages/execution/src/incremental.ts) | The delivery controller constructs fresh Engines for staged work. Cache lifetime is the Engine, not an HTTP request, context, iterator or whole incremental response. |
| [Values](../packages/values/src/index.ts), [scalar hooks](../packages/values/src/scalars.ts) | `compileInputCoercion`, `compileVariableCoercion`, `compileArgumentCoercion`, `compileLeafResultCoercion`; public `ScalarHooks` accepts unknown input/results and native AST literals. `Arguments<T>` in execution uses deeply readonly `ValueMap<T>`. |
| [Runtime facade](../packages/runtime/src/index.ts), `bind` | Reimports an unbound schema from `schema.source`, retaining policies, under its selected feature profile. AST definitions suffice; there is no need to print and parse SDL. |
| [Runner](../packages/runtime/src/runner.ts), `RunnerOptions` | Accepts the native execution bundle and `validateSchema?: boolean`. Builder completeness is not full schema validation; retain runner startup validation and direct callers' explicit `validateSchema` choice. |
| [Policies](../packages/schema/src/field-policies.ts) | Pagination requires an Int argument, bulk IDs a one-level ID list; defaults are 20/100/50. Limits require positive safe integers or Infinity; `costWeight` must be finite. Inherited interface policy conflicts remain runtime schema checks. |

The existing tests in execution cover draining lazy roots before the next ready
depth, synchronous lazy batching, batch resolvers producing lazy entries,
per-key failures, cancellation and staged completion. Preserve those behaviors.
There is no result cache or key normalization in current `drainLoaders`.
A context-keyed WeakMap is not an execution cache: subscription events and
serial mutations can reuse the same context with different backing data.

## Prior-art decisions

The read-only prior-art snapshot is gql.tada PR 612 at
3ab555e21806d3415b03d8da9f9fedf86a87a925, including refs, builder declarations
and its 583-line builder.test-d.ts; Pothos Dataloader plugin documentation; and
gqtx's primary README, read on 2026-12-13. These are API inspiration, not GraphQL
semantic authorities. No GraphQL.js source or tests were consulted.

Adopt the first design's field-free refs, const inference and derived definition
metadata, and gqtx's source/args/context/result agreement. Correct the earlier
lead that PR 612 requires `types`: its types property is optional and its roots
join the definition set implicitly. This builder deliberately requires an
explicit types array while also including roots. Omit its plugin, directive,
mapped-enum and gql.tada-contract surfaces. Pothos demonstrates object-or-key
loadable results, but its context-owned cache can last a subscription lifetime;
use Engine epochs here. Its primitive-key classification does not solve
arbitrary key/model overlap. Use object-backed primitive classification and
require a custom classifier for composite keys.

## Core loader contract

Keep generic parameter order compatible for existing two-parameter loader users.
The following are public declarations to add or extend in execution; `FieldFailure`
is the existing opaque failure result, made nameable without exposing its tag.
`PromiseOrValue` remains the existing thenable-aware union.

```ts
export type Loader<K, C = unknown, V = unknown> = (
  keys: readonly K[], context: C, signal: AbortSignal,
) => PromiseOrValue<readonly (V | FieldFailure)[]>;

export interface LazyValue<K, C = unknown, V = unknown> {
  // Existing private tag, loader and key; V is an opaque covariant witness.
  readonly loader: LoaderSource<K, C, unknown>;
  readonly key: K;
}
export function lazy<K, C, V>(
  loader: LoaderSource<K, C, V>, key: NoInfer<K>,
): LazyValue<K, C, Awaited<V>>;
export function lazy<K, C, V, S>(
  loader: LoaderSource<K, C, V>, key: NoInfer<K>, select: (value: Awaited<V>) => S,
): LazyValue<K, C, Awaited<S>>;

export interface LoaderHandle<K, C = unknown, V = unknown> {
  readonly batch: Loader<K, C, V>;
  load(key: K): LazyValue<K, C, Awaited<V>>;
  load<S>(key: K, select: (value: Awaited<V>) => S): LazyValue<K, C, Awaited<S>>;
}
export type LoaderSource<K, C = unknown, V = unknown> =
  Loader<K, C, V> | LoaderHandle<K, C, V>;
export interface ObjectLoader<C = unknown> {
  readonly loader: LoaderSource<unknown, C, unknown>;
  readonly isKey: (value: unknown) => boolean;
}
export interface LoaderOptions<K, C, V, Q = K> {
  readonly batch: Loader<K, C, V>;
  readonly cacheKey?: (key: K) => Q;
  readonly cache?: boolean; // default true
}
export function createLoader<K, C, V, Q = K>(
  options: LoaderOptions<K, C, V, Q>,
): LoaderHandle<K, C, V>;

export function orderResults<K, V, Q = K>(
  keys: readonly K[], values: Iterable<V>, keyOf: (value: V) => K,
  options?: {
    readonly cacheKey?: (key: K) => Q;
    readonly missing?: (key: K) => V | FieldFailure;
  },
): readonly (V | FieldFailure)[];
```

These are declaration contracts, not replacement structural implementations:
retain private runtime tags and put result/select witnesses behind private
symbols. A projection must not change the loader source identity. Return a stable,
noncallable handle from createLoader and attach immutable cache configuration
privately to it; never mutate the host batch function. Engine groups by the
handle or legacy function itself. For a handle invoke its stored batch directly,
with no callable forwarding wrapper. load creates exactly the same token as lazy,
using the shared token constructor: one record allocation, no cache lookup,
promise, callback invocation or scheduling until the existing Engine boundary.
Expose no then method, loadMany, clear or prime; cache ownership stays on Engine.
Legacy bare loaders continue to batch as before and do not opt into persistent caching. All loaders deduplicate within
a flush. `cache:false` disables cross-wave reuse, not flush deduplication.

Use Map SameValueZero key equality by default: object keys use identity, NaN
compares equal, and signed zero compares equal. A configured `cacheKey` chooses
a canonical key with the same equality. Keys with equal canonical values must
be interchangeable for that loader for the whole scope. Pass the first live
representative to the batch function in first-seen order. `orderResults` uses
the same normalization, rejects duplicate returned canonical keys, ignores
unrequested rows, and emits a `fieldFailure` for missing keys unless `missing`
is supplied. Output ordering always follows requested keys, including duplicates.
It performs no I/O and does not introduce a promise. For example, two destinations
can use `users.load(id, user => user.name)` and
`users.load(id, user => user.email)` without creating another loader identity or
serializing either projected result in the shared cache. In low-level batch
registries the same calls remain legal as individual parent results; builder
f.batch narrows their result witnesses without changing this representation.

### Execution scope and flush

Own the loader scope privately on Engine. Allocate it on first configured loader
use, never in a runner, request context, prepared recipe or module-global cache.
It maps stable loader identity to canonical keys and pending/raw settled entries.
When adding subscribers to an in-flight key, extend both the shared signal scope's
position set and pending/liveness bookkeeping before returning; an immutable
snapshot of the original callers cannot protect a later live subscriber. If the
underlying batch was already aborted, evict that entry and enqueue a fresh miss.
The scope is not exposed to user code and is not a general request store.

1. At the existing loader boundary, filter dead positions before key grouping.
2. Deduplicate uncached keys and attach every live destination to its key entry.
   Pending entries already in this scope receive additional destinations rather
   than another batch invocation. Maintain one invocation per loader per flush
   with only the newly missing keys. All-hit flushes invoke it zero times.
3. Use the existing settlement helper, liveness tests and shared signal scopes.
   A shared batch signal stays live while any attached position needs it;
   cancellation of one duplicate destination cannot cancel its siblings.
4. Validate an array of exactly the unique missing-key count before distributing
   results. Store successful raw results, including null and undefined, before
   projection. For promise-valued entries, retain a pending key until its own value settles;
   only a resolved non-failure domain value becomes a cache hit. Nested lazy
   tokens remain ordinary completion work and are not retained as settled cache
   values. Do not cache a promise as a successful raw value.
5. Project separately at each live destination, then enter ordinary completion.
   Identity projection costs no callback. Projection may return a value, promise
   or another lazy value. GraphQL leaf coercion happens after projection.

Store no path, response position, error record or field-specific signal in a
settled cache entry. Cache only successful non-failure results; failures, thrown
batches, shape mismatches, aborts and deadlines are evicted. A batch throw fails
all its live destinations; `fieldFailure` fails just that key's destinations;
a thrown projection fails only that destination and leaves the raw cache valid.
Normal completion supplies each failure's own coordinate/path and non-null
propagation. Share fetching without sharing path-bearing errors. Per-entry promise rejection
fans out to that key's live destinations and evicts the pending entry; selection
receives Awaited<V>, never the promise. A throwing cacheKey fails only that
requesting destination before grouping; continue grouping other destinations and
never cache that normalization error. A throwing orderResults keyOf/cacheKey
throws from the helper, becoming a batch-wide failure if used inside a batch. Suppress output
for dead destinations, including late async settlements. Preserve logical wave
and field order when distributing errors; cache hits must not publish failures
ahead of their dispatch turn. Do not retry a failed key during the same flush.

A scope ends when its Engine ends. Deferred payload engines and stream delivery
engines start empty, even within the same operation. Subscription source opening
has no shared event cache; each event Engine starts empty. Serial mutations reset
the logical scope immediately before each next root field dispatch, after the prior
root and its descendant work settle. The existing serial cursor increment defines
that epoch boundary: out-of-epoch memo slots are inaccessible, and their physical
map is replaced lazily before the next configured cache lookup. Do not add work to
the loader-free serial loop or expose a cache read that bypasses the epoch check. No outstanding destination from an old root may
join a new epoch. This intentionally prevents stale reads after mutation writes;
sharing a context does not weaken it. Independent executions never share entries.
Do not promise cache sharing across payloads, chunks, events or mutation roots.

### Coercion through all layers

Retain the existing request scalar registry throughout batch dispatch, lazy
settlement, projection and completion. A batch resolver receives `field.args`
after defaults, custom scalar input coercion and runner policy application.
A loader receives domain keys chosen from those coerced values, not raw GraphQL
input. A lazy result goes through the same output coercion as an immediate result.
Never pre-serialize loader cache values or skip leaf hooks on cache hits. No new
coercion callback argument or separate loader scalar registry is needed.

Add objectLoaders?: Readonly<Record<string,ObjectLoader<C>>> to ResolverOptions<C>
and forward it through ExecutionRequest and runtime runner options.

Add trailing parent/result generics to the existing resolver aliases, preserving
existing Context and Args positions, and export `Arguments` at the execution root:

```ts
type PlainFieldResolver<C = unknown, A extends object = Record<string, unknown>,
  P = unknown, R = unknown> = (parent: P, args: Arguments<A>, context: C) => R;
type FieldResolver<C = unknown, A extends object = Record<string, unknown>,
  P = unknown, R = unknown> = (
  parent: P, args: Arguments<A>, context: C, field: ResolverField<A>,
) => R;
type BatchResolver<C = unknown, A extends object = Record<string, unknown>,
  P = unknown, R = unknown> = (
  field: ResolverField<A>, parents: readonly P[], context: C,
) => PromiseOrValue<readonly (R | FieldFailure)[]>;
```

The lazy select overload uses Awaited<V>; its no-select result witness likewise
uses Awaited<V> after per-entry thenable settlement. Model recursive lazy tokens
as completion results, not successfully cached domain data.

Builder aliases narrow these types with refs and domain types; core retains
unknown defaults. Values' public compile plans remain unknown-accepting validation
boundaries: adding a generic cast that claims coercion proves an arbitrary T is
unsound. Typed scalar definitions bind an input domain, accepted result domain and
serialized output domain in the builder, then erase once to `ScalarHooks`.
Runtime forwards the same native options without rebuilding callbacks.

### Cost and scheduler boundary

| Path | Before | After, with acceptance obligation |
|---|---|---|
| Property read and plain resolver | No builder wrapper | Same property path and exact original callback identity; no cache allocation/lookup or resolver-view construction added |
| Bare lazy | Queue + per-loader arrays + ordinary completion | Unique-key index and fan-out arrays only inside lazy drain; no persistent memo map |
| Configured loader | Same as bare lazy today | Lazy scope allocation, canonical-key lookup per destination, one raw slot per unique successful key, projection only when requested |
| Handle.load | Separate lazy call today | Same token constructor/allocation; no extra completion wrapper or scheduler |
| Sync cache hit | Not available | Complete inline at its dispatch boundary; zero promise or mandatory microtask |
| Serial mutation transition | Advance existing root cursor | One optional scope reset per root boundary, no field-loop checks |
| Prepared execution | Existing lazy bailout to ordinary queues | Same bailout and shared completion; retain no loader state in recipes |
| Loadable object completion | Ordinary object completion | Opt-in named completion adapter only for declared loadable targets; see below |

These are operation counts, not measured speed claims. The later implementation
must measure allocations and throughput and reject a regression under LLP 0005.
Do not add a timer, idle callback, microtask scheduler or general hook orchestration.
Handle.load is deliberately token-form, not Promise-form: a promise that waits
for a wave flush can block the wave needing it. Microtask-flushing would forfeit
wave alignment. Keep lazy(source,key,select) for existing functions and explicit
low-level uses; the handle method removes repeated imports without changing work.
Per-field batch remains supported for work naturally grouped by parent; it is not
a replacement for shared keyed loading. Reject context caches and per-projection
loader functions because their lifetime and batching identity are wrong.

## Public surface and declaration conventions

Export `createBuilder`, `Builder`, `BuilderBundle`, the specialized ref aliases,
`NamedRef`, `NonNullRef`, `Definition`, `TypeUse`, `Output`, `ResolveOutput`,
`Input`, `FieldPolicy`, `FieldBuilder`, `InterfaceFieldBuilder`, `InputBuilder`
and `SubscriptionFieldBuilder` from builder root. Export `saveSDL` only from
builder/dev. Other helper names in this document describe private conditional
checks and derived witnesses, not additional public extension points. Import core
loader types/functions from execution, native literal types from ast, and scalar
hooks/deep-readonly types from values. Runtime adds no top-level export; forward
the native bundle options through its existing entrypoints.

Declarations below use C for context and P for the incremental boolean. Private
symbols are unexported unique-symbol witnesses with a versioned runtime protocol
where cross-format recognition is needed. Do not expose a plugin interface,
declaration-merged options, hidden mutable definition registry or wrapResolve.

### Factory and feature profile

```ts
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings & { readonly incrementalDelivery: true };
}): Builder<C, true>;
export function createBuilder<C = unknown>(options?: {
  readonly features?: FeatureSettings & { readonly incrementalDelivery?: false };
}): Builder<C, false>;
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings;
}): Builder<C, boolean>;
```

Keep these overloads in this order. `createBuilder<Context>()` is the default
single call. `createBuilder<Context>({features:{incrementalDelivery:true}})`
retains true without supplying another type argument. A widened setting returns
Builder<C,boolean>; permit AsyncIterable output only when `[P] extends [true]`.
The runtime factory reuses an immutable API object per normalized feature profile.
This bounded factory reuse stores no schema, definitions, host context or loader
state; ordinary ref calls still create fresh identities. Builder instance identity
is not an isolation boundary. Other feature settings still bind runtime behavior. Resolve settings through
ast.resolveFeatures and assemble with schema/internal.profileSchemaFromConfig;
reject mismatched runtime profiles. No runtime import belongs in builder.

### Ref domains, wrappers and output shapes

```ts
type RefKind = 'object' | 'interface' | 'union' | 'enum' | 'input' | 'scalar';
export interface NamedRef<K extends RefKind, N extends string, M, I, R, O> {
  readonly kind: K;
  readonly name: N;
  readonly [refDomains]: { readonly model: M; readonly input: I;
    readonly result: R; readonly serialized: O };
}
export type ObjectRef<N extends string, M> = NamedRef<'object', N, M, never, M, never>;
export type InterfaceRef<N extends string, M> = NamedRef<'interface', N, M, never, M, never>;
export type UnionRef<N extends string, M> = NamedRef<'union', N, M, never, M, never>;
export type EnumRef<N extends string, V extends string> = NamedRef<'enum', N, never, V, V, V>;
export type InputRef<N extends string, I> = NamedRef<'input', N, never, I, never, never>;
export type ScalarRef<N extends string, I, R = I, O = R> =
  NamedRef<'scalar', N, never, I, R, O>;
export type LoadableObjectRef<N extends string, M extends object, K, C, V> =
  NamedRef<'object', N, M, never, M | K, never> & {
    readonly loader: LoaderHandle<K, C, V>;
  };
export interface NonNullRef<T extends NullableTypeUse = NullableTypeUse> {
  readonly type: T;
  readonly [nonNullTag]: true;
}
type AnyRef = NamedRef<RefKind, string, any, any, any, any>;
type NullableTypeUse = AnyRef | readonly [TypeUse];
export type TypeUse = NullableTypeUse | NonNullRef;
type OutputNamed = NamedRef<Exclude<RefKind, 'input'>, string, any, any, any, any>;
type InputNamed = NamedRef<'scalar' | 'enum' | 'input', string, any, any, any, any>;
type NullableOutput = OutputNamed | readonly [OutputTypeUse];
type OutputTypeUse = NullableOutput | NonNullRef<NullableOutput>;
type NullableInput = InputNamed | readonly [InputTypeUse];
type InputTypeUse = NullableInput | NonNullRef<NullableInput>;
type Maybe<T> = T | null | undefined;
type ResultOf<R extends AnyRef> = R[typeof refDomains]['result'];
type InputOf<R extends AnyRef> = R[typeof refDomains]['input'];
type ListOutput<T, P extends boolean, C> =
  (Iterable<ResolveOutput<T, P, C>> & object) |
  ([P] extends [true] ? AsyncIterable<ResolveOutput<T, P, C>> : never);
type OutputBase<T, P extends boolean, C> =
  T extends readonly [infer Item] ? ListOutput<Item, P, C> :
  T extends AnyRef ? ResultOf<T> : never;
export type Output<T, P extends boolean = false, C = unknown> =
  T extends NonNullRef<infer Inner> ? NonNullable<OutputBase<Inner, P, C>> :
  Maybe<OutputBase<T, P, C>>;
type Completion<V, C> = V | FieldFailure | PromiseLike<Completion<V, C>> |
  LazyValue<any, C, Completion<V, C>>;
export type ResolveOutput<T, P extends boolean = false, C = unknown> =
  Completion<Output<T, P, C>, C>;
type InputBase<T> = T extends readonly [infer Item] ? readonly Input<Item>[] :
  T extends AnyRef ? InputOf<T> : never;
export type Input<T> = T extends NonNullRef<infer Inner>
  ? NonNullable<InputBase<Inner>> : Maybe<InputBase<T>>;
```

AnyRef's any parameters and Completion's existential key are private erasure
mechanics, not permission for application values to escape checks. Output field
signatures constrain T to output-only TypeUse (no input objects), and input/arg
signatures constrain T to input-only TypeUse (scalar, enum or input object).
Define these filtered grammars recursively through tuples and NonNullRef.
InputRefs never become output types merely because the generic Output alias can
be instantiated manually. Completion recursively accepts pending and lazy values;
result witnesses are covariant. Models and scalar accepted results, not serialized
scalar output, determine resolver typing. A loadable object's own fields always
receive M, while callers may return M or K. Lists reject primitive strings.

Use singleton tuples as the only list spelling and nonNull as the wrapper helper:

```ts
interface TypeHelpers {
  nonNull<const T extends NullableTypeUse>(type: T): NonNullRef<T>;
  readonly string: ScalarRef<'String', string>;
  readonly id: ScalarRef<'ID', string>;
  readonly int: ScalarRef<'Int', number>;
  readonly float: ScalarRef<'Float', number>;
  readonly boolean: ScalarRef<'Boolean', boolean>;
}
```

These are members of Builder. Normalize `[User]` into a native ListType directly;
never parse type text. Reject tuples with zero or multiple entries, widened arrays
and nested NonNullRef. Named refs have no fluent methods. For `[User!]!`, write
`t.nonNull([t.nonNull(User)])`; this is 28 characters versus 31 for the equivalent
three-method expression. `t.list` duplicates tuple notation and is not exported.
Per-item flags become ambiguous on nested lists and are not supported. A literal
`nonNull:true` field/arg option is a thin outer-wrapper substitution, particularly
for `f.id({nonNull:true})`; it has no separate runtime semantics. Reject a duplicate
outer non-null wrapper and widened nonNull booleans. All other uses default nullable.

### Ref factories and recursion

```ts
interface RefFactories<C> {
  objectRef<M>(): <const N extends string>(name: N) => ObjectRef<N, M>;
  objectRef<const N extends string, K, V>(
    name: N, loader: LoaderHandle<K, C, V> & LoadedObject<V>,
  ): LoadableObjectRef<N, LoadedModel<V>, K, C, V>;
  interfaceRef<M>(): <const N extends string>(name: N) => InterfaceRef<N, M>;
  unionRef<M>(): <const N extends string>(name: N) => UnionRef<N, M>;
  inputRef<I>(): <const N extends string>(name: N) => InputRef<N, I>;
  enumRef<V extends string>(): <const N extends string>(name: N) => EnumRef<N, V>;
  scalarRef<I, R = I, O = R>():
    <const N extends string>(name: N) => ScalarRef<N, I, R, O>;
}
type LoadedModel<V> = Exclude<NonNullable<Awaited<V>>, FieldFailure> & object;
```

LoadedObject<V> is a diagnostic check requiring a non-never
NonNullable<Awaited<V>> that extends object and is not FieldFailure or a lazy token.
Exclude per-key FieldFailure from the inferred successful model, and reject lazy-token
row domains. Preserve V on the loader property: nullable and promise-valued rows are valid,
while the model domain excludes null/undefined. The loader-backed objectRef
inferred overload keeps its literal name, model and key without explicit generics.
Ref-before-definition remains necessary
for recursive schemas; defining fields inside a self-referencing initializer
creates circular inference. Ordinary refs carry names and domain witnesses only;
loadable refs additionally carry their immutable loader handle, never fields.

Retain currying only for explicit-domain ref factories. TypeScript 5.9 does not
partially infer later type arguments after an explicit model argument: a defaulted
name parameter becomes string. Repeating the name as a type argument or supplying
a separate phantom model token adds more ceremony. Apply the same rule to explicit
interface/union/input/enum/scalar domains. Reject widened string names. Reuse exact
ref identity for recall; a new same-name factory call is not an alias.

### Definitions and root roles

```ts
export interface Definition<R, Uses, Signatures, Metadata = {}> {
  readonly ref: R;
  readonly [definitionData]: { readonly uses: Uses; readonly signatures: Signatures;
    readonly metadata: Metadata };
}
```

Private aliases in the signatures have these precise meanings. RefOf unwraps a
Definition or returns its ref argument. Model<R> reads the model witness. Prior<F>
and Deps<F> read prior signatures and full referenced-ref uses, empty for bare
refs. FieldUses<F> collects the full type/arg refs including tuple/wrapper children;
Names only projects their diagnostic names. ObjectLike accepts ordinary object
refs or accumulated ordinary object definitions; InterfaceLike does the equivalent
for interfaces. LoadableLike accepts loader-backed refs or accumulated loadable
definitions. Ref parameter identity never changes. FieldMap, InterfaceFieldMap and
SubscriptionFieldMap admit only finished fields with the corresponding dispatch
modes. Merge rejects duplicate coordinates. Metadata retains interface edges,
abstract resolve names, root role, input/default signatures and loadable capability.

The following private method group supplies Builder<C,P>:

```ts
interface DefinitionMethods<C, P extends boolean> {
object<const R extends ObjectLike, const F extends FieldMap,
  const I extends readonly InterfaceLike[] = readonly []>(ref: R, config: {
    readonly fields: (f: FieldBuilder<Model<RefOf<R>>, C, P>) => F;
    readonly interfaces?: I;
    readonly description?: string;
  } & CheckObjectFields<R, F>
): Definition<RefOf<R>, Deps<R> | FieldUses<F> | RefsOf<I>,
  Merge<Prior<R>, F>, { readonly interfaces: I; readonly role: 'object' }>;

interface<const R extends InterfaceLike, const F extends InterfaceFieldMap,
  const I extends readonly InterfaceLike[] = readonly [], const RN extends string = never>(
  ref: R, config: {
    readonly fields: (f: InterfaceFieldBuilder<P>) => F;
    readonly interfaces?: I;
    readonly resolveType?: (value: Model<RefOf<R>>, ctx: C, field: ResolverField) =>
      PromiseOrValue<RN | null | undefined>;
    readonly description?: string;
  }
): Definition<RefOf<R>, Deps<R> | FieldUses<F> | RefsOf<I>, Merge<Prior<R>, F>,
  { readonly interfaces: I; readonly resolveNames: RN; readonly role: 'interface' }>;

union<const R extends UnionRefLike, const Members extends readonly ObjectRefLike[]>(
  ref: R, config: {
    readonly types: Members;
    readonly resolveType: (value: Model<RefOf<R>>, ctx: C, field: ResolverField) =>
      PromiseOrValue<Names<Members> | null | undefined>;
    readonly description?: string;
  } & CheckUnionModels<R, Members>
): Definition<RefOf<R>, Members[number], Members, { readonly role: 'union' }>;

enum<const R extends EnumRefLike, const V extends readonly EnumNames<R>[]>(ref: R, config: {
  readonly values: V; readonly description?: string;
} & CheckExactEnumNames<R, V>): Definition<RefOf<R>, never, V, { readonly role: 'enum' }>;

input<const R extends InputRefLike, const F extends InputFieldMap>(ref: R, config: {
  readonly fields: (a: InputBuilder) => F;
  readonly oneOf?: false; readonly description?: string;
} & CheckInputShape<R, F>): Definition<RefOf<R>, InputUses<F>, F, { readonly oneOf: false }>;
input<const R extends InputRefLike, const F extends InputFieldMap>(ref: R, config: {
  readonly fields: (a: InputBuilder) => F;
  readonly oneOf: true; readonly description?: string;
} & CheckOneOf<R, F>): Definition<RefOf<R>, InputUses<F>, F, { readonly oneOf: true }>;

scalar<const R extends ScalarRefLike>(ref: R, config: {
  readonly coerceInput: (raw: unknown) => ScalarInput<R>;
  readonly coerceLiteral: (literal: Value, variables: ValueMap) => ScalarInput<R>;
  readonly coerceResult: (value: ScalarResult<R>) => ScalarOutput<R>;
  readonly description?: string;
}): Definition<RefOf<R>, never, never, { readonly role: 'scalar' }>;

subscription<const R extends ObjectLike, const F extends SubscriptionFieldMap>(ref: R, config: {
  readonly fields: (f: SubscriptionFieldBuilder<Model<RefOf<R>>, C, P>) => F;
  readonly description?: string;
}): Definition<RefOf<R>, Deps<R> | FieldUses<F>, Merge<Prior<R>, F>,
  { readonly role: 'subscription' }>;

schema<const Q extends ObjectDefinition, const T extends readonly AnyDefinition[],
  const M extends ObjectDefinition | undefined = undefined,
  const S extends SubscriptionDefinition | undefined = undefined>(options: {
    readonly query: Q;
    readonly mutation?: M;
    readonly subscription?: S;
    readonly types: T;
    readonly description?: string;
  } & RootOption<RootModels<Q, M, S>> & CompleteSchema<Q | M | S | T[number]>
): BuilderBundle<C>;
}
```

Query and mutation use ordinary object definitions. The descriptive aliases
objectType, queryType and mutationType share object; interfaceType, unionType,
enumType, inputType, scalarType and subscriptionType share the corresponding
short methods. These aliases add no wrapper or distinct definition grammar. Only t.subscription introduces the subscription role. Reject that role
at query/mutation roots and reject ordinary objects in the subscription slot.
Recall t.object or t.interface with the same ref to produce independent fragments,
or recall a prior definition to accumulate its fields and dependencies. Reject
callbacks on interfaces: their fields are declarations, args, descriptions,
deprecations and policies only. Concrete coordinates own implementations; do not
copy callbacks or invent override rules. Interface model/property agreement is
checked on implementing concrete objects, not on the interface declaration itself.

Conditional field/argument declarations retain every possible branch dependency
and validate every possible default resolver/source requirement. A valid branch
cannot mask an incompatible branch or erase its referenced input type.

The private checks are normative, not arbitrary extension points:

- CheckObjectFields checks only default-mode fields against matching model keys,
  including compatible native methods `(args,ctx,field)` with the model as this;
  explicit/batch callbacks already have contextual parent/output checks. A missing
  property or nullability/type mismatch produces a field-naming branded diagnostic.
- CheckUnionModels requires each member model to be included in the union model
  and the union model to be covered by its members. Abstract resolve names must
  be possible object names. Capture interface RN and membership edges until schema;
  if resolveType is omitted, require a valid literal __typename discriminant on
  the model union. Keep native runtime schema validation authoritative.
- CheckExactEnumNames requires a literal tuple covering the declared name union
  exactly once. Enums have no value mapping.
- CheckInputShape requires exact bidirectional agreement between the declared input
  domain and inferred field shape (including optionality/default presence). OneOf
  instead requires an exclusive union: one required non-null member and all others
  optional never; all declared fields nullable and defaultless.
- RootOption requires root assignable to the intersection of root parent models,
  unless an empty object satisfies all of them. In that case omission emits a
  fresh empty root object at assembly. A native caller overriding bundle.root
  opts into the low-level unknown boundary.
- CompleteSchema starts from supplied roots and types fragments only, recursively
  checks every referenced type/arg/interface/union member and its kind, exact bidirectional domain agreement and loadable capability, then reports missing names as
  `Types referenced but missing from schema({ types }): ${Missing}`. Ordinary
  references may target the same identity's enriched loadable definition; a
  loadable reference cannot target an ordinary definition or a different key
  domain. Reject incompatible same-name domains, widened definition/name arrays and
  duplicate coordinates. TypeScript is structurally typed and cannot distinguish
  two calls producing identical ref domains. Enforce exact ref object identity
  during assembly, including across ESM/CJS; do not claim per-call static generativity. Roots join implicitly; require literal types:[] even
  when empty. Omitted independent fragments intentionally omit their fields.

Evaluate declaration diagnostics after field-map inference. The implementation
uses a conditional diagnostic rest tuple on definition methods to avoid contextual
constraints widening the inferred map. Valid calls still take exactly ref and config;
invalid declarations require an uninhabitable diagnostic argument. This is an
inference mechanism, not a third user-supplied argument or a continuation call.

Finished fields retain an invariant argument-map witness so conditional branches
with different arguments cannot collapse to the empty-map variant. Callback
fields retain contravariant source-model/context witnesses and an exact
incremental-profile witness. Definitions retain their context requirement,
and recall preserves prior interface edges and abstract resolver names. Validate
these witnesses when fields/definitions move across builders; a richer supplied
context may satisfy a narrower requirement. Runtime field records also retain the
normalized feature profile and assembly rejects mixed-profile fields. This adds
no resolver wrapper or execution-time lookup.

Definitions retain only derived signatures, ref uses and metadata, not complete
inferred callback/config types. All JavaScript/cast/runtime-array boundaries still
need runtime checks. Do not claim completeness proves every GraphQL schema rule.

### Fields, scalar shorthand overloads and policies

```ts
export type FieldPolicy<A> = {
  readonly pagination?: { readonly sizeArgument: IntArgNames<A>;
    readonly defaultSize?: number; readonly maxSize?: number };
  readonly bulkIds?: { readonly argument: IDListArgNames<A>; readonly maxIds?: number };
  readonly costWeight?: number;
};
type ApplyNonNull<T, N extends boolean> = [N] extends [true]
  ? T extends NullableTypeUse ? NonNullRef<T> : never : T;
type Args<A extends ArgMap> = ArgumentShape<A>;
type Base<T, A extends ArgMap, N extends boolean> = {
  readonly type: T; readonly args?: A; readonly nonNull?: N;
  readonly fieldPolicies?: FieldPolicy<A>;
  readonly description?: string; readonly deprecationReason?: string;
};
type PlainResolve<M, A, C, T, P extends boolean> =
  (parent: M, args: Arguments<A & object>, ctx: C) => ResolveOutput<T, P, C>;
type RichResolve<M, A, C, T, P extends boolean> =
  (parent: M, args: Arguments<A & object>, ctx: C, field: ResolverField<A & object>) =>
    ResolveOutput<T, P, C>;
interface FieldDefinition<T, A, Mode, E = never, Source = any, C = any, P extends boolean = boolean> {
  readonly [fieldData]: { readonly type: T; readonly args: A; readonly mode: Mode;
    readonly event: E; readonly requires: (parent: Source, context: C) => void;
    readonly profile: P; readonly argumentDomain: (args: A) => A };
}
export interface FieldBuilder<M, C, P extends boolean> {
  field<const T extends OutputTypeUse, const A extends ArgMap = {}, const N extends boolean = false>(
    options: Base<T, A, N> & DefaultOnly & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'default', never, M, C, P>;
  field<const T extends OutputTypeUse, const A extends ArgMap = {}, const N extends boolean = false>(
    options: Base<T, A, N> & {
      readonly resolve: PlainResolve<M, Args<A>, C, ApplyNonNull<T, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'resolve', never, M, C, P>;
  field<const T extends OutputTypeUse, const A extends ArgMap = {}, const N extends boolean = false>(
    options: Base<T, A, N> & {
      readonly resolve: RichResolve<M, Args<A>, C, ApplyNonNull<T, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'resolve', never, M, C, P>;
  field<const T extends OutputTypeUse, const A extends ArgMap = {}, const N extends boolean = false>(
    options: Base<T, A, N> & {
      readonly resolve: PlainResolve<M, Args<A>, C, ApplyNonNull<T, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'resolve', never, M, C, P>;
  batch<const T extends OutputTypeUse, const A extends ArgMap = {}, const N extends boolean = false>(options:
    Base<T, A, N> & { readonly resolve: (
      field: ResolverField<Args<A>>, parents: readonly M[], ctx: C,
    ) => PromiseOrValue<readonly ResolveOutput<ApplyNonNull<T, N>, P, C>[]> } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'batch', never, M, C, P>;
  readonly string: ScalarField<M, C, P, StringRef>;
  readonly id: ScalarField<M, C, P, IDRef>;
  readonly int: ScalarField<M, C, P, IntRef>;
  readonly float: ScalarField<M, C, P, FloatRef>;
  readonly boolean: ScalarField<M, C, P, BooleanRef>;
}
interface ScalarField<M, C, P extends boolean, R> {
  <const A extends ArgMap = {}, const N extends boolean = false>(options?:
    Omit<Base<R, A, N>, 'type'> & DefaultOnly & CheckOuter<R, N>
  ): FieldDefinition<ApplyNonNull<R, N>, A, 'default', never, M, C, P>;
  <const A extends ArgMap = {}, const N extends boolean = false>(options:
    Omit<Base<R, A, N>, 'type'> & {
      readonly resolve: PlainResolve<M, Args<A>, C, ApplyNonNull<R, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<R, N>
  ): FieldDefinition<ApplyNonNull<R, N>, A, 'resolve', never, M, C, P>;
  <const A extends ArgMap = {}, const N extends boolean = false>(options:
    Omit<Base<R, A, N>, 'type'> & {
      readonly resolve: RichResolve<M, Args<A>, C, ApplyNonNull<R, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<R, N>
  ): FieldDefinition<ApplyNonNull<R, N>, A, 'resolve', never, M, C, P>;
  <const A extends ArgMap = {}, const N extends boolean = false>(options:
    Omit<Base<R, A, N>, 'type'> & {
      readonly resolve: PlainResolve<M, Args<A>, C, ApplyNonNull<R, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<R, N>
  ): FieldDefinition<ApplyNonNull<R, N>, A, 'resolve', never, M, C, P>;
}
type DefaultOnly = { readonly resolve?: never; readonly plainResolver?: never };
type CheckOuter<T, N extends boolean> = boolean extends N
  ? { readonly '~error': 'nonNull must be a literal boolean' }
  : N extends true ? T extends NonNullRef
    ? { readonly '~error': 'Type is already non-null' } : {} : {};
```

The private built-in aliases are:

```ts
type StringRef = ScalarRef<'String', string>;
type IDRef = ScalarRef<'ID', string>;
type IntRef = ScalarRef<'Int', number>;
type FloatRef = ScalarRef<'Float', number>;
type BooleanRef = ScalarRef<'Boolean', boolean>;
```

These are the exact scalar properties on TypeHelpers. ApplyNonNull is evaluated only after CheckOuter has proved T is
nullable when N is true and N is literal. Its conditional rejects invalid types
rather than intersecting with a broad ref domain, which could erase a scalar
result witness. For omitted nonNull, N is false. Never infer flag literals from
resolver return values; resolver output follows the declared type and flags.

The declaration-only interface field overloads are:

```ts
export interface InterfaceFieldBuilder<P extends boolean> {
  field<const T extends OutputTypeUse, const A extends ArgMap = {}, const N extends boolean = false>(
    options: Base<T, A, N> & InterfaceOnly & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'declaration', never, any, any, P>;
  readonly string: ScalarDeclaration<StringRef, P>;
  readonly id: ScalarDeclaration<IDRef, P>;
  readonly int: ScalarDeclaration<IntRef, P>;
  readonly float: ScalarDeclaration<FloatRef, P>;
  readonly boolean: ScalarDeclaration<BooleanRef, P>;
}
interface ScalarDeclaration<R, P extends boolean> {
  <const A extends ArgMap = {}, const N extends boolean = false>(options?:
    Omit<Base<R, A, N>, 'type'> & InterfaceOnly & CheckOuter<R, N>
  ): FieldDefinition<ApplyNonNull<R, N>, A, 'declaration', never, any, any, P>;
}
type InterfaceOnly = { readonly resolve?: never; readonly plainResolver?: never;
  readonly batch?: never; readonly subscribe?: never };
```

Expose no batch or subscription member on InterfaceFieldBuilder. Model agreement
is checked on implementing objects; declarations are not property-read dispatch.

For explicit callbacks route fn.length<4 to plainResolvers and fn.length>=4 to
resolvers once at assembly. plainResolver overrides: true calls three arguments,
false supplies metadata even when rest/default parameters lower length to zero.
Reject a required fourth parameter with true. A dynamic boolean override is
also accepted, but its callback must be safe with three arguments; use literal
false for a callback requiring metadata. Keep original function identity and
emit no wrapper or resolver view on plain paths. f.batch maps directly to native
batchResolvers; it has no plainResolver option or per-object resolve alternative.

Policy filters inspect refs after outer normalization: pagination accepts Int or
Int!, not Float/TS number; bulkIds accepts exactly one ID list layer with either
nullability at list/item. Apply schema's existing positive-integer/Infinity checks
and defaults 20/100/50; costWeight must be finite. Store policy metadata on schema.

### Inputs and defaults

```ts
interface InputDefinition<T, HasDefault extends boolean> {
  readonly [inputData]: { readonly type: T; readonly hasDefault: HasDefault };
}
type InputBaseOptions<T, N extends boolean> = {
  readonly type: T; readonly nonNull?: N; readonly description?: string;
};
type DefaultLiteral<T> = T extends NonNullRef
  ? Exclude<ConstValue, { readonly kind: typeof Kind.Null }> : ConstValue;
interface InputField {
  <const T extends InputTypeUse, const N extends boolean = false>(options:
    InputBaseOptions<T, N> & NoDefault & CheckOuter<T, N>
  ): InputDefinition<ApplyNonNull<T, N>, false>;
  <const T extends InputTypeUse, const N extends boolean = false>(options:
    InputBaseOptions<T, N> & { readonly default: NoInfer<ExternalConstant<ApplyNonNull<T, N>>>;
      readonly defaultLiteral?: never } & CheckOuter<T, N>
  ): InputDefinition<ApplyNonNull<T, N>, true>;
  <const T extends InputTypeUse, const N extends boolean = false>(options:
    InputBaseOptions<T, N> & { readonly defaultLiteral: DefaultLiteral<ApplyNonNull<T, N>>;
      readonly default?: never } & CheckOuter<T, N>
  ): InputDefinition<ApplyNonNull<T, N>, true>;
}
interface ScalarInput<R> {
  <const N extends boolean = false>(options?:
    Omit<InputBaseOptions<R, N>, 'type'> & NoDefault & CheckOuter<R, N>
  ): InputDefinition<ApplyNonNull<R, N>, false>;
  <const N extends boolean = false>(options:
    Omit<InputBaseOptions<R, N>, 'type'> & { readonly default: NoInfer<ExternalConstant<ApplyNonNull<R, N>>>;
      readonly defaultLiteral?: never } & CheckOuter<R, N>
  ): InputDefinition<ApplyNonNull<R, N>, true>;
  <const N extends boolean = false>(options:
    Omit<InputBaseOptions<R, N>, 'type'> & { readonly defaultLiteral: DefaultLiteral<ApplyNonNull<R, N>>;
      readonly default?: never } & CheckOuter<R, N>
  ): InputDefinition<ApplyNonNull<R, N>, true>;
}
type NoDefault = { readonly default?: never; readonly defaultLiteral?: never };
export interface InputBuilder {
  readonly field: InputField;
  readonly string: ScalarInput<StringRef>;
  readonly id: ScalarInput<IDRef>;
  readonly int: ScalarInput<IntRef>;
  readonly float: ScalarInput<FloatRef>;
  readonly boolean: ScalarInput<BooleanRef>;
}
```

The normalized constant and argument helper types are:

```ts
type ExternalConstantBase<T> = T extends readonly [infer Item]
  ? readonly ExternalConstant<Item>[] :
  T extends StringRef | IDRef | IntRef | FloatRef | BooleanRef ? InputOf<T> :
  T extends EnumRef<string, infer V> ? V : never;
type ExternalConstant<T> = T extends NonNullRef<infer Inner>
  ? NonNullable<ExternalConstantBase<Inner>> :
  [ExternalConstantBase<T>] extends [never] ? never : ExternalConstantBase<T> | null;
type ArgMap = Readonly<Record<string, InputDefinition<InputTypeUse, boolean>>>;
type RequiredArgKeys<A extends ArgMap> = {
  [K in keyof A]: A[K] extends InputDefinition<infer T, infer D>
    ? T extends NonNullRef ? K : D extends true ? K : never : never;
}[keyof A];
type ArgValue<D> = D extends InputDefinition<infer T, infer HasDefault>
  ? HasDefault extends true ? Exclude<Input<T>, undefined> : Input<T> : never;
type ArgumentShape<A extends ArgMap> = {
  readonly [K in RequiredArgKeys<A>]: ArgValue<A[K]>;
} & { readonly [K in Exclude<keyof A, RequiredArgKeys<A>>]?: ArgValue<A[K]> };
```

Builder.arg has exactly type InputField. Use it for argument maps. ExternalConstant
is nullable built-in scalar input, enum name or a readonly list of these, following
wrapper nullability; it is never for custom scalar or named input-object refs.
Use `defaultLiteral: ConstValue` for those refs, including nested input objects.
For a nonNull:true option validate default against the normalized non-null type,
not the nullable input ref; a null default is invalid. For statically non-null input uses, the defaultLiteral overload also excludes
a top-level Kind.Null; this does not infer custom-scalar domains from AST values.
Native schema validation checks literal compatibility and rejects variables at untyped boundaries. Build
constant AST records directly. Scalar hooks run at input coercion time; serialized
results are not assumed to invert coerced scalar domains.

ExternalConstant never contains undefined, including nested lists. Under the
workspace's optional-property semantics, explicit default:undefined or
defaultLiteral:undefined selects the no-default overload and means omission;
assembly must use that same rule. It does not create a present default witness.

ArgumentShape maps non-null/defaultless entries to required properties, nullable/
defaultless entries to optional properties, and defaulted entries to present
properties retaining nullable values when allowed. A required property whose
value can be undefined from an explicit undefined default is forbidden: defaults
must be real GraphQL constants. Input object default-presence rules mirror native
coercion. Arguments applies deep readonly once. OneOf schema fields have no defaults
and no non-null wrapper, while the selected caller member is non-null.

### Subscription fields without continuation calls

```ts
type SubscriptionBase<Root, C, T, A extends ArgMap, E, N extends boolean> = Base<T, A, N> & {
  readonly subscribe: (
    root: Root, args: Arguments<Args<A>>, ctx: C, field: ResolverField<Args<A>>,
  ) => PromiseOrValue<AsyncIterable<E>>;
};
export interface SubscriptionFieldBuilder<Root, C, P extends boolean> {
  subscription<const T extends OutputTypeUse, const A extends ArgMap = {}, E = unknown,
    const N extends boolean = false>(options: SubscriptionBase<Root, C, T, A, E, N> & {
      readonly resolve: PlainResolve<NoInfer<E>, Args<A>, C, ApplyNonNull<T, N>, P>;
      readonly plainResolver: true;
    } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'subscription', E, Root, C, P>;
  subscription<const T extends OutputTypeUse, const A extends ArgMap = {}, E = unknown,
    const N extends boolean = false>(options: SubscriptionBase<Root, C, T, A, E, N> & {
      readonly resolve: RichResolve<NoInfer<E>, Args<A>, C, ApplyNonNull<T, N>, P>;
      readonly plainResolver?: false;
    } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'subscription', E, Root, C, P>;
  subscription<const T extends OutputTypeUse, const A extends ArgMap = {}, E = unknown,
    const N extends boolean = false>(options: SubscriptionBase<Root, C, T, A, E, N> & {
      readonly resolve: PlainResolve<NoInfer<E>, Args<A>, C, ApplyNonNull<T, N>, P>;
      readonly plainResolver: boolean;
    } & CheckOuter<T, N>
  ): FieldDefinition<ApplyNonNull<T, N>, A, 'subscription', E, Root, C, P>;
}
```

Put inline subscribe before resolve in the options object: TypeScript's contextual
inference follows property order for these callbacks. NoInfer keeps E inferred
from the producer, not from the consumer. A separately typed source function
permits either property order. Do not assert inference for reversed inline
callbacks or hide unknown through casts. Resolve is required even for identity
payload projection. Its parent is E, never the subscription root model. Preserve
inferred argument shapes for both callbacks. Source callbacks always receive the
rich source field; event resolve uses the ordinary arity/override routing.
SubscriptionFieldBuilder has no ordinary field/batch members. Only t.subscription
supplies it. A subscription field is finished by this one call.

### Context-bound loader handles and loadable objects

Builder.loader binds only C; infer K from the annotated keys parameter and V from
the batch return. No model/key/context triple of explicit type arguments is needed.
A separate loader can still use createLoader from execution. Both return the same
noncallable handle and .load creates a lazy token, not a promise or a flush.

```ts
interface BoundLoaders<C> {
  loader<K, V, Q = K>(options: LoaderOptions<K, C, V, Q>): LoaderHandle<K, C, V>;
}
type KeyConfig<K, M> = [K] extends [string | number]
  ? { readonly isKey?: (value: K | M) => value is K }
  : { readonly isKey: (value: K | M) => value is K };
interface LoadableDefinitions<C, P extends boolean> {
loadableObject<const R extends LoadableLike, const F extends FieldMap,
  const I extends readonly InterfaceLike[] = readonly []>(ref: R, config: {
    readonly fields: (f: FieldBuilder<Model<RefOf<R>>, C, P>) => F;
    readonly interfaces?: I;
    readonly description?: string;
  } & KeyConfig<KeyOf<RefOf<R>>, Model<RefOf<R>>> & CheckKeyDomain<RefOf<R>>
    & CheckObjectFields<R, F>
): Definition<RefOf<R>, Deps<R> | FieldUses<F> | RefsOf<I>, Merge<Prior<R>, F>,
  { readonly interfaces: I; readonly role: 'loadable' }>;
}
```

LoadableLike must carry the loader from objectRef(name,handle). Do not require a
second loader option on loadableObject, and reject t.object on a loader-backed ref.
Its stored handle is immutable; recall cannot replace it or change key domains.
With object models, a string/number is unambiguously a key. The default classifier
uses those two typeof cases; generic K is erased, so typed callers enforce which
primitive domain the loader accepts. Do not claim string-only loaders infer a
runtime discriminator. A supplied isKey overrides the default, including for
primitive brands; custom/composite keys require the guard. Bigint, boolean and symbol keys use explicit guards; they remain disjoint from
object-backed models and do not require composite-object discriminants.

For composite keys require disjoint literal brands/discriminants in key and model.
CheckKeyDomain rejects assignable key/model pairs and requires a common
incompatible literal discriminator or mutually exclusive nominal brands for
composite domains. Otherwise use explicit loader.load rather than implicit
loadable key adaptation. Runtime still trusts the explicit predicate;
TypeScript cannot prove arbitrary structural disjointness. Normalize key identity
through cacheKey independently of classification. A fetched model or raw cache hit
resumes object expansion through a private already-loaded continuation, bypassing
key detection for that named target. Never mark application objects or repeatedly
classify the same fetched model as a key. Null/undefined rows enter normal GraphQL
nullability completion, not the classifier. Returning full models does not prime
the loader cache: there is no guaranteed inverse key.

Emit objectLoaders by object name; perform adaptation in shared concrete object
completion, covering resolverless properties, list entries and batch results with
no synthesized field wrapper. Abstract results require actual objects or explicit
loader.load before abstract resolution; a bare key cannot choose an abstract
member. Exclude loadable targets from projected/direct-object shortcuts unless
those paths invoke equivalent completion. Keep ordinary property/plain callback
identity and empty-registry fast paths unchanged and performance-gated.

### Builder composition and native bundle

Builder<C,P> comprises RefFactories<C>, TypeHelpers, BoundLoaders<C>, the definition
methods above and readonly arg:InputField. These are closed implementation
contracts, not plugin interfaces. The private method groups are not exported.

```ts
export interface Builder<C, P extends boolean = false>
  extends RefFactories<C>, TypeHelpers, BoundLoaders<C>,
    DefinitionMethods<C, P>, LoadableDefinitions<C, P> {
  readonly arg: InputField;
}
```

The native output is:

```ts
export type BuilderBundle<C> = Readonly<{
  schema: Schema;
  root: unknown;
  plainResolvers?: NonNullable<ResolverOptions<C>['plainResolvers']>;
  resolvers?: NonNullable<ResolverOptions<C>['resolvers']>;
  batchResolvers?: NonNullable<ResolverOptions<C>['batchResolvers']>;
  abstractResolvers?: NonNullable<ResolverOptions<C>['abstractResolvers']>;
  subscribeResolvers?: NonNullable<ExecutionRequest<C>['subscribeResolvers']>;
  scalars?: ReadonlyMap<string, ScalarHooks>;
  objectLoaders?: Readonly<Record<string, ObjectLoader<C>>>;
}>;
```

Validate root models at assembly and include the safe root. Omit empty registries
and the empty scalar map; truthy empty objects disable native admissions. Freeze
nonempty records, reject duplicate own coordinates and retain original callbacks.
Erase typed scalar/loader domains once inside assembly. Construct complete native
AST definition records with numeric Kind and explicit empty arrays; never call
typeRef or import schema's public barrel/either parser. Field policies belong on
schema metadata, not another bundle registry. Runner validateSchema remains on
by default: builder completeness does not prove every GraphQL schema rule.

Incremental-profile ordinary execute and the bound facade must select inline
incremental completion even without defer/stream directives. The runner already
selects its inline path from the bound schema profile. Give subscription events a
private inline delivery adapter so async lists work with ordered ExecutionResult
events and fresh Engine scopes, without staged subscription payloads. Preserve
default-profile ordinary fast paths and the directive restrictions in LLP 0010.
These core paths are covered by the inline-profile execution/runtime suites;
benchmark default-profile entry costs separately from the enabled delivery path.

### Development SDL saving

```ts
export function saveSDL(
  bundle: Pick<BuilderBundle<unknown>, 'schema'>,
  options: {
    readonly path: string;
    readonly write: (path: string, sdl: string) => void | PromiseLike<void>;
  },
): void | PromiseLike<void>;
```

Export only from builder/dev. Print canonical native schema metadata, save just SDL
through the host writer, and generate no code. No Node builtin, watcher or write
side effect belongs in the root package. Later type emission stays outside v1.

## Complete application example

This example fixes the intended nullable/default/loader/subscription relationships.
The model domains are application types. The writer is a separate
development script invocation, not runner startup work.

```ts
import { createBuilder } from '@gqqql/builder';
import { createRunner } from '@gqqql/runtime/runner';

type UserModel = { id: string; name: string | null; friends: readonly string[] };
type UserEvent = { user: UserModel };
type Context = {
  users(ids: readonly string[], signal: AbortSignal): readonly UserModel[];
  userEvents(id: string): AsyncIterable<UserEvent>;
};
const t = createBuilder<Context>();
const users = t.loader({
  batch: (ids: readonly string[], ctx, signal) => ctx.users(ids, signal),
});
const User = t.objectRef('User', users);
const UserType = t.loadableObject(User, { fields: f => ({
  id: f.id({ nonNull: true }),
  name: f.string(),
  friends: f.field({ type: t.nonNull([t.nonNull(User)]) }),
}) });
const Query = t.objectRef<{}>()('Query');
const QueryType = t.object(Query, { fields: f => ({
  user: f.field({
    type: User,
    args: { id: t.arg({ type: t.id, nonNull: true }) },
    resolve: (_root, { id }) => users.load(id),
  }),
}) });
const Subscription = t.objectRef<{}>()('Subscription');
const SubscriptionType = t.subscription(Subscription, { fields: f => ({
  userChanged: f.subscription({
    type: User,
    args: { id: t.arg({ type: t.id, nonNull: true }) },
    subscribe: (_root, { id }, ctx) => ctx.userEvents(id),
    resolve: event => event.user,
  }),
}) });
const bundle = t.schema({ query: QueryType, subscription: SubscriptionType, types: [UserType] });
function makeApp(requestContext: Context) {
  return createRunner({ ...bundle, context: () => requestContext, validateSchema: true });
}
```

The host supplies Context to makeApp and installs its returned Fetch handler.
The Context contract deliberately separates backing services from loader state. For a mutation,
create another ordinary object definition and supply mutation:MutationType. For
projection, use `users.load(id, user => user.name)` in a String field. It shares
raw fetch/cache identity with `users.load(id)` and other projections. For async
lists use `createBuilder<Context>({features:{incrementalDelivery:true}})` and the
same field grammar; disable AsyncIterable typing for default/widened profiles.

Development invocation:

```ts
import { writeFile } from 'node:fs/promises';
import { saveSDL } from '@gqqql/builder/dev';
await saveSDL(bundle, { path: 'schema.graphql', write: writeFile });
```

SDL still presents dense pure contracts more compactly. This builder gains
agreement between backing model, arguments and resolver output, removes coordinate
strings and context-owned loader boilerplate, and lets key-backed properties load
themselves. Compare the full schema, implementation and model bridge, not scalar
syntax alone. The same SDL twin must print `id: ID!`, `friends: [User!]!`, and the
subscription field/args exactly as declared here. No cast is needed at call sites.

## TypeScript inference evidence and acceptance

Use TypeScript 5.9.3 under strict, noEmit, ES2022 and NodeNext module/resolution
settings. The 2026-12-13 scratch fixtures were outside the repository and deleted;
retain these exact positive/negative cases in the later test-d suite. They test
inference contracts, not the yet-unimplemented complete builder/runtime.

- Factory overloads inferred false for no options/explicit false, true for literal
  true and boolean for widened settings; unknown feature names were rejected.
  An explicit context generic did not suppress literal overload selection.
- One-object subscription overloads passed six exact type-equality assertions and
  four expected-error assertions, covering rich/plain/omitted args/explicit false/
  async sources, exact event payload, arguments and field.args. Wrong event members,
  incompatible event annotations and a required fourth plain parameter failed.
  Reversed inline callback order produced unknown; a named typed source worked
  in either order. Dynamic boolean overrides accepted three-argument callbacks
  and rejected a required fourth parameter. Do not promise order-independent
  inline contextual inference.
- Explicit-model non-curried refs with a defaulted name generic inferred string,
  not the literal. Curried refs retained exact names. Loader-backed objectRef
  inferred literal User, model, key and nullable/awaited row domains without curry.
- Wrapper/output/field/default fixtures passed seven exact type-equality assertions
  and 21 expected-error checks for item/outer nullability, primitive string lists,
  async default/widened profiles, tuple arity, repeated non-null, normalized scalar
  shorthand output, required/defaulted arguments, projection result domains and
  built-in/custom-scalar defaults. Conditional nonNull normalization must preserve
  the exact ref domain rather than intersecting it with an any-bearing union.
- Bound loader/loadable fixtures consumed eight expected errors: wrong key,
  missing projection member, PromiseLike assignment, .then, missing composite
  guards, scalar-result loadable and wrong ordinary-ref key capability. Positive
  assertions retained context, row, projection, literal name and object domains.

Overloaded conditional resolver signatures do not always contextually preserve
return literals. For enum arrays and object discriminants, use a typed producer
or `as const` on the returned enum/discriminant value when TypeScript widens it.
Do not widen the declared enum/model domain to admit arbitrary strings.

TypeScript accepts await on arbitrary values. `await users.load(id)` is therefore
legal but only returns the token after JavaScript await semantics; it does not
fetch or flush. No .then/PromiseLike is exposed. Return tokens directly from
resolvers to keep synchronous completion and breadth alignment.

## Package integration in the implementation round

Update LLP 0003's package table to give builder ownership of typed schema and
resolver assembly. Insert a builder layer after execution and before graphql-js
and runtime in `scripts/check-graph.mjs`; neither runtime nor shim must depend on
builder. Its production workspace dependencies are exactly ast, schema (imports
only schema/internal), values, execution and printer. Use `workspace:*`, declare
all imports, and keep parsers out of the root and dev transitive runtime graphs.
Add a source-import restriction preventing builder from importing schema's public
barrel or parser packages, because layer order alone cannot enforce this boundary.
Also update the twelve-package wording, package map and the hard-coded package
count in `scripts/canary-changeset.mjs` in the implementation round, without
running versioning/release commands.

Use LLP 0001's package template, src root and dev export entries, gqqql-source
conditions first and separate ESM/CJS declarations. Shared Rollup derives both
entries; preserve shared tags/config identity across entries and formats. No
custom bundler or generated runtime source. Add builder to built consumer and
pack metadata checks; ensure lockfile and verification dev dependencies name it.
No dedicated pack-audit script exists at this snapshot: add an explicit audit of
exports/main/module/types targets, relative chunks, workspace dependency rewriting,
MIT license, README and files allowlist. Do not publish or install temporary tarballs.

Extend `verification/build-entries.test.mjs`: it currently tests synthetic entry
sharing, Node isolation and fatal diagnostics, not all real public exports. Enumerate
all package export paths, compile ESM/CJS NodeNext consumers against built artifacts
without gqqql-source, and run valid imports. Check private tag/config identity and
that root does not reach dev. Change execution's module-local Symbol() tags to
versioned package-private Symbol.for protocol keys for lazy/failure/config
metadata, shared by ESM/CJS; validate branded shape at the boundary. Config lives
on the stable handle under that private shared key, not in a format-local
WeakMap. Preserve nominal declaration identity through ESM forwarding to execution's
canonical CJS declaration graph; merely sharing runtime symbols is insufficient. Test
CJS-created loader handles/projected lazy values in ESM execution and the
reverse, including failure tags. Do not promise interoperation across protocol
versions or with hostile forged values. Instrument module resolution in fresh ESM and CJS
processes to fail if loading builder plus runtime/runner loads schema-parser.
Also test runner alone, so removing builder cannot hide runner regressions.
Executable query parsing is allowed. Keep Node builtin imports confined to the
runtime Node adapter; the development writer relies on the host instead.

## Verification and acceptance

No implementation is accepted from type signatures alone. Every following gate
is required for its applicable implementation round; the 500-type TypeScript
compile-cost budget is explicitly skipped.

- Add a builder `*.test-d.ts` suite at least covering the breadth of the 583-line
  prior-art builder suite, with independently authored expectations: literal and
  widened names; recursion without circular inference; nullable/non-null nested
  lists; rejected string iterables; sync/async/lazy elements; incremental true,
  false and widened profiles; missing types naming the type; all recall fragments;
  output/input separation; object/interface/union membership; default-property
  shapes and callable defaults; plain override/arity/rest functions; args, nested
  readonly inputs and default presence; nullable defaults; OneOf exclusivity and
  forbidden defaults; enum coverage; scalar I/R/O domains and native literal types;
  pagination Int-name and bulk-ID-list-name filters; batch parent/order/result
  types; subscription payload-to-resolve inference; loadable keys, objects,
  composite brands and overlap rejection. Assert diagnostic text where promised.
- Build SDL twins for every v1 feature and representative combinations. Require
  identical canonical printed SDL and execution results, including custom scalar
  inputs/literals/results, default args, errors/paths, abstract resolution,
  subscriptions and staged list output. Build expectations from Spec and native
  contracts; use GraphQL.js only for permitted black-box comparisons (LLP 0004).
- Benchmark the same compiled schema and callbacks against handwritten SDL plus
  registries. Exclude schema construction from execution timing, separately report
  startup/printing, verify callback identity and no synthesized resolver on default
  fields, and run the LLP 0013 kit gate with zero wrapper tax. Compare built
  artifacts on the same toolchain, exact resolved dependencies and feature profile.
- Add a wave-loader benchmark with repeated sibling keys, new keys at later depths,
  cross-wave hits, projection variants, synchronous batches, async batches, errors,
  cancellation and serial-root invalidation. Assert call counts before timing:
  at most one batch per loader per flush, zero calls for all-hit waves, one result
  per unique miss, sync zero mandatory hop. Compare equivalent workload and raw
  results against GraphQL.js plus DataLoader using public APIs only; do not confuse
  microtask batches with breadth waves. Report unique keys, calls and cache hits
  alongside throughput and allocations. Retain no-loader query/mutation baselines.
- Run full `pnpm run verify` after frozen-lockfile install and local published
  example fixture generation under LLP 0012; it includes spec examples, check,
  tests, build and built conformance. Run built export/NodeNext/pack/no-SDL checks
  as explicit gates too; source tests cannot establish published boundaries.
- Run conditional execution models and mutation needles whenever execution changes.
  Extend the models below before accepting the cache/adapter implementation.
- Obtain a fresh cross-model review of concrete implementation, declarations and
  measurements; address objections before the later round is accepted.

### Models and mutation needles

The existing [execution model guide](../packages/execution/tla/README.md) and
[LLP 0012](0012-tla-verification.guide.md) route runners and mutation requirements.
Extend the owning models, not only example tests:

| Models | Obligation and new mutation needle |
|---|---|
| `Breadth.tla`, `BreadthSchedule.tla`, `BreadthConformance.tla` | Loader draining remains at the frontier; a cache/projection cannot call a field early. Mutate a hit to publish before its wave and a projection to split loader identity. |
| `BreadthDefault.tla` | Speculative/prepared default work cannot bypass loadable adaptation or publish ahead of invalidation. Mutate admission to treat a loadable key as a complete object. |
| `cancel.ts` / `Cancel.tla` | A deduplicated key fans out only to live positions; shared signal ends after all consumers die. Mutate cancellation of one duplicate to cancel all, and mutate a late cache settlement to write a dead position. |
| `Incremental.tla`, `IncrementalSchedule.tla`, `IncrementalDefer.tla`, `IncrementalStream.tla` | Fresh delivery epochs cannot reuse another Engine's memo. Mutate a staged cache into request-global storage. |
| `subscription-overlap.ts` / `SubscriptionOverlap.tla` | Events remain ordered with independent state and no context-keyed cached data. Mutate equal-context events to share memo entries. |
| `delivery-deadline.ts` / `DeliveryDeadline.tla` | Deadline closes unfinished work and prevents late cache delivery; a timeout is not cached. Mutate a hit to bypass expiry. |

Add a bounded loader-scope state model and register it in `verification/specs.mjs`
with its own mutation driver: identity/canonical keys, pending and settled slots,
fan-out positions, batch failures and serial-root epochs. Invariants are one batch
slot per canonical miss, complete result ordering, no dead writes, no failure
caching, projection isolation, and no reads from a previous root/event/delivery.
Needles independently remove dedupe, mismatch result indexes, cache a field failure,
reset too late and share epochs. Require every intended mutant to fail its named
invariant and keep existing needle suites green. Model successful sync completion
without inventing an asynchronous transition. Core coercion remains under existing
values/conformance obligations; add scalar-hook-through-cache regressions.

## Implementation sequence

Round 2 establishes core typed resolver/loader declarations, deduplicated wave
loading and private Engine scopes, with model extensions, tests and hot-path
measurements. Update LLPs 0009/0010/0012 and the runtime passthrough contract in
the same change. Introduce the object completion adapter with its opt-in fast-path
exclusions before loadable builder sugar depends on it. Stop acceptance on a
no-loader regression; do not trade it away for loader wins.

Round 3 adds builder refs, definitions, field inference, completeness, policy
metadata and native assembly, then inputs/scalars/abstracts/subscriptions/loadables.
Update LLP 0003 and package/build/graph contracts together; keep the package at
0.0.0. Establish test-d and SDL twins before polishing shorthand examples.

Round 3 also implements dev SDL saving, built-consumer and pack audits,
wave-loader comparisons and full milestone verification. Round 4 owns final
cleanup and any further ergonomic examples.
Obtain the independent cross-model implementation review after measurements.
There is no push, publication, PR, tag or upstream action authorized by this LLP.
