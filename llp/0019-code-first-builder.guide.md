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

This active LLP governs the design and subsequent implementation, not a claim of
implemented features. This document adds no package or production
code. Preserve the twelve existing packages at version 0.0.0. The new package
also starts at 0.0.0. Update the active owning LLPs alongside implementation,
not in this design-only change. Public names introduced here are proposed API
names for maintainer review; existing names and guarantees remain intact.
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
arbitrary key/model overlap. Require an explicit classifier instead.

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
  readonly loader: Loader<K, C, unknown>;
  readonly key: K;
}
export function lazy<K, C, V>(
  loader: Loader<K, C, V>, key: K,
): LazyValue<K, C, Awaited<V>>;
export function lazy<K, C, V, S>(
  loader: Loader<K, C, V>, key: K, select: (value: Awaited<V>) => S,
): LazyValue<K, C, S>;

export interface LoaderOptions<K, C, V, Q = K> {
  readonly batch: Loader<K, C, V>;
  readonly cacheKey?: (key: K) => Q;
  readonly cache?: boolean; // default true
}
export function createLoader<K, C, V, Q = K>(
  options: LoaderOptions<K, C, V, Q>,
): Loader<K, C, V>;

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
symbols. A projection must not change the loader function identity. Attach
immutable configuration privately to the callable returned by `createLoader`;
never attach it to a host callback. Legacy bare loaders continue to batch as
before and do not opt into persistent caching. All loaders deduplicate within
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
can use `lazy(users, id, user => user.name)` and
`lazy(users, id, user => user.email)` without creating another loader identity or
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
the scope immediately before each next root field dispatch, after the prior root
and its descendant work settle. No outstanding destination from an old root may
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
| Sync cache hit | Not available | Complete inline at its dispatch boundary; zero promise or mandatory microtask |
| Serial mutation transition | Advance existing root cursor | One optional scope reset per root boundary, no field-loop checks |
| Prepared execution | Existing lazy bailout to ordinary queues | Same bailout and shared completion; retain no loader state in recipes |
| Loadable object completion | Ordinary object completion | Opt-in named completion adapter only for declared loadable targets; see below |

These are operation counts, not measured speed claims. The later implementation
must measure allocations and throughput and reject a regression under LLP 0005.
Do not add a timer, idle callback, microtask scheduler or general hook orchestration.
Promise-form `load()` is deferred: awaiting it before returning a resolver value
can block the wave that must flush it. Microtask-flushing it would forfeit wave
alignment. Plain lazy plus loadable objects solves the intended data path.
Per-field batch remains supported for work naturally grouped by parent; it is not
a replacement for shared keyed loading. Reject context caches and per-projection
loader functions because their lifetime and batching identity are wrong.

## Builder declaration model

The declaration vocabulary below fixes generic roles and inference boundaries.
Helper names describe exported types where used by consumers; implementation-only
conditional types stay private. All builders are ordinary factory functions;
there is no declaration merging, `wrapResolve`, plugin registration or mutable
ambient type registry.

```ts
type FeatureProfile = { readonly incrementalDelivery: boolean };
type RefKind = 'object' | 'interface' | 'union' | 'enum' | 'input' | 'scalar';
interface NamedRef<K extends RefKind, N extends string, O, I = never> {
  readonly kind: K;
  readonly name: N;
  // Private invariant witnesses for domain/ref identity, never fields.
  nonNull(): NonNullRef<this>;
  list(): ListRef<this>;
}
interface ListRef<R> {
  readonly type: R;
  nonNull(): NonNullRef<this>;
  list(): ListRef<this>;
}
interface NonNullRef<R> {
  readonly type: R;
  list(): ListRef<this>;
}
// NonNullRef deliberately has no nonNull(); reject NonNullRef<NonNullRef<...>>.
interface Definition<R, Dependencies extends string, Signatures, Metadata = {}> {
  readonly ref: R;
  // Private derived witnesses only, not the entire inferred config/callbacks.
}
```

Named refs carry a name and backing domains, never fields. Ref wrappers remain
plain objects with shared chain methods, not schema classes. Literal names use
`const` type parameters. Reject widened `string` names at definition boundaries.
Use the same wrappers for fields, args, list items and inputs. Built-ins are
`t.string`, `t.id`, `t.int`, `t.float`, `t.boolean`; IDs are coerced strings in
arguments. Accept canonical string IDs in typed resolver outputs; broader native
ID coercion remains available through low-level execution.

`Output<R,P>` is nullable (`null | undefined`) unless wrapped in NonNullRef.
Lists accept non-string `Iterable<PromiseOrValue<Output<Item,P>>>`; incremental
profiles additionally accept `AsyncIterable<PromiseOrValue<Output<Item,P>>>`.
Elements can also be typed lazy values of the corresponding output. Remove only
the outer null/undefined for NonNullRef; retain item nullability. Input lists are
readonly arrays of their input domains. Resolver returns add PromiseOrValue and
LazyValue around the full output recursively without admitting strings as lists.
An ordinary string-valued scalar is still legal.

```ts
function createBuilder<C>(): {
  (): Builder<C, { readonly incrementalDelivery: false }>;
  <const P extends FeatureSettings>(options: { readonly features: P }): Builder<C, Effective<P>>;
};
// Effective<P> retains literal true only when P.incrementalDelivery is true,
// otherwise exposes false for async-list acceptance; normalize other defaults too.

interface Builder<C, P extends FeatureProfile> {
  objectRef<M>(): <const N extends string>(name: N) => ObjectRef<N, M>;
  interfaceRef<M>(): <const N extends string>(name: N) => InterfaceRef<N, M>;
  unionRef<M>(): <const N extends string>(name: N) => UnionRef<N, M>;
  inputRef<I>(): <const N extends string>(name: N) => InputRef<N, I>;
  enumRef<V extends string>(): <const N extends string>(name: N) => EnumRef<N, V>;
  scalarRef<I, R = I, O = R>():
    <const N extends string>(name: N) => ScalarRef<N, I, R, O>;
}
```

Here ObjectRef/InterfaceRef/UnionRef are the corresponding NamedRef specializations;
EnumRef has the same V for input/output, InputRef has I only as input, ScalarRef
carries separate I/R/O witnesses. Feature selection enables type-level async-list
acceptance, not transport opt-in. Construct with the runtime's effective feature
settings and retain existing runtime profile validation. Resolve settings through
ast.resolveFeatures and assemble through schema/internal.profileSchemaFromConfig
with that profile, rather than leaving an incremental bundle unbound. A widened boolean enables
async-list typing only after narrowing to literal true; mismatched profiles fail
at runtime. Do not import runtime into builder to obtain settings.

### Definitions, recall and completeness

The following signatures use `RefOf<D>` to unwrap a definition and `Deps<D>` and
`Signatures<D>` to read its derived witnesses; refs yield empty witnesses.
`Model<R>` reads an object/interface backing model. `Fields<M,C,P>` is a map of
field definitions, with key-specific default checks applied after inference.

```ts
object<const R extends ObjectRefLike, const F extends Fields<Model<RefOf<R>>, C, P>,
  const I extends readonly InterfaceRefLike[] = readonly []>(
  ref: R, config: {
    readonly fields: (f: FieldBuilder<Model<RefOf<R>>, C, P>) => F;
    readonly interfaces?: I;
    readonly description?: string;
  } & CheckDefaultFields<Model<RefOf<R>>, F>,
): Definition<RefOf<R>, Deps<R> | FieldRefs<F> | Names<I>, Merge<Signatures<R>, F>>;

interface<const R extends InterfaceRefLike, const F extends InterfaceFields<Model<RefOf<R>>, P>,
  const I extends readonly InterfaceRefLike[] = readonly [],
  const RT extends AbstractTypeResolver<Model<RefOf<R>>, C> | undefined = undefined>(
  ref: R, config: {
    readonly fields: (f: InterfaceFieldBuilder<Model<RefOf<R>>, P>) => F;
    readonly interfaces?: I;
    readonly resolveType?: RT;
    readonly description?: string;
  } & CheckDefaultFields<Model<RefOf<R>>, F>,
): Definition<RefOf<R>, Deps<R> | FieldRefs<F> | Names<I>, Merge<Signatures<R>, F>,
  { readonly interfaces: I; readonly resolveNames: ResolvedNames<RT> }>;

union<const R extends UnionRefLike, const M extends readonly ObjectRefLike[]>(
  ref: R, config: {
    readonly types: M;
    readonly resolveType: (value: Model<RefOf<R>>, context: C, field: ResolverField) =>
      PromiseOrValue<Names<M> | null | undefined>;
    readonly description?: string;
  },
): Definition<RefOf<R>, Names<M>, M>;

enum<const R extends EnumRefLike, const V extends readonly EnumNames<R>[]>(ref: R, config: {
  readonly values: V; readonly description?: string;
} & CheckExactEnumNames<R, V>): Definition<RefOf<R>, never, EnumNames<R>>;

input<const R extends InputRefLike, const F extends InputFields>(ref: R, config: {
  readonly fields: (a: InputBuilder) => F;
  readonly oneOf?: false; readonly description?: string;
} & CheckInputShape<R, F>): Definition<RefOf<R>, InputRefs<F>, F>;
input<const R extends InputRefLike, const F extends InputFields>(ref: R, config: {
  readonly fields: (a: InputBuilder) => F;
  readonly oneOf: true; readonly description?: string;
} & CheckOneOf<R, F>): Definition<RefOf<R>, InputRefs<F>, F>;

scalar<const R extends ScalarRefLike>(ref: R, config: {
  readonly coerceInput: (raw: unknown) => ScalarInput<R>;
  readonly coerceLiteral: (literal: Value, variables: ValueMap) => ScalarInput<R>;
  readonly coerceResult: (value: ScalarResult<R>) => ScalarOutput<R>;
  readonly description?: string;
}): Definition<RefOf<R>, never, never>;
```

InterfaceFieldBuilder has only declaration/scalar helpers, args, policies and
metadata; reject field resolve/batch/subscribe callbacks on interfaces. Native
execution dispatches concrete coordinates and does not inherit interface
callbacks. Concrete implementing objects own their implementations. Capture the
inferred resolveType function's literal return-name union in an additional derived
definition witness, alongside interface membership edges; require literal results
rather than widened string. Apply the same witness check to union resolvers.

AbstractTypeResolver returns only the schema's possible object names; defer its
name check until `schema` when interface implementations are known. If no custom
interface resolver is supplied, require a structurally valid literal `__typename`
discriminant for its concrete model union and retain native abstract resolution.
Enforce union model/member compatibility. Enum values must cover exactly the
ref's name union without duplicates; no runtime-value mapping.

Recall `t.object(User, ...)` to produce another extension fragment or recall a
previous definition to return an accumulated definition. No field lives in User's
ref type. Merge distinct fields; reject duplicate/conflicting definitions rather
than silently overwriting. All independent fragments must appear in `types`;
an accumulated definition includes its predecessors. Omitting an independent
fragment deliberately omits its fields; completeness cannot prove intent to
include that fragment. Runtime construction uses
only supplied definitions, never an invisible builder-wide mutation registry.
This is essential: TypeScript cannot prove dependencies added by unseen mutable
calls. Definition objects retain derived field signatures, reference-domain witnesses
and dependency names for completeness, not a recursively inferred callback/config type.

```ts
schema<const Q extends ObjectDefinition, const T extends readonly AnyDefinition[],
  const M extends ObjectDefinition | undefined = undefined,
  const S extends SubscriptionDefinition | undefined = undefined>(
  options: {
    readonly query: Q;
    readonly mutation?: M;
    readonly subscription?: S;
    readonly types: T;
    readonly description?: string;
  } & RootOption<RootModels<Q, M, S>> & CompleteSchema<Q | M | S | T[number]>,
): BuilderBundle<C>;
```

RootOption<M> requires `{root:M}` unless an empty object is assignable to every
root model. In that empty-root case permit omission and emit a fresh empty root
object once at assembly. RootModels intersects query, mutation and subscription
source-parent models. Include the validated root in BuilderBundle<C> so spreading
it supplies a safe value; explicit native callers overriding root accept the
low-level unknown boundary. Do not claim the native API checks arbitrary overrides.

`CompleteSchema<D>` is `{}` if
`Exclude<DependencyNames<D>, DefinedNames<D> | BuiltinScalarNames>` is never;
otherwise intersect `{ readonly '~error':
`Types referenced but missing from schema({ types }): ${Missing}` }`.
DependencyNames is only the diagnostic projection. Dependency witnesses must
also retain each expected ref's kind, backing/input/scalar domains and loadable
key capability. Match every supplied definition to all uses, not just its name:
a User<A> reference cannot be satisfied by a sole User<B> definition, nor may a
loadable reference be satisfied by an ordinary object definition. Check domains
bidirectionally and distinguish loadable capability; validate actual ref identity
at runtime to catch casts and structurally indistinguishable unrelated instances.
Reuse the same original ref for extensions; a same-name factory call does not
register an alias. Capture interface membership and resolveType result witnesses
before erasure for schema-level possible-name checks.

Include output/input wrappers, arg refs, interfaces, union members and loader
model references in dependency extraction. Roots themselves are implicitly
included definitions. Require literal `types: []` even if empty to make membership
explicit. Reject duplicate same-name incompatible refs/kinds, roots of the wrong
kind, and widened definition arrays that would erase completeness. JavaScript,
casts and arbitrary runtime arrays still require runtime schema validation.

### Field, argument and policy contracts

```ts
type Resolve<M, A extends object, C, R> = (
  parent: M, args: Arguments<A>, ctx: C, field: ResolverField<A>,
) => R;
type FieldPolicy<A> = {
  readonly pagination?: {
    readonly sizeArgument: IntArgNames<A>;
    readonly defaultSize?: number; readonly maxSize?: number;
  };
  readonly bulkIds?: { readonly argument: IDListArgNames<A>; readonly maxIds?: number };
  readonly costWeight?: number;
};
type BaseFieldOptions<R, A> = {
  readonly type: R; readonly args?: A; readonly fieldPolicies?: FieldPolicy<A>;
  readonly description?: string; readonly deprecationReason?: string;
};
// A here is the declaration map, not its coerced TS value shape.
interface FieldBuilder<M, C, P> {
  field<const R extends OutputRef, const A extends ArgMap = {}>(options:
    BaseFieldOptions<R, A> & { readonly resolve?: never; readonly plainResolver?: never }
  ): FieldDefinition<R, A, 'default'>;
  field<const R extends OutputRef, const A extends ArgMap = {}>(options:
    BaseFieldOptions<R, A> & {
      readonly resolve: (parent: M, args: Arguments<Args<A>>, ctx: C) => ResolveOutput<R, P>;
      readonly plainResolver: true;
    }
  ): FieldDefinition<R, A, 'resolve'>;
  field<const R extends OutputRef, const A extends ArgMap = {}>(options:
    BaseFieldOptions<R, A> & {
      readonly resolve: Resolve<M, Args<A>, C, ResolveOutput<R, P>>;
      readonly plainResolver?: false;
    }
  ): FieldDefinition<R, A, 'resolve'>;
  batch<const R extends OutputRef, const A extends ArgMap = {}>(options: {
    readonly type: R; readonly args?: A;
    readonly resolve: (field: ResolverField<Args<A>>, parents: readonly M[], ctx: C) =>
      PromiseOrValue<readonly (ResolveOutput<R, P> | FieldFailure)[]>;
    readonly fieldPolicies?: FieldPolicy<A>;
    readonly description?: string;
  }): FieldDefinition<R, A, 'batch'>;
  // f.string / f.id / f.int / f.float / f.boolean have the same options
  // with type omitted; each selects exactly the corresponding scalar ref.
}
interface InputBuilder {
  field<const R extends InputRefType>(options: {
    readonly type: R; readonly description?: string;
  }): InputDefinition<R, false>;
  field<const R extends InputRefType>(options: {
    readonly type: R; readonly default: ExternalConstant<R>; readonly defaultLiteral?: never;
    readonly description?: string;
  }): InputDefinition<R, true>;
  field<const R extends InputRefType>(options: {
    readonly type: R; readonly defaultLiteral: ConstValue; readonly default?: never;
    readonly description?: string;
  }): InputDefinition<R, true>;
  // Scalar shorthands are the same substitution as on FieldBuilder.
}
```

Expose `t.arg` with the same overloads as InputBuilder.field so field args need no
nested callback. Store default presence separately from its value. `ExternalConstant<R>` is the
GraphQL external constant shape for built-in scalars/enums and their lists,
not a custom scalar's coerced domain. For custom scalars and named input objects,
including recursive inputs containing custom scalars, require defaultLiteral:
field-free refs cannot recover their external shape. ConstValue is the native AST
constant-value type; runtime rejects variable nodes from untyped callers. Convert defaults
to native constant AST nodes without parsing text. A custom-scalar default uses
an explicit native constant `defaultLiteral: Value` alternative to `default`, since
coerced domain values need not have a reversible serialization. Reject variables
in constants. Apply the scalar input hook at native coercion time, not during every
schema construction. Keep numeric policy validation in schema as well as typed
argument-name filtering. IntArgNames strips only outer NonNull and accepts Int,
not Float; IDListArgNames accepts exactly one list layer with ID items, stripping
outer/item NonNull. Do not infer these sets from TS number/string types.

`Args<A>` makes nullable/defaultless args optional; non-null/defaultless args
required; defaulted args present in resolver args even though optional to clients.
An explicit nullable default can still yield null: present does not mean non-null.
Deep readonly is supplied by Arguments. Defaults do not widen literal refs.
OneOf has exactly one required non-null supplied member and all other keys optional
never; all schema fields must be nullable and defaultless. Verify inputRef<I>'s
shape against this exclusive union. Normal input refs support recursion through
the named ref without recursively embedding field definitions.

FieldDefinition also carries a private resolution-mode witness (`default`,
`resolve`, `batch` or `subscription`) and argument/default metadata. Preserve it
through inference so CheckDefaultFields tests only omitted-resolver definitions;
it cannot infer resolver presence from a runtime optional property after erasure.
Use overloads for field options with resolve absent versus required, retaining
the same public options and contextual callback types. Scalar shorthands preserve
these overloads and witnesses; their type is the corresponding `field` overload
with the `type` property removed, with an optional empty options object.

A resolverless field must be structurally readable from its backing model at that
exact key with assignable result shape. Missing keys, nullable-to-non-null mismatches
and incompatible callable defaults produce a branded diagnostic naming the field.
Validate native callable properties against `(args,ctx,field)` with `this` bound to
the backing model; do not invoke them at construction. Generate no resolver for
these fields. For explicit callbacks route `fn.length < 4` to plainResolvers and
`fn.length >= 4` to resolvers once at construction, unless `plainResolver` overrides.
Thus zero-arity/rest callbacks are plain by default; default parameters can also
lower `.length`. Set `plainResolver:false` if such a function needs field metadata.
`plainResolver:true` deliberately supplies only three arguments even if four were
declared; reject a statically required fourth parameter for this explicit option.
Use overloads with a three-argument callback for true and four-argument contextual
signature for false/omitted. Store original callback identity, never a forwarding
closure. `batch` is mutually exclusive with `resolve`/`plainResolver` options.

### Subscriptions

Add `t.subscription(ref, {fields,...})`, using the ordinary object definition
contract but a SubscriptionFieldBuilder and a derived subscription-root role.
Expose `f.subscription` only in that builder; ordinary t.object fields cannot
contain it. Require schema.subscription to be a definition with that role, and
reject that role at query/mutation roots. SubscriptionFieldBuilder requires each
root field to use f.subscription; reusable ordinary objects remain ordinary.
The method declaration is:

```ts
subscription<const R extends OutputRef, const A extends ArgMap, E>(options: {
  readonly type: R; readonly args?: A;
  readonly subscribe: Resolve<Root, Args<A>, C, PromiseOrValue<AsyncIterable<E>>>;
  readonly fieldPolicies?: FieldPolicy<A>;
}): SubscriptionStart<R, A, E, C, P>;
```

SubscriptionStart.resolve has the plain-true and rich/automatic overloads of
FieldBuilder.field, replacing parent M with E and returning
FieldDefinition<R,A,'subscription'>. Do not permit unfinished SubscriptionStart
values in a definition map.

Expose `f.subscription` only in subscription root definitions. Infer payload E
from `subscribe` before contextually typing resolve; do not default its parent to
the subscription root model. The following two-stage helper guarantees that inference:

```ts
f.subscription({
  type: User,
  args: { id: t.arg({ type: t.id.nonNull() }) },
  subscribe: (_root, { id }, ctx) => ctx.userEvents(id), // AsyncIterable<UserEvent>
}).resolve((event, args, ctx, field) => event.user);
```

Its first call has generics `<R,A,E>` and subscribe type
`Resolve<Root,Args<A>,C,PromiseOrValue<AsyncIterable<E>>>`; `.resolve` takes
`Resolve<E,Args<A>,C,ResolveOutput<R,P>>` plus optional `{plainResolver?: boolean}`.
Require `.resolve` to finish the field, including identity event projections.
Store subscribe in subscribeResolvers, event resolve in the normal arity-selected
registry. A source is AsyncIterable of event payloads; this is distinct from an
AsyncIterable GraphQL list field. Core maintains event ordering, independent
Engine scopes and source cleanup. Include source-open, pull and cleanup failures
in SDL-twin tests; preserve request-error versus event-field-error boundaries.

### Typed loaders and loadable objects

Use `createLoader` and typed `lazy` directly inside builder callbacks. `f.batch`
checks parent, args and output types while mapping to native batchResolvers with
no wrapper. `orderResults` is optional for backends returning unordered rows.

```ts
const users = createLoader<string, Context, UserModel>({
  batch: (ids, ctx, signal) => ctx.usersById(ids, signal),
});
const User = t.objectRef<UserModel>()('User');
const UserType = t.loadableObject(User, {
  loader: users,
  isKey: (value): value is string => typeof value === 'string',
  fields: f => ({ id: f.id(), name: f.string() }),
});
// Fields typed UserType.ref accept objects or string keys; bare User stays object-only.
```

The corresponding exact specialization is:

```ts
loadableRef<M, K>(): <const N extends string>(name: N) => LoadableObjectRef<N, M, K>;
loadableObject<const R extends ObjectRefLike, K,
  const F extends Fields<Model<RefOf<R>>, C, P>>(
  ref: R, config: {
    readonly loader: Loader<K, C, Model<RefOf<R>>>;
    readonly isKey: (value: K | Model<RefOf<R>>) => value is K;
    readonly fields: (f: FieldBuilder<Model<RefOf<R>>, C, P>) => F;
    readonly description?: string;
  } & CheckDefaultFields<Model<RefOf<R>>, F> & CheckDisjointKey<R, K>,
): Definition<LoadableObjectRef<Name<R>, Model<RefOf<R>>, K>, FieldRefs<F>, F>;
```

Include the ordinary object's optional interfaces and their dependency names in
this overload as well. For an already loadable ref, require K to equal its key
witness; no later call can replace its model/key domains. A loadable definition's
fields always receive the loaded M, even though callers may return M or K.

`loadableObject` has the object definition signature plus
`loader: Loader<K,C,Model<R>>` and required
`isKey: (value: K | Model<R>) => value is K`; its returned definition carries K.
Require the classifier even for primitive keys for one predictable API. Classify
null/undefined and native failure/promise/lazy values before key detection. For
object-shaped keys that overlap the backing model, require a genuine disjoint
brand/discriminant in K; reject structurally assignable K/Model pairs and show an
error recommending branded keys or explicit `lazy(loader,key)`. Assignability checks alone cannot prove disjointness: {id:string} and
{name:string} can overlap even though neither extends the other. CheckDisjointKey
only diagnoses obvious overlap; arbitrary object keys require distinct literal
brand/discriminant properties and a trusted classifier that never classifies a
model as a key. A predicate is a host promise, not proof that arbitrary untyped
data is safe. Crucially, a value produced by this object loader carries a private
completion continuation marking it already loaded for this named target; bypass
isKey once when resuming object expansion. Never reclassify a fetched model or a
raw cache hit from its loader as a key, preventing infinite reload on overlap.
Do not put this marker on application objects. Return full objects
without loading them. Do not prime the cache from returned objects implicitly:
there is no guaranteed inverse key or equivalence with fetched rows.

Attach the loadable key witness to the ref returned by the definition (`UserType.ref`)
when a resolver must accept keys. A bare User ref remains object-only for checking
until enriched; for recursive loadables declare the original ref using
`t.loadableRef<UserModel, string>()('User')`, with the same name/model identity,
so key acceptance does not depend on later mutation of ref types. `loadableRef`
is the objectRef factory with one additional key witness; only loadableObject
can define it. Completeness still requires its definition in `types`.

Emit an opt-in `objectLoaders` registry keyed by object type name, containing the
stable loader and classifier. Add this option to execution and runner passthrough.
At concrete object completion, classify and turn a key into typed lazy completion
before ordinary object expansion. This covers resolverless object properties,
batch results and list items without synthesizing field resolver wrappers. Resolve
abstract types using full objects; v1 does not infer an abstract member from a bare
key. Require lazy loading before returning an abstract value. Guard the adapter
lookup outside ordinary default-property/plain loops, and exclude loadable targets
from projected subtree shortcuts unless they invoke equivalent completion. Disable
prepared direct object completion for such targets. The no-loadable path must pass
the same zero-or-better performance gate; do not accept a silent wrapper fallback.

This completion registry is an additive core API proposal requiring maintainer
name approval. Reject implicit field wrappers: they lose the property fast path
and duplicate list/abstract completion rules. Reject primitive-only loadables as
the universal solution: branded composite keys remain useful. Explicit lazy is
the escape hatch when key/model distinction is inherently ambiguous.

## Native output and development SDL

```ts
type BuilderBundle<C> = Readonly<{
  schema: Schema;
  root: unknown; // validated against root models at assembly
  plainResolvers?: NonNullable<ResolverOptions<C>['plainResolvers']>;
  resolvers?: NonNullable<ResolverOptions<C>['resolvers']>;
  batchResolvers?: NonNullable<ResolverOptions<C>['batchResolvers']>;
  abstractResolvers?: NonNullable<ResolverOptions<C>['abstractResolvers']>;
  subscribeResolvers?: NonNullable<ExecutionRequest<C>['subscribeResolvers']>;
  scalars?: ReadonlyMap<string, ScalarHooks>;
  objectLoaders?: Readonly<Record<string, ObjectLoader<C>>>;
}>;
```

The erased core completion type is:

```ts
export interface ObjectLoader<C = unknown> {
  readonly loader: Loader<unknown, C, unknown>;
  readonly isKey: (value: unknown) => boolean;
}
// Add objectLoaders?: Readonly<Record<string, ObjectLoader<C>>> to ResolverOptions<C>.
```

Keys/results are unknown only at this registry boundary. Keep one checked erasure site
inside builder assembly, never application casts. Context, request
documents, transports and security settings remain host inputs. Omit empty registries and the empty scalar map from the bundle; truthy empty
registries can disable native fast-path admissions even without wrappers. Do not
substitute frozen empty objects for absent options. Freeze generated nonempty
registry records, use own coordinate keys and diagnose duplicates at construction.
Place policies on schema metadata rather than adding a second policy registry.
Construct NamedType/ListType/NonNullType nodes with numeric Kind, their native
`name`/`type` properties and complete native definition arrays. Pass schema config
to `profileSchemaFromConfig` through schema/internal with the resolved profile. Never import the public schema
barrel or either parser. Build custom scalar hooks once, retaining callback identity
where the hook signature agrees. Type erasure does not require runtime wrapping.

For an incremental profile, extend core ordinary execute to use inline
incremental completion even for documents without defer/stream directives, and
make the bound runtime facade select that path too. The runner already selects
inline incremental execution from its bound schema profile. Subscription events
need a private inline delivery adapter around their fresh Engine so async lists
work without staged subscription payloads; retain subscription directive
restrictions and ordered ExecutionResult events. This is an authorized core
change, not behavior present at the snapshot. Test async-only list values through
low-level execute, executeIncrementally, bound facade execute, runner inline and
subscription events. Retain the current ordinary fast path unchanged for default
profiles; no per-element feature branch belongs there.

Use `createRunner({ ...bundle, context, validateSchema: true })` or
`execute({ ...bundle, document, context })`. The builder does not claim to prove
interface covariance, all names, directive legality, cycles, policy ranges or
all GraphQL schema rules statically. Runtime schema validation remains authoritative.

Export the development writer from `@gqqql/builder/dev` only:

```ts
export function saveSDL(
  bundle: Pick<BuilderBundle<unknown>, 'schema'>,
  options: {
    readonly path: string;
    readonly write: (path: string, sdl: string) => void | PromiseLike<void>;
  },
): void | PromiseLike<void>;
// Application development script supplies its own fs writer:
await saveSDL(bundle, { path: 'schema.graphql', write: writeFile });
```

Use native schema printing with the printer, and produce only SDL. The host owns
filesystem access; no Node builtin enters the package, no watcher or production
side effect runs, and the root entry does not import dev. This preserves the
existing build's Node-only adapter boundary without adding an exception.

## Ergonomic evidence to implement

The current handwritten form duplicates schema names and unchecked registries:

```ts
const schema = schemaFromSDL(parseSchema(`
  type Query { user(id: ID!): User }
  type User { id: ID!, name: String, friends: [User!]! }
`));
const plainResolvers = {
  'Query.user': (_parent, args, ctx) => ctx.user(args.id),
  'User.friends': (parent, _args, ctx) => ctx.friends(parent.id),
}; // Native arguments/parents are unknown; a coordinate typo is not checked.
```

The typed equivalent keeps source model, field and argument agreement together:

```ts
const t = createBuilder<Context>()();
const User = t.objectRef<UserModel>()('User');
const Query = t.objectRef<{}>()('Query');
const UserType = t.object(User, { fields: f => ({
  id: f.field({ type: t.id.nonNull() }),
  name: f.string(),
  friends: f.field({
    type: User.nonNull().list().nonNull(),
    resolve: (user, _args, ctx) => ctx.friends(user.id),
  }),
}) });
const QueryType = t.object(Query, { fields: f => ({
  user: f.field({
    type: User,
    args: { id: t.arg({ type: t.id.nonNull() }) },
    resolve: (_parent, { id }, ctx) => ctx.user(id),
  }),
}) });
const bundle = t.schema({ query: QueryType, types: [UserType] });
```

Keep scalar shorthands thin: `f.id({ /* same field options except type */ })`.
For key-backed relationships the loadable definition removes the entire friends
resolver when `UserModel.friends` contains keys rather than objects: the property
is checked against the loadable output shape and native completion batches it.
For database-derived graphs this beats SDL plus separate model/resolver interfaces:
renaming a model field or argument produces a local diagnostic, defaults make
resolver arguments present automatically, and IDs travel directly to a shared
breadth loader without context boilerplate or one loader per field.

For example, after declaring refs, an object whose backing model already has
`id: string`, `name: string | null` and `friends: readonly string[]` needs no
relationship callback or separate context-loader wiring:

```ts
const User = t.loadableRef<UserModel, string>()('User');
const UserType = t.loadableObject(User, {
  loader: users, isKey: (v): v is string => typeof v === 'string',
  fields: f => ({ id: f.id(), name: f.string(),
    friends: f.field({ type: User.nonNull().list().nonNull() }) }),
});
```

The SDL version still needs a separate `User.friends` resolver to interpret
string IDs as User objects, plus its loader/cache wiring and typed model bridge.
Use this complete key-backed relationship in the ergonomic acceptance comparison,
not just isolated scalar declarations.

SDL still wins at dense visual presentation of pure schema contracts, especially
large nested wrappers. Chain sugar expresses `[User!]!` as
`User.nonNull().list().nonNull()` but remains longer. Use scalar shorthands,
resolverless fields, named wrapper constants and dev SDL output to reduce noise;
do not claim fewer characters for every schema. Later ergonomics acceptance
requires complete examples, including recursive interfaces and paginated inputs,
without application casts, coordinate strings or duplicated resolver interfaces.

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
on the stable callable under that private shared key, not in a format-local
WeakMap. Preserve nominal declaration identity through export forwarding. Test
CJS-created configured loaders/projected lazy values in ESM execution and the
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

Round 4 adds dev SDL saving, built-consumer and pack audits, representative
ergonomic examples, wave-loader comparisons and full milestone verification.
Obtain the independent cross-model implementation review after measurements.
There is no push, publication, PR, tag or upstream action authorized by this LLP.

## Maintainer API review points

Before production implementation, agree the new names rather than treating design
notation as a published rename. The recommendation is `createBuilder<C>()(options)`
for profile inference, `loadableRef` plus `loadableObject` for explicit key capability,
`objectLoaders` for native completion, `t.subscription` for root-role typing, and
`saveSDL` on builder/dev with a host writer. These additions preserve the locked
refs-first t.object/schema API. The extra zero-argument call on the default builder
is the cost of independent context selection and sound literal profile inference.

Confirm the proposed interface declaration-only field policy: concrete object
callbacks own resolution, while interfaces retain resolveType, field signatures
and field policies. Copying interface callbacks onto concrete coordinates would
need override/conflict semantics and is not part of this recommendation. Confirm
constant-AST defaults for named inputs/custom scalars; this keeps native coercion
authoritative without claiming scalar serialization is invertible.
