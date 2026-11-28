# LLP 0017: Feature profiles

**Type:** Guide\
**Status:** Draft\
**Systems:** Parser, Schema, Validation, Values, Execution, Shim, Runner\
**Related:** LLP 0000, LLP 0006, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0011, LLP 0013, LLP 0015, LLP 0016

## Intent and status

Centralise feature control, implement fragment arguments, make OneOf input
objects optional, and migrate incremental delivery. Phil approved the public
names in Q42. Source inputs are in the [RFC and prior art notes](../docs/support/references/feature-profiles.md).

## Control surface (Q42)

Use `createGraphQL({ features })` from `@gqqql/runtime`, a thin
facade over the existing packages. It resolves settings into an immutable,
canonical profile once and returns bound parser, schema builder,
validation, execution and runner entry points. A host can instantiate
multiple profiles in the same process. No mutable global switches or
per-request overrides. Lower layers receive internal profile information
only at a construction boundary. They do not expose separate feature knobs.

| Key | Default | Disabled behavior |
|---|---|---|
| `fragmentArguments` | Off | The parser rejects fragment declarations and spreads that use the extension. Validation or planning rejects equivalent externally supplied ASTs, including when execution skips ordinary validation. |
| `oneOf` | On | No built-in `@oneOf`, OneOf schema semantics, coercion or introspection field. Reject declarations and applications of the reserved directive name and imports explicitly marked OneOf. |
| `incrementalDelivery` | Off | No `@defer` or `@stream` schema directives or staged execution. An incompatible transport request cannot enable the feature. Ordinary subscription SSE remains available. |

The default profile preserves the September 2026 OneOf contract. Turning
OneOf off deliberately selects a restricted schema profile. SDL directive
syntax remains generic in either state. The profile rejects disabled
OneOf usage when building or extending the schema, including SDL,
programmatic and introspection input. A previously marked input object
never silently becomes an ordinary input object. Omit `__Type.isOneOf`
and the built-in directive from the disabled introspection schema.

## Boundaries and migration

| Boundary | Binding |
|---|---|
| Query parse and imported AST | Select the grammar entry once per parse. Record feature requirements when constructing or importing a document so incompatible reuse cannot bypass the profile. |
| Schema build and extension | Select built-in directives and introspection types once. Resolve OneOf markings into type metadata through the schema builder. Preserve the profile across extension. |
| Validation, coercion and planning | Choose rule schedules and compile coercion and execution plans at the document or schema boundary. Existing plan and cache identity must distinguish incompatible profiles, including host caches and trusted-document registration. |
| Execution and transports | Use the prepared operation and the selected ordinary or incremental entry. Preserve resolver signatures. HTTP negotiation still selects encodings and inline delivery on an enabled endpoint. It cannot override the endpoint profile. |
| graphql-js shim | Translate compatibility inputs, such as `experimentalFragmentArguments` and explicit incremental execution, at unbound GraphQL.js-compatible entry points. A profile-bound shim respects its host's policy and cannot use those inputs to enable a disabled feature. Preserve public AST, schema and error shapes required by LLP 0011. |

The native parser, validator, Fetch runner and WebSocket runner have no
separate feature options. The schema carries the selected profile.
`createGraphQL` accepts schemas built by that profile and imports unbound
schemas once per runtime from their source. It rejects schemas built by a
different profile. Both module formats share the profile metadata key. The ordinary and staged execution entry points
can keep distinct result types. The packed shim retains GraphQL.js
compatibility names as boundary translations, with no separate native
policy. Trusted documents validate and plan against the effective profile.

## Fragment argument semantics

Use the successor draft of the original RFC, #1081, at revision
`c7a6b837e9164e4ee504f323db283882d255174e` for the initial implementation.
Record later spec movement before changing behavior.
A spread evaluates inputs in the caller scope. The callee sees its own
declared fragment variables and operation variables, with local
declarations shadowing operation variables. Caller's other locals do not
leak into the callee. Coerce omissions, defaults, nulls and argument
values using the draft's input-position rules. Carry the resulting scope
into field arguments, directives and nested spreads.

Validate argument names, uniqueness, required inputs, types and variable
uses with the relevant scope. Merge keys must account for variable
definition and enclosing spread argument scope. Preserve the draft's
collection behavior for repeated spreads, including compared spreads
with different enclosing scopes. Do not treat a shared AST field node
as a unique argument-cache entry when its bindings differ. Preserve
field order, null propagation and incremental behavior. Argument coercion
failures raised during selection collection use the parent response
position, or null root data and a pathless error during root collection.

The fragment argument collector is selected for documents that contain
fragment inputs. It keeps bindings on request-local selection scopes and
does not change the public resolver metadata or AST. The merger assigns
synthetic variable names to distinct lexical instances, then uses the
same field comparisons as for ordinary documents. A separate spread check
compares the binding identities even for mutually exclusive types.
Correctness decides where the draft makes binding identity observable.

## Performance and completion

Do not read flags in token, rule, resolver, field collection,
value coercion, completion or serialization loops. Select feature-aware
grammar, schedules and plan entry points outside those loops, and store
semantic data in the schema or the compiled plan. Ordinary documents
with none of the feature's constructs use the ordinary execution path
even under an enabled profile. No duplicate walks or allocations on
the default or disabled hot path merely to carry a flag.

- Add end-to-end tests for both states of every flag. Cover isolation
  between coexisting profiles, cross-profile cache reuse, imported or
  hand-built inputs and all eight combinations at the host boundary.
- For fragment arguments, cover lexical scope, same-name shadowing,
  validation, runtime defaults and nulls, repeated and nested spreads,
  merge conflicts, and root and nested coercion error paths. Exercise
  fragment scopes with incremental delivery.
- For OneOf, cover SDL, schema extension, programmatic and introspection
  builders, literal and variable coercion, introspection and a normal
  input object when disabled.
- For incremental, cover directives, ordinary and staged execution,
  SSE and multipart negotiation, WebSocket dispatch, trusted documents,
  and compatibility behavior with both states.
- Compare enabled and disabled profiles against the pre-profile
  baseline on the same applicable workloads using LLP 0013. Measure
  cold construction and warm parsing, validation, execution, coercion
  and full pipelines, with throughput and allocation. Where an enabled
  construct has no baseline counterpart, report it separately. Require
  no hot-path overhead and no confirmed regression from disabling a
  feature. Run the existing conformance, model and packed consumer gates.
