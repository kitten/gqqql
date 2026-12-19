# LLP 0017: Feature profiles

**Type:** Guide\
**Status:** Active\
**Systems:** Parser, Schema, Validation, Values, Execution, Shim, Runner\
**Related:** LLP 0000, LLP 0006, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0011, LLP 0013, LLP 0015, LLP 0016, LLP 0019


## Control surface

Select features through `createGraphQL({ features })` from `@gqqql/runtime`
or `createBuilder({ features })` from `@gqqql/builder` (LLP 0019). Both resolve
settings into an immutable, canonical profile at construction. The runtime
root exposes the facade and safe-error marker, with bound parser, schema,
validation, execution and runner entry points. The builder emits a native
schema bundle carrying its selected profile. A host can instantiate multiple
profiles in the same process. No mutable global switches or per-request
overrides. Lower layers receive profile information at construction boundaries
and expose no separate feature knobs.
Use `fragmentArguments` at native entry points. The shim parser also accepts
the GraphQL.js alias described in LLP 0011. Both spellings respect a bound
schema’s feature profile.
Keep profile helpers internal to the workspace. For hot code with a flag
branch, measure the disabled profile against an equivalent build with the
branch removed. The branch cost must be negligible on representative workloads.

| Key | Default | Disabled behavior |
|---|---|---|
| `fragmentArguments` | Off | The parser rejects fragment declarations and spreads that use the extension. Validation on a profile-bound schema and operation planning reject equivalent externally supplied ASTs. Planning still checks when execution skips validation. |
| `oneOf` | On | No built-in `@oneOf`, OneOf schema semantics, coercion or introspection field. Reject declarations and applications of the reserved directive name and imports explicitly marked OneOf. |
| `incrementalDelivery` | Off | No `@defer` or `@stream` schema directives or staged execution. An incompatible transport request cannot enable the feature. Ordinary subscription SSE remains available. |

The default profile preserves the September 2026 OneOf contract. Turning
OneOf off deliberately selects a restricted schema profile. SDL directive
syntax remains generic in either state. The profile rejects disabled
OneOf usage when building or extending the schema, including SDL,
programmatic and introspection input. A previously marked input object
never silently becomes an ordinary input object. Omit `__Type.isOneOf`
and the built-in directive from the disabled introspection schema.

## Profile boundaries

| Boundary | Binding |
|---|---|
| Query parse and imported AST | Bind the grammar entry when constructing the runtime. Record fragment arguments and selection directives named `@defer` or `@stream` on the exact parsed root. Inspect copied and imported roots structurally. |
| Schema build and extension | Select built-in directives and introspection types once. Resolve OneOf markings into type metadata through the schema builder. Preserve the profile across extension. |
| Validation, coercion and planning | Select rules from the bound schema. Compile coercion and dynamic field plans per request or delivery. Reuse fixed field plans only for eligible documents (LLP 0009). Bind the private FIFO to one runner profile. Include the effective profile in host-supplied parse-cache keys and require the exact source and policy proof before reusing a positive validation stamp (LLP 0016, LLP 0018). |
| Execution and transports | Use the prepared operation and the selected ordinary or incremental entry. Preserve resolver signatures. HTTP negotiation still selects encodings and inline delivery on an enabled endpoint. It cannot override the endpoint profile. |
| graphql-js shim | Translate compatibility inputs, such as `fragmentArguments` and explicit incremental execution, at unbound GraphQL.js-compatible entry points. A profile-bound shim respects its host's policy and cannot use those inputs to enable a disabled feature. Preserve the binding through `lexicographicSortSchema`. Rebuilding from public config or printed SDL starts unbound. Preserve public AST, schema and error shapes required by LLP 0011. |

The standard grammar proves absence of fragment arguments. The enabled
grammar records whether a fragment declares variables or a spread supplies
arguments. Keep this fact private to the exact readonly root constructed
through the internal parser contract, including bounded parses (LLP 0018).
Check foreign and copied roots structurally, including when planning
without validation. Inspect delivery directives independently of grammar.
Keep disabled-feature rejection and validation document-wide. After selection,
narrow positive feature flags to the operation and its transitive fragments,
visiting each selection set at most once per feature. Leave variable conditions live.

The native parser, validator, Fetch runner and WebSocket runner have no
separate feature options. The schema carries the selected profile.
Select the profile once through the runtime or builder factory. Keep `FeatureSettings` public. Import profile resolution and detection from
`@gqqql/ast/internal` and profile constructors from `@gqqql/schema/internal`
and its introspection entry (LLP 0003).
Use `@gqqql/schema/internal` for ownership and binding. Import parser and
execution integration helpers from their owning `/internal` subpaths.
Accept schemas built by the same profile and reject a different bound
profile. Import an owned unbound graph once per runtime with `bindSchemaProfile`.
Check disabled directive names at declaration and application sites. Reject
visible `@defer` and `@stream` definitions when incremental delivery is off,
even when import recognised a standard signature without applications.
Reuse the user records and policy declarations of an owned graph. Bind the
profile to the exact owning schema. Reconstruct a foreign graph as unbound
config on every import (LLP 0007) and apply the receiving profile to its surviving records.
Treat visible applications on standard incremental directives as extensions
when binding. Remove their extension sites along with the directives when
deriving the subscription view. A grammar-only variant shares the
effective maps and any completed schema validation. When disabling OneOf,
replace the introspection type and its possible-type entry and remove the
built-in directive. When enabling incremental delivery, preserve authored
directive definitions and apply extensions whose target just became available.
Apply all clauses for each newly available target in their original order.
Keep feature checks on the full route for extension batches that introduce
directives or their applications (LLP 0007). Validate a changed untyped
graph under its own identity. Keep representative
documents out of profile binding. Both module formats share the schema ownership key.
The ordinary and staged execution entry points have distinct result
types. The shim translates `fragmentArguments` and explicit incremental execution
at compatibility entry points. Check trusted plannability during validation under the
effective profile (LLP 0015).

For an unbound shim schema, ordinary fragment-argument execution uses a
fragment-aware view of the existing schema. It preserves explicit directive
definitions without enabling staged execution. Explicit staged execution uses
the same incremental binding as native imports. Preserve authored definitions
and newly resolved extension applications. Strip incremental directives only
for ordinary request and subscription views. Transfer typed proof to such a
view only when both removed definitions were implicit. The shim does not
overlay a profile already bound by the host. Correctness decides this boundary.

Use the schema profile to determine list semantics. Use delivery directives
in the document to select incremental execution (LLP 0010). Native and bound
`execute` return a single result under either profile. Keep validation defaults
independent of the chosen execution route.

Subscriptions retain their standard schema view for document admission. Runtime
calls execution/internal's subscribeWithEventSchema with that request and the
original active schema. The request schema still owns planning and coercion;
the active schema determines asynchronous list support for each event. Those schema views must
share native type/coercion metadata. Native subscribe uses its own schema for
both boundaries. This internal integration is not a public feature override.

Runtime schema binding distinguishes an unbound schema from an already
bound schema and checks profile equality across ESM and CommonJS copies.
The copies can have equivalent profile values with distinct identities.
SDL and extension inputs accept either text or schema documents, so the
runtime selects their entry by the input variant.

## Fragment argument semantics

Use the [fragment-arguments proposal and oracle pins](references.md#fragment-arguments).
Follow this proposal reading rather than GraphQL.js 17.1 where they differ.
A spread evaluates inputs in the caller scope. The callee sees its own
declared fragment variables and operation variables, with local
declarations shadowing operation variables. Caller's other locals do not
leak into the callee. Layer each binding over the operation variables.
Resolve names without enumerating the operation record. Preserve the
visible own keys and their order when scalar hooks enumerate the scope.
Coerce omissions, defaults, nulls and argument
values using the draft's input-position rules. Carry the resulting scope
into field arguments, directives and nested spreads.

During input policy preparation, share one local value record and scope per
fragment and distinct tuple of coerced arguments within the request, and
reuse prepared `(spread, caller)` bindings across visits of the same walk.
Compare declared slots with `Object.is`. Keep omission distinct from null,
preserve signed zero and compare objects by identity. Never traverse opaque
scalar values. Reuse the shared scope across equivalent spreads during
preparation even when custom scalar hooks are configured; pure scalar hooks
receive an equivalent visible variable record (LLP 0009). Release both the
prepared binding cache and the shared lookup index when preparation finishes,
including on rejection or deadline expiry, and replace the request's binding
`WeakMap`s with fresh maps retaining only collected query or mutation root
fields (leaving subscription `coercion.rootFields` unset so subscription setup
collects its root separately) so in-flight operations and open subscriptions do
not retain bindings or grown ephemeron tables from unexecuted paths. Re-bind
deeper spreads lazily as execution or subscription delivery reaches them while
reusing compiled argument plans (LLP 0009). For fragment-argument
subscriptions, share the collected root across events, keep deeper event
collections local to each event, and replace the binding `WeakMap`s with
root-only maps once no subscription events remain active so idle subscriptions
do not retain executed fan-out after delivering events.

Validate argument names, uniqueness, required inputs, types and variable
uses with the relevant scope. Merge keys must account for variable
definition and enclosing spread argument scope. Compare spread arguments as
written, including omission versus an explicit default. The kit records this
reading without grading those ambiguous cases. Preserve the draft's
collection behavior for repeated spreads, including compared spreads
with different enclosing scopes. Do not treat a shared AST field node
as a unique argument-cache entry when its bindings differ. Preserve
field order, null propagation and incremental behavior. Argument coercion
failures raised during selection collection use the parent response
position. Do not execute fields in a failed selection set. Report a spread
error once for each resulting null position that survives propagation. A
query or mutation root collection failure returns null data
and a pathless error before any root resolver runs. A subscription root
collection failure is a request error before its source is opened.

The fragment argument collector is selected for documents that contain
fragment inputs. It keeps bindings on request-local selection scopes and
does not change the public resolver metadata or AST. The merger follows
lexical binding identities in the authored graph as described in
[LLP 0008](0008-validation.guide.md#fragment-argument-scopes). A binding is
the fragment plus its complete lexical substitution. Repeated spreads of
one fragment with the same substitution share a binding and a different
fragment stays distinct. It checks spread arguments within a response selection set
regardless of the spread's type condition. Across child sets of exclusive
field pairs, only response shapes need to match. Each binding reuses
the authored scope's response-name map. The spread walk tracks visited
scopes separately for each binding.
An operation's variables count only references in that operation and the
fragments it reaches. Directives on fragment variable definitions use
the `VARIABLE_DEFINITION` location. Directives on the fragment definition
do not make its local variables used. A spread argument position may use
its own definition's default for variable compatibility, but nested
input positions use their own defaults.
Correctness decides where the draft makes binding identity observable.
