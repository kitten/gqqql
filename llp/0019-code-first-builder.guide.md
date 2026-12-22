# LLP 0019: Code-first schemas and breadth-aligned loading

**Type:** Guide\
**Status:** Active\
**Systems:** Builder, Execution, Values, Runtime, Packaging\
**Related:** LLP 0003, LLP 0004, LLP 0005, LLP 0007, LLP 0009, LLP 0010, LLP 0012, LLP 0013, LLP 0016, LLP 0017, LLP 0018

## Boundary and outcome

Maintain `@gqqql/builder` as a refs-first, nullable-by-default schema builder.
Return native gqqql schema/resolver options directly usable by execution and the
runner. Support queries, mutations, subscriptions, objects, interfaces, unions,
unmapped enums, inputs, OneOf, custom scalars and profile-gated async lists.
Keep custom schema directives, mapped enum values, plugins and gql.tada type
emission outside this API. Save SDL only through the explicit development entry.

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

Reuse a readonly API object per normalized profile. This bounded factory reuse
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
widened names. Diagnose a missing empty call in `t.objectRef<Model>()('Name')`
with the curried form. Reuse exact ref objects when recalling definitions.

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

Construct readonly native TypeRef expressions directly. Keep builder tags and
terminal-ref witnesses off AST nodes. Types enforce input/output direction.
Preserve terminal-ref identity for loader binding. Share no schema, coercion or
scalar-hook state. Build a fresh non-null expression per call and retain the
exact readonly TypeUse as nonNull.type. Reuse an existing expression directly.
Do not clone tuple chains, freeze caller arrays or attach metadata to them.
Named refs keep fresh identities. Reject malformed/cyclic expressions and duplicate
outer non-null wrappers during construction. Public nonNull returns
`NonNullRef<ReadonlyUse<T>>`; readonly typing is a caller contract, not a copy.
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
Objects and interfaces can declare interfaces. Unions receive `types` and an
optional `resolveType`. Enums receive a literal tuple covering each declared name
exactly once. Each entry is a single finite literal or a record with that literal
as `name` and optional `description` and `deprecationReason`. Reject unions and
open string patterns that only potentially cover several values. No value mapping
is supported. Inputs receive `oneOf: true` when appropriate.

Scalars accept native ScalarHooks-compatible coerceInput, coerceLiteral and
coerceResult callbacks. Each hook may return undefined on failure. Omit unused
hooks for one-way scalars. coerceLiteral sees native ast.Value and values.ValueMap.
Keep input, accepted result and serialized output domains distinct.
Emit `specifiedByURL` as the scalar's specifiedBy directive. Preserve descriptions
and deprecation reasons on fields, enum values, arguments and input fields.
Reject deprecation of non-null arguments and input fields without defaults
in both the builder types and native binding. A default permits deprecation
even when the type is non-null.

Require concrete backing models to satisfy every declared interface model, not
just one member of an interface tuple. Abstract resolveType results must name
possible concrete objects, never another interface. Preserve those names and
guaranteed interface edges through recall. An open interface array or conditional
edge does not prove that an object implements that interface. If interface resolveType is omitted, require a
valid literal __typename discriminant on its model. Union members must cover
the declared union model in both directions. A supplied resolveType must choose
a member. When omitted, require a literal __typename naming a member on every
union model variant and let native abstract resolution read it.

Treat a standalone definition as one fragment. Apply the same identity
and role checks to standalone and merged definitions.
Group definitions by name and require the exact same ref before combining.
For repeated declarations, collect fragments once per assembly in first-seen
identity order. Combine two distinct standalone fragments directly and index
identities only when another declaration or a recall requires deduplication.
Preserve a shared recall prefix once and leave the original
definitions unchanged. Distinct fragments with the same field still conflict.

For objects, loadable objects, interfaces and subscriptions, reuse the same ref
to make independent fragments or recall a prior definition to accumulate fields.
Enum, union, scalar and input definitions are complete. Require their original
refs and reject definition recall before invoking any field callback.
Only fragments supplied to schema participate. Preserve prior interface
edges, dependencies and abstract resolver-name witnesses. Reject
duplicate coordinates, conflicting refs/roles, mismatched feature profiles and
invalid finished-field modes. Interfaces declare fields/args/policies only;
reject resolve, batch and subscribe there. Concrete coordinates own callbacks.

Only subscription/subscriptionType establishes the subscription root role. Reject
that role in query/mutation slots and ordinary objects in the subscription slot.
Subscription definitions cannot satisfy ordinary output or union-member
dependencies: their event resolvers accept source payloads rather than backing
object parents. Reject loader-backed refs in subscription construction.
Keep the loadable capability distinct through public ref annotations; an ordinary
ObjectRef cannot erase it. Independently supplied fragments cannot change roles.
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

Require the root value to satisfy every root parent model, including every branch
of a conditional root definition. If an empty object
satisfies them, omission creates a fresh empty root; preserve explicit null or
undefined roots. A native caller overriding bundle.root uses the low-level unknown
boundary. Builder types prove schema contracts; construction checks the residual
invariants that types cannot express. Full schema validation is for untyped inputs.

## Fields, scalar shorthand overloads and policies

Use `f.field({ type, args?, resolve?, plainResolver?, fieldPolicies?, ... })`,
scalar shorthands, or `f.batch({ type, args?, resolve })`. Batch callbacks receive
`(field, parents, ctx)` and return one result per parent in native order. Ordinary
callbacks receive `(parent, args, ctx, field: ResolverField)`.

Fields without callbacks must agree structurally with the backing model and the
native default resolver. Resolverless ID properties accept strings and numbers,
including list items. Keep coerced ID inputs as strings.
Require an object/function parent before property checks;
primitive/null roots can use explicit callbacks. Native callable properties must
agree on this/model, arguments, context and result. Check callable property variants
only as invoked methods, even when the function object itself satisfies an output
model structurally. Emit no resolver for default fields and preserve each explicit
callback's original identity.

Read declared options to construct only the native metadata execution needs.
Borrow readonly caller data; do not snapshot config, arguments, policies or literal
ASTs. Drop nonNull after encoding the type expression and omit absent metadata.
Authenticate arguments in one pass while binding native names and indexes.
Create coordinates only for callbacks or policies. No intermediate metadata-pair
object or copied DSL field map belongs on this path.

Route callbacks with fn.length below four into plainResolvers and the rest into
resolvers. plainResolver overrides arity: true uses three arguments; false supplies
metadata even for rest/default parameters whose length is zero. A required fourth
parameter is incompatible with true or a dynamic boolean override. No resolver
wrapper or resolver-view construction belongs on a plain path.

Store typed fieldPolicies on schema metadata. Restrict `pagination.sizeArgument`
and names in a `costMultiplier` array to that field's Int/Int! arguments.
`bulkIds.argument` accepts one ID-list layer with either nullability.
Runtime normalization checks sizes and limits, including finite weights
and multipliers (LLP 0018). Do not infer policy validity from TypeScript
number alone or store a separate bundle policy registry.

Finished fields retain contravariant parent/context witnesses, an exact profile
witness and an invariant argument-map witness. Validate all conditional field
variants: a valid branch cannot hide an incompatible default/source or erase an
argument's referenced type. Preserve context requirements when composing definitions
across builders; a richer supplied context can satisfy a narrower requirement.
These are phantom types, not runtime callbacks or wrappers. Runtime field records
also retain their creation profile and assembly rejects mixed-profile fields.

Evaluate conditional diagnostics after map/default inference. Intersect the
configuration with `NoInfer` checks so failures name the affected field,
argument or type without suggesting an extra argument. Retain only derived
signatures, dependencies and metadata, not complete callback/config types.

## Inputs and defaults

Use `t.arg({ type, nonNull?, default?, defaultLiteral? })` for argument maps and
`f.field`/scalar shorthands inside input definitions. Non-null/defaultless entries
are required in resolver args; nullable/defaultless entries are optional. Defaulted
entries are present and exclude undefined while retaining allowed null. Apply the
core deep-readonly Arguments mapping once.

The `default` option accepts external GraphQL constants for built-in scalars,
enum names and lists of these. Validate its entire inferred union against the
normalized type, without letting the default widen that type. Reject unknown,
partially compatible unions, nested undefined and null for non-null uses. Require
compatibility with every possible type alternative, including nested list uses.
Reject sparse default arrays while converting constants; TypeScript cannot prove
their item presence. Reject sparse structural literal lists during their existing
graph compatibility check.
Definite default:undefined/defaultLiteral:undefined means omission, not a present
undefined default.

Use `defaultLiteral: ConstValue` for custom scalars and named input objects,
including lists of either and nested objects with custom-scalar fields. Name
defaultLiteral in type diagnostics for unsupported defaults. default and defaultLiteral
are mutually exclusive. Reject variables recursively and statically exclude a
top-level Kind.Null for known non-null uses. Check structural default-literal
compatibility once the native graph exists. Custom-scalar literals remain opaque;
do not invoke scalar hooks merely to establish schema provenance. Borrow the
readonly AST without copying or freezing it, and assume callers do not mutate it.

Require exact input-model/field agreement, including keys, optionality and default
presence. Require finite declared field keys; an open string index cannot prove
agreement with the named input model. OneOf fields must all be nullable/defaultless, and its input model must
be an exclusive union with exactly one required non-null member and other members
explicitly optional never in every variant; assignability alone does not prove
exclusivity. Export `OneOf<T>` to derive that union from a property map.
Native coercion remains authoritative for external values.

## Subscription fields without continuation calls

```ts
f.subscription((_root, { id }, ctx) => ctx.events(id), {
  type: User,
  args: { id: t.arg({ type: t.id, nonNull: true }) },
  resolve: event => event.user,
})
```

Pass the source callback first and the field options second. Infer the event
from the source before checking `resolve`, including for inline async generators.
The options supply the argument types for both callbacks. Register the original
source callback directly. The optional `resolve` receives the event. When omitted,
check the field name against the event model and use native default resolution
without a wrapper. Source callbacks always receive rich metadata. Event resolve
uses the ordinary arity/override rule.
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
within one Engine scope. Detach pending work at each flush without
resetting the epoch, memo or destination order (LLP 0009).
Fresh deferred/stream payloads and subscription events
use fresh scopes; serial mutation roots advance epochs after prior descendants
settle. Cache no failures, cancellations or timeouts. Keep sync completion free of
mandatory microtask hops. Preserve native coercion, projection failure isolation,
per-key ordering, liveness and deadline checks under LLP 0009.

## Builder composition and native bundle

Re-export orderResults, fieldFailure and lazy from execution and Kind from ast.
Export createBuilder, BuilderOptions, Builder, BuilderBundle, Definition, NamedRef, NonNullRef,
TypeUse, Output, ResolveOutput, Input, FieldPolicy, FieldBuilder,
InterfaceFieldBuilder, InputBuilder, SubscriptionFieldBuilder and specialized
ObjectRef/InterfaceRef/UnionRef/EnumRef/InputRef/ScalarRef/LoadableObjectRef aliases
from builder root. Internal checks are not plugin extension points.

Emit schema and a validated root, plus only nonempty plainResolvers, resolvers,
batchResolvers, abstractResolvers, subscribeResolvers, scalars and objectLoaders.
Empty truthy registries disable native fast admissions. Use readonly records,
retain callback and caller-data identities, and erase typed scalar/loader domains once at assembly.

Construct NamedType/ListType/NonNullType nodes directly; never parse type text.
Produce runnable native fields and named types with plain schema/internal
constructors. Consume caller field maps once, authenticate opaque products at the
builder boundary, and retain only exact-ref dependencies and rare default-literal
facts needed for residual checks. Do not duplicate these checks in internal
constructors, copy accepted data, or add capability envelopes, producer classes,
AST staging or defensive freezing.

Use readonly types and assume caller non-mutation. Runtime authentication rejects
copied products, not mutation of originals. Check dynamic constraints that types
cannot prove, including loader binding, names, numeric bounds, incomplete interface
proofs, recursive inputs and structural AST defaults. Preserve declaration recall,
original callbacks and property-read/plain-resolver fast paths.

Walk interface cycles on an explicit stack. Index declared ancestor names
during typed construction when an interface inherits another. A verified
parent can prove the entire declaration only if that parent and its ancestors
account for every declared name. Otherwise check the remaining obligations
in implementation and declaration order to preserve the first error. Release
the temporary indexes when construction ends.

Apply the schema identity proof from [LLP 0007](0007-schema.guide.md#extension-validation)
only after construction. Do not expose a proof flag in
config or public exports. Runtime
and validateSchema bypass the full schema validator for builder schemas, including
when validateSchema:true is supplied. Untyped SDL, JSON and structural ASTs retain full validation. Recheck only
affected invariants for the batches allowed by
[LLP 0007](0007-schema.guide.md#extension-validation). Restore proof after
a failed extension only when full validation of a later repair succeeds. Keep the proof non-enumerable and bound to the exact schema.
Preserve provenance through supported profile variants only. Request-document validation and security remain active.

Print native records directly. Builder-native schemas have no source or document
references. Retain minimal facts for checks and extension; borrow extension ASTs
and private data without copying. Shim astNode/extensionASTNodes metadata stays
lazy and limited to applied directives with correct argument value kinds, not
structural member trees or graphql-tools rewriting. Do not retain a full source
document for those views. Ordinary
execute and subscription events keep inline incremental completion for enabled
profiles. No-SDL runner imports stay independent of builder presence (LLP 0016).

## Development SDL saving

Export `printSDL(bundle)` from the builder root to return canonical native SDL as
a string. Export saveSDL only from builder/dev and pass that text to its writer:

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
  userChanged: f.subscription((_, { id }, ctx) => ctx.events(id), {
    type: User,
    args: { id: t.arg({ type: t.id, nonNull: true }) },
    resolve: event => event.user,
  }),
}) });
const bundle = t.schema({ query, subscription, types: [user] });
export function app(context: Context) {
  return createRunner({ ...bundle, createContext: () => context, validateSchema: true });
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
do not widen declared domains to accept arbitrary strings. Keep diagnostics on
the supplied configuration and preserve callback contextual typing.

## Package integration

Declare ast, schema, values and execution as production dependencies.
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
Gate cold and repeated runnable-schema/runner startup on the shared-model
75-type and 525-type fixtures, including interfaces, unions, enums, inputs and
arguments, in both process orders. Charge SDL parse + build + validation in the
runnable-schema gate; retain unvalidated SDL parse/build references. Keep the tiny schema as a reported reference
only. The generated callbacks share source; this gate does not measure separately
authored module compilation.
Require gains without trading away SDL performance, validation, ownership or
steady-state parity. Keep fixtures, generation and run instructions in the repo.
Keep measurements and temporary probes out of it.

Builder errors name schema coordinates. Preserve explicitly supplied error
locations and paths. Do not add scalar or literal value caches, copy scalar
results or freeze them; immutable value results are a caller contract. Value
reuse belongs only inside an already cached parent such as the input plan
in [LLP 0009](0009-execution.guide.md#field-plans).

Run the owning TLA+ models and mutation needles whenever execution/runtime behavior
changes. [LLP 0022](0022-gqqql-verification.guide.md#model-runner) and the
[execution model guide](../packages/execution/tla/README.md) own model registration
and properties: breadth frontier, complete ordered fan-out, liveness/cancellation,
no failure caching, projection isolation, fresh delivery/event scopes and serial
mutation epochs. Builder/schema-only ownership changes require readonly alias contracts,
extension, profile and twin regressions.
