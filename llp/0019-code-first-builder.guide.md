# LLP 0019: Code-first schemas and breadth-aligned loading

**Type:** Guide\
**Status:** Active\
**Systems:** Builder, Execution, Values, Runtime, Packaging\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0007, LLP 0009, LLP 0010, LLP 0012, LLP 0013, LLP 0016, LLP 0017, LLP 0018

## Boundary and outcome

Maintain `@gqqql/builder` as a refs-first, nullable-by-default schema builder.
Return native gqqql schema/resolver options directly usable by execution and the
runner. Support queries, mutations, subscriptions, objects, interfaces, unions,
name-only enums, inputs, OneOf, custom scalars and profile-gated async lists.
Keep custom schema directives, mapped enum values, plugins and gql.tada type
emission outside this API. Save SDL only through the explicit development entry.
All thirteen packages remain at 0.0.0.

[Public declarations](../packages/builder/src/types.ts) and
[factory overloads](../packages/builder/src/runtime.ts) define the shipped signatures.
Keep their derived witnesses private; do not introduce declaration-merged options,
resolver middleware or hidden mutable definition registries. This guide owns
builder behavior; [LLP 0009](0009-execution.guide.md) owns the loader/executor
contract and [LLP 0007](0007-schema.guide.md) owns native schema construction.

## Factory and feature profile

```ts
createBuilder<Context>()
createBuilder<Context>({ features: { incrementalDelivery: true } })
```

Use a single call. Overloads retain literal true after explicit Context selection;
omitted/false yields `Builder<C,false>`, literal true yields `Builder<C,true>`, and
widened settings yield `Builder<C,boolean>`. Reject unknown feature names. Resolve
settings through ast.resolveFeatures and bind the resulting native schema profile.
Only literal true admits AsyncIterable list results. Other feature flags still
control runtime behavior, including OneOf and fragment arguments.

Reuse an immutable API object per normalized profile. This bounded factory reuse
holds no schema, definitions, host context or loader state. Every ordinary ref call
creates a fresh identity; builder API identity is not an execution scope.

## Ref domains, wrappers and output shapes

Use explicit-domain factories with currying only where TypeScript requires partial
inference of a literal name after explicit model arguments:

```ts
const User = t.objectRef<UserModel>()('User');
const Node = t.interfaceRef<NodeModel>()('Node');
const Result = t.unionRef<ResultModel>()('Result');
const Filter = t.inputRef<FilterInput>()('Filter');
const Color = t.enumRef<'RED' | 'BLUE'>()('Color');
const DateTime = t.scalarRef<Date, Date, string>()('DateTime');
```

Refs carry name/domain witnesses, never fields. Declare them before recursive
field callbacks; self-referencing initializers cause circular inference. Reject
widened names. Reuse exact ref objects when recalling definitions.

Use `[Type]` for lists and `t.nonNull(Type)` for non-null wrappers:

```ts
t.nonNull([t.nonNull(User)])
f.id({ nonNull: true })
t.arg({ type: t.id, nonNull: true })
```

Reject empty/multiple-element tuples, widened arrays, duplicate outer non-null
wrappers and widened nonNull booleans. Add no fluent ref methods or duplicate
list helper. Scalar refs are `t.string`, `t.id`, `t.int`, `t.float`, `t.boolean`;
matching field/input shorthands bind their type into the same constructors.
Do not insert a JavaScript forwarding adapter or temporary options object.

Compile immutable native TypeRef expressions on refs and wrappers. Cached named
nodes contain only their name; keep builder tags and terminal-ref witnesses off
native AST records. Preserve the exact terminal ref for completeness and check
input/output kind at each use. Share no schema, coercion or scalar-hook state.
Reuse non-null expressions through a module-local weak cache keyed only by exact
validated immutable type uses. Keep ordinary named ref calls fresh. Store no
schema, context, loader scope or coercion facts in that cache. Raw caller tuples
are never cache keys; snapshot them on every call, including frozen outer tuples
with mutable children. Reject duplicate outer non-null wrappers before insertion.
Snapshot tuple chains into owned frozen arrays at expression/field/argument
construction, including children of frozen caller tuples. Never freeze caller
arrays. Public nonNull returns `NonNullRef<SnapshotUse<T>>` using a private
declaration helper: tuple layers are readonly even when the supplied tuple was
mutable; named refs retain their
identity and domains. Reject malformed/cyclic expressions during construction.
Keep trusted expression metadata bound to its factory-created instance. Object
spread must not transfer cached AST or terminal-ref authority to a changed wrapper
or renamed ref; reject copied records that lack their own valid factory identity.
Apply the same identity rule to finished fields, arguments and definitions, whose
private type witnesses cannot describe arbitrary replacement properties. Spread
configuration objects before passing them to constructors; use recall to extend
definitions. Field, argument, type-definition and schema constructors reject
finished products as options, including spreads that retain hidden callbacks or
old type witnesses; enforce this in declarations and runtime guards.

Output follows the backing model or scalar accepted-result domain, not the
serialized scalar domain. Nullable results admit null/undefined.
Interface and union models must be objects, including callable objects; keep
ordinary concrete object models unrestricted for explicit field callbacks.
Nullable uses supply null/undefined outside the abstract model domain. Lists admit
object-backed Iterable results, excluding primitive strings; their items and
whole results may be promises, lazy tokens or field failures. AsyncIterable
lists require the literal incremental profile, including ordinary execute and
subscription-event completion. Input positions admit only scalar, enum and input
refs; output positions reject input-object refs through every wrapper layer.

## Definitions and root roles

Define types with `object`, `interface`, `union`, `enum`, `input`, `scalar` and
`subscription`. Their descriptive aliases are `objectType`, `interfaceType`,
`unionType`, `enumType`, `inputType`, `scalarType`, `subscriptionType`;
`queryType` and `mutationType` also share ordinary object construction.
`loadableObject` handles loader-backed object refs.

Object/interface/input/subscription definitions receive `fields: f => ({...})`.
Objects and interfaces can declare interfaces. Unions receive `types` and a
resolveType callback. Enums receive a literal tuple covering each declared name
exactly once; each tuple element must be a single finite literal, not a union or
open string pattern that only potentially covers several values. No value mapping
is supported. Inputs receive `oneOf: true` when appropriate. Scalars receive native ScalarHooks-compatible coerceInput,
coerceLiteral and coerceResult callbacks. coerceLiteral sees native ast.Value and
values.ValueMap; keep input, accepted result and serialized output domains distinct.
Descriptions and field deprecation reasons become native schema metadata.

Require concrete backing models to satisfy every declared interface model, not
just one member of an interface tuple. Abstract resolveType results must name
possible concrete objects, never another interface. Preserve those names and
interface edges through recall. If interface resolveType is omitted, require a
valid literal __typename discriminant on its model. Union members must cover
the declared union model in both directions and resolveType must choose a member.

Represent an ordinary standalone definition as its singleton fragment. Allocate
fragment arrays only for recall or merging independently supplied fragments.
Keep ordinary object construction separate from other-role dispatch.

Recall the same ref to make independent fragments, or recall a prior definition
to accumulate its fields. Only fragments supplied to schema participate. Preserve
prior interface edges, dependencies and abstract resolver-name witnesses. Reject
duplicate coordinates, conflicting refs/roles, mismatched feature profiles and
invalid finished-field modes. Interfaces declare fields/args/policies only;
reject resolve, batch and subscribe there. Concrete coordinates own callbacks.

Only subscription/subscriptionType establishes the subscription root role. Reject
that role in query/mutation slots and ordinary objects in the subscription slot.
Subscription definitions cannot satisfy ordinary output or union-member
dependencies: their event resolvers accept source payloads rather than backing
object parents. Reject loader-backed refs in subscription construction.
Subscription roots do not implement interfaces. Recall definitions through the
same declaration method, including subscription/subscriptionType; reject role
changes before invoking the new field factory.
The assembly call requires an explicit finite types tuple and includes roots:

```ts
const bundle = t.schema({ query, mutation, subscription, types: [user, filter] });
```

Check all referenced field, argument, interface and union types. Missing types
must produce `Types referenced but missing from schema({ types }): Name`.
Compare kind, exact bidirectional model/input/result domains and loadable
capability. Exempt built-in scalar refs only when every domain matches exactly;
a narrowed scalar domain cannot borrow built-in input coercion. Reject incompatible same-name domains even if both are supplied.
TypeScript cannot create a fresh nominal identity for each ref call: enforce exact
ref object identity at assembly, including across module formats.

Require the root value to satisfy every root parent model. If an empty object
satisfies them, omission creates a fresh empty root; preserve explicit null or
undefined roots. A native caller overriding bundle.root uses the low-level unknown
boundary. Builder completeness does not replace full GraphQL schema validation.

## Fields, scalar shorthand overloads and policies

Use `f.field({ type, args?, resolve?, plainResolver?, fieldPolicies?, ... })`,
scalar shorthands, or `f.batch({ type, args?, resolve })`. Batch callbacks receive
`(field, parents, ctx)` and return one result per parent in native order. Ordinary
callbacks receive `(parent, args, ctx, field: ResolverField)`.

Fields without callbacks must agree structurally with the backing model and the
native default resolver. Require an object/function parent before property checks;
primitive/null roots can use explicit callbacks. Native callable properties must
agree on this/model, arguments, context and result. Check callable property variants
only as invoked methods, even when the function object itself satisfies an output
model structurally. Emit no resolver for default fields and preserve each explicit
callback's original identity.

Snapshot known configuration values once into compact finished records. Drop the
nonNull option after encoding it in the immutable type expression, omit absent
optional metadata and copy argument maps without freezing caller maps. Do not
spread arbitrary option properties into opaque declarations. Lower arguments
directly; create coordinate strings only for callbacks or field policies, without
an intermediate metadata-pair object for argument-only fields.

Route callbacks with fn.length below four into plainResolvers and the rest into
resolvers. plainResolver overrides arity: true uses three arguments; false supplies
metadata even for rest/default parameters whose length is zero. A required fourth
parameter is incompatible with true or a dynamic boolean override. No resolver
wrapper or resolver-view construction belongs on a plain path.

Store typed fieldPolicies on schema metadata. Pagination sizeArgument accepts only
that field's Int/Int! args; bulkIds.argument accepts one ID-list layer with either
nullability. Runtime normalization owns positive safe integer/Infinity checks,
default sizes/limits and finite costWeight (LLP 0018). Do not infer policy validity
from TypeScript number alone or store a separate bundle policy registry.

Finished fields retain contravariant parent/context witnesses, an exact profile
witness and an invariant argument-map witness. Validate all conditional field
variants: a valid branch cannot hide an incompatible default/source or erase an
argument's referenced type. Preserve context requirements when composing definitions
across builders; a richer supplied context can satisfy a narrower requirement.
These are phantom types, not runtime callbacks or wrappers. Runtime field records
also retain their creation profile and assembly rejects mixed-profile fields.

Evaluate conditional diagnostics after map/default inference. Private diagnostic
rest tuples avoid contextual widening and recursive type instantiation; valid
calls still take the ordinary documented arguments. Invalid calls do not acquire
a third user-facing continuation or escape hatch. Retain only derived signatures,
dependencies and metadata, not complete callback/config types.

## Inputs and defaults

Use `t.arg({ type, nonNull?, default?, defaultLiteral? })` for argument maps and
`f.field`/scalar shorthands inside input definitions. Non-null/defaultless entries
are required in resolver args; nullable/defaultless entries are optional. Defaulted
entries are present and exclude undefined while retaining allowed null. Apply the
core deep-readonly Arguments mapping once.

The `default` option accepts external GraphQL constants for built-in scalars,
enum names and lists of these. Validate its entire inferred union against the
normalized type, without letting the default widen that type. Reject unknown,
partially compatible unions, nested undefined and null for non-null uses.
Definite default:undefined/defaultLiteral:undefined means omission, not a present
undefined default.

Use `defaultLiteral: ConstValue` for custom scalars and named input objects,
including nested objects with custom-scalar fields. default and defaultLiteral
are mutually exclusive. Reject variables recursively and statically exclude a
top-level Kind.Null for known non-null uses. Native schema validation owns full
literal compatibility; do not infer custom-scalar domains from AST tags or assume
result serialization inverts input coercion. Copy caller-owned literal ASTs before
transferring ownership of builder-created nodes.

Require exact input-model/field agreement, including keys, optionality and default
presence. OneOf fields must all be nullable/defaultless, and its input model must
be an exclusive union with exactly one required non-null member and other members
explicitly optional never in every variant; assignability alone does not prove
exclusivity. Native coercion remains authoritative for external values.

## Subscription fields without continuation calls

```ts
f.subscription({
  type: User,
  args: { id: t.arg({ type: t.id, nonNull: true }) },
  subscribe: (_root, { id }, ctx) => ctx.events(id),
  resolve: event => event.user,
})
```

Put inline subscribe before resolve so contextual inference derives event E from
the producer; a separately typed source function permits either order. Resolve is
required and receives E, never the subscription root model. Source callbacks always
receive rich metadata. Event resolve uses the ordinary arity/override rule.
Subscription field builders expose no ordinary field or batch member. Preserve
source and event args, context, cleanup, ordering and deadline behavior (LLP 0010).

## Context-bound loader handles and loadable objects

```ts
const users = t.loader({
  batch: (ids: readonly string[], ctx, signal) => ctx.users(ids, signal),
});
const User = t.objectRef('User', users);
```

Bind C from Builder and infer key/row types from batch. objectRef(name,handle)
infers its literal name and successful object model without currying. Preserve
nullable/promise-valued rows; exclude per-key FieldFailure from the model and
reject scalar/lazy-token row domains. Keep the stable immutable handle on the ref.
Only loadableObject can define it; recall cannot change loaders or key domains.

A loadable field may return its key or full object, while its fields always see
the loaded model. String/number keys need no isKey boilerplate. Other primitive
keys, including bigint/boolean/symbol, require a guard. Composite keys require a
guard plus a shared incompatible discriminant/brand with the object model; reject
assignable/overlapping domains. Runtime trusts explicit predicates. Fetched models
and raw cache hits bypass classification at the named target, through nested
promise/lazy settlement; do not tag application objects or repeatedly enqueue them.
Full objects bypass loading and do not prime cache without an inverse key.
Abstract results require actual objects or explicit loader.load before resolution.

loader.load(key, select?) returns a lazy token, never a promise or early flush.
Projection is per destination over the settled raw row, preserving loader identity.
`await` on arbitrary JavaScript values is legal but does not fetch a token; return
it directly. No .then/PromiseLike method is exposed. Import lazy, createLoader,
orderResults and core loader types from execution when needed outside Builder.

The executor deduplicates each flush and caches successful configured-loader rows
within one Engine scope. Fresh deferred/stream payloads and subscription events
use fresh scopes; serial mutation roots advance epochs after prior descendants
settle. Cache no failures, cancellations or timeouts. Keep sync completion free of
mandatory microtask hops. Preserve native coercion, projection failure isolation,
per-key ordering, liveness and deadline checks under LLP 0009.

## Builder composition and native bundle

Export createBuilder, Builder, BuilderBundle, Definition, NamedRef, NonNullRef,
TypeUse, Output, ResolveOutput, Input, FieldPolicy, FieldBuilder,
InterfaceFieldBuilder, InputBuilder, SubscriptionFieldBuilder and specialized
ObjectRef/InterfaceRef/UnionRef/EnumRef/InputRef/ScalarRef/LoadableObjectRef aliases
from builder root. Internal checks are not plugin extension points.

Emit schema and a validated root, plus only nonempty plainResolvers, resolvers,
batchResolvers, abstractResolvers, subscribeResolvers, scalars and objectLoaders.
Empty truthy registries disable native fast admissions. Freeze emitted records,
retain callbacks, and erase typed scalar/loader domains once at assembly.

Construct NamedType/ListType/NonNullType nodes directly; never parse type text.
Use schema/internal.profileSchemaFromOwnedTypes with explicit roots to finalize
builder-owned type definitions without copying their AST records again. Lower
ordinary fields with indexed own-key traversal and validate terminal refs against
the complete definition map. Keep recall merging, non-object lowering and resolver
registries behind their actual use. Transfer
ownership only for newly constructed native nodes;
never treat a shallow caller freeze as proof of ownership. Preserve source AST,
canonical printSchema/saveSDL, extension behavior, full validation and feature
binding. Do not duplicate the native schema finalizer in the builder.

Keep validateSchema enabled by default on runner startup. Ordinary execute and
subscription events use inline incremental completion for enabled profiles,
including async lists without delivery directives. No-SDL runner imports remain
independent of builder presence (LLP 0016).

## Development SDL saving

Export saveSDL only from builder/dev:

```ts
saveSDL(bundle, { path, write })
```

The writer receives `(path: string, sdl: string)` and may return void or
PromiseLike<void>; return its result and preserve sync/async failures. Print only
canonical native SDL. Do not import Node filesystem APIs, write at construction,
start a watcher or generate runtime/types code from the root package.

## Complete application example

```ts
import { createBuilder } from '@gqqql/builder';
import { createRunner } from '@gqqql/runtime/runner';

type UserModel = { id: string; name: string | null; friends: readonly string[] };
type Context = {
  users(ids: readonly string[], signal: AbortSignal): readonly UserModel[];
  events(id: string): AsyncIterable<{ user: UserModel }>;
};
const t = createBuilder<Context>();
const users = t.loader({
  batch: (ids: readonly string[], ctx, signal) => ctx.users(ids, signal),
});
const User = t.objectRef('User', users);
const user = t.loadableObject(User, { fields: f => ({
  id: f.id({ nonNull: true }),
  name: f.string(),
  friends: f.field({ type: t.nonNull([t.nonNull(User)]) }),
}) });
const Query = t.objectRef<{}>()('Query');
const query = t.queryType(Query, { fields: f => ({
  user: f.field({ type: User,
    args: { id: t.arg({ type: t.id, nonNull: true }) },
    resolve: (_, { id }) => users.load(id),
  }),
}) });
const Subscription = t.objectRef<{}>()('Subscription');
const subscription = t.subscriptionType(Subscription, { fields: f => ({
  userChanged: f.subscription({ type: User,
    args: { id: t.arg({ type: t.id, nonNull: true }) },
    subscribe: (_, { id }, ctx) => ctx.events(id),
    resolve: event => event.user,
  }),
}) });
const bundle = t.schema({ query, subscription, types: [user] });
export function app(context: Context) {
  return createRunner({ ...bundle, context: () => context, validateSchema: true });
}
```

Use a separate development invocation with saveSDL and a host writeFile callback.
Pure SDL contracts can remain denser; compare builder schemas together with typed
models and callback/argument agreement rather than scalar syntax in isolation.

## TypeScript inference evidence and acceptance

Maintain co-located `src/__tests__` runtime and `*.test-d.ts` suites. Assert literal
names, recursive refs, all wrappers/output/input domains, list item promises/lazy
values, profile true/false/widened output, default presence and OneOf exclusivity.
Exercise scalar domains/AST literals, exact enum coverage, interface/union models
and resolution names, all implemented interfaces, duplicate fragments and missing
types. Check policy arg names by GraphQL type, callbacks/batches/subscription event
parents, loadable keys/projections and hoisted/conditional source/context/profile
requirements. Consume expected-error directives; do not hide errors behind casts.

Overloaded conditional callback signatures do not always retain return literals.
Use typed producers or as const for enum arrays/model discriminants when needed;
do not widen declared domains to accept arbitrary strings. Diagnostic tuples may
report a missing argument while their private branded type carries the field error.
The 500-type TypeScript compile-cost budget gate is deliberately skipped.

## Package integration

Builder's production dependencies are ast, schema, values, execution and printer.
Use schema/internal only; exclude both parsers, schema's public barrel and typeRef,
including aliases/namespace/dynamic imports concealing it. Neither runtime nor shim
depends on builder. LLP 0003 and check-graph own layer/import enforcement.

Build root/dev from the shared Rollup graph. Preserve versioned private runtime
protocol identity across formats and a canonical declaration identity for nominal
ref/definition witnesses. Test ESM/CJS imports, cross-format refs/definitions/bundles,
strict NodeNext consumers, packed export targets/chunks/dependency rewriting and
root/development isolation. No-SDL resolution hooks must cover runner alone and
builder plus runner in fresh processes. Printing must not introduce parser imports.

## Verification and acceptance

Run frozen installation and full pnpm run verify: published spec examples, check,
unit/type tests, build, built consumers, pack audit and conformance. Preserve
SDL-twin printed schemas and results for every v1 type, defaults, errors, policies,
abstracts, subscriptions, incremental delivery and loaders. Verify no synthesized
property/plain resolver wrappers and original callback identity.

Use [LLP 0013](0013-benchmark-harness.guide.md#builder-comparisons) for cold/repeated
schema and validated runner startup, printing, ordinary execution and wave-loader
comparisons. Charge equivalent construction/profile/validation work; report the
natural unbound SDL path and the matched-profile path. Retain mirrored orders,
losing rows, allocation/GC evidence and all samples during the comparison.
Gate cold and repeated schema/validated-runner startup on the shared-model
75-type and 525-type fixtures, including interfaces, unions, enums, inputs and
arguments, in both process orders. Keep the tiny schema as a reported reference
only. The generated callbacks share source; this gate does not measure separately
authored module compilation or the skipped TypeScript compile-cost budget.
Require gains without trading away SDL performance, validation, ownership or
steady-state parity. Keep fixtures, generation and run instructions durable;
put point-in-time results only in the hand-back and delete temporary measurement
files, profiling scripts and scratch documents after completing the work.

Run the owning TLA+ models and mutation needles whenever execution/runtime behavior
changes. [LLP 0012](0012-tla-verification.guide.md) and the
[execution model guide](../packages/execution/tla/README.md) own model registration
and properties: breadth frontier, complete ordered fan-out, liveness/cancellation,
no failure caching, projection isolation, fresh delivery/event scopes and serial
mutation epochs. Builder/schema-only ownership changes require schema immutability,
extension, profile and twin regressions rather than unrelated scheduler redesign.
Obtain a fresh-context independent cross-model review of the final full diff and
measurements; address every genuine finding before acceptance.
