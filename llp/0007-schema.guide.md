# LLP 0007: Schema parser and schema

**Type:** Guide\
**Status:** Active\
**Systems:** SchemaParser, Schema, Introspection\
**Related:** LLP 0003, LLP 0004, LLP 0006, LLP 0008, LLP 0012


## Scope

- Type system and type system extension documents (Spec §3, §3.1, Appendix C.4),
  with independent SDL-only lexical and constant-value productions.
- Schema, root operation types (Spec §3.3), scalars incl. built-ins and
  `@specifiedBy` (§3.5, §3.13.4), objects, interfaces, unions, enums, input
  objects and OneOf (§3.6–§3.10.1), wrapping types (§3.4.1, §3.11, §3.12),
  directives incl. directive extensions (§3.13, §3.13.6), deprecation (§3.6.2,
  §3.13.3).
- Every type validation rule of Spec §3, as an independent rule.
- Introspection types and data (Spec §4).
- Builders from SDL AST, programmatic config and introspection results.
- LLP 0017 governs the OneOf-disabled schema profile.

## Schema model

Set `fieldPolicies` at schema construction for native runner pagination,
bulk-ID inputs and opt-in operation cost. Check coordinate declarations and numeric
limits at schema construction. Reject unknown field policy keys, including
nested pagination and bulk-ID options. Check the declared size arguments
against the field's Int arguments and reject competing
pagination and cost multipliers on one field (LLP 0018). Report the coordinate and option path.
Borrow readonly explicit policy declarations and
their nested options by reference. Derive an effective coordinate map for each
new schema graph, retaining the explicit declarations as private, non-enumerable
facts on that map. Never add inherited coordinates to caller declarations or a
published base schema. Extensions and profile imports that rebuild the graph
recompute inheritance from the declarations. The optional `fieldPolicies`
argument to `extendSchema` replaces the declarations for the new graph.
Omitting it preserves the base declarations. Feature variants that preserve the
graph may share its readonly effective map. Check that the map and type
index still belong together before sharing. Recompute from explicit declarations
for structural replacements and reject policies for removed fields, including
`__Type.isOneOf` in a OneOf-disabled profile.

An explicit object declaration always overrides interface policies, even when
it reuses an interface's policy object. Otherwise, multiple interfaces may supply
the same policy object. Distinct objects conflict even when their values are
equal. Execution applies omitted limits without normalizing or freezing caller
policy objects (LLP 0018).

Reuse schema-owned type and coercion metadata by schema identity. The
schema input compiler can retain named input object slots compiled from
schema definitions. It cannot retain a query's variable type nodes
(LLP 0005). Callback input types follow the readonly rules in LLP 0009.

- Name-keyed type map; each type a discriminated union by `kind`.
- Field and argument maps per type, plus arrays in definition order (order
  preserved for declared entries). Empty name indexes share one readonly Map.
- `TypeRef` chains (`named | list | nonNull`) resolved through the schema;
  input and output positions typed separately.
- Possible-type sets and interface implementation sets computed once at build.
  Share the large possible-type membership index with execution. Check the
  first member directly and use array lookup for small or unindexed lists.
  For overlap between two wide unindexed lists, try the first member then
  use a temporary identity set. Release it after the comparison. Keep the
  declared enumeration order independent of the index.
- Schema objects are readonly after build; `extendSchema` returns a new one.
  Borrow readonly SDL, config and builder inputs, including children of
  shallow-frozen containers. Callers must leave inputs, records and indexes
  unchanged. Build fresh indexes where the graph changes. Share finalized
  private built-ins and finalize extended or redeclared entries separately.
  In development, freeze directive location arrays when the parser or
  built-in constructor finishes them. Introspection shares these arrays.
  Leave borrowed location arrays untouched.
  Decided: there is no resolver middleware or mutation hook. Wrapping
  resolvers is possible only through the shim's graphql-js objects (LLP 0011).
- Default schema validation retains its result only on owned graphs. Filtered
  rule checks run separately.
- Plain metadata records, not graphql-js-style classes (`GraphQLSchema`,
  `GraphQLObjectType`, field thunks, `instanceof` guards). The shim wraps the
  schema in those classes (LLP 0011).
- Reserve the first definition for each name, collect duplicate facts and
  resolve pending extensions against those names. Finalize the name indexes in
  place for SDL, config and introspection inputs. There are no graphql-js-style utility helpers (`buildClientSchema`,
  `buildASTSchema`, `typeFromAST`); the shim maps those names onto the
  builders.

Read `source` and `document` only for explicit inspection. Both are optional on
`Schema` and unavailable on builder results. On `SourceSchema` from SDL, config
or introspection, project each view independently on first access. Keep these
properties non-enumerable so a spread cannot materialize a view. A structural
copy has no construction proof. Test graph operations with projection
getters that throw. Build from SDL or config when the caller needs a source.

Use `source` as a representative projection of definitions and extension sites.
Group by owner, preserve extension order for each owner and preserve declared
member order. Unrelated top-level declarations may move. Keep the input
separately when authored order is needed. Use `document` for merged definitions.
Keep explicit roots, duplicate declarations and the original definition and
ordered applications for extended owners, including implicit built-ins and
unresolved targets. Keep this history private to the graph that established
it. Recover ordinary definitions from effective records. Resolve individual definitions and extension groups by owner for shim
metadata (LLP 0011). Avoid parallel definition arrays, global source logs
and document references.

Require exact graph identity to read construction facts. Treat spreads,
proxies and descriptor copies as structural imports. Project the three operation
roots, schema applications, named types and directive signatures into plain
config before assembly. Read only the definition fields of graph records.
Import effective records as definitions, ignoring extension flags, derived
indexes, feature profiles and owner metadata. Borrow readonly type references,
input definitions and literals. Rebuild indexes, OneOf status, policy inheritance
and build errors. Keep extension syntax on authored ASTs. Never transfer
authored groups or validation proof from another schema. Compare reserved records with
the standard definitions. Reconstitute each visible application on a standard
scalar or directive as an extension in order. Check it against the receiving
graph. Treat a nonstandard signature as a declaration. Explicit declarations
in SDL and native type lists remain declarations even when a caller supplies
a built-in record. Preserve the supplied root set across later extensions.

Use the same config construction for imported graphs. A graph supplies its
complete directive list, including an empty list. Authored SDL and config
supply declarations in addition to profile defaults. Reserve each record by
its own name in the type or directive namespace before recognising standard
signatures. Only the first record contributes members or applications. Carry
duplicate diagnostics from an imported graph through later extensions without
replaying the discarded records. Resolve extension targets only from the
graph and the current batch. Finish structural admission and duplicate rejection
before binding the receiving profile. Only retained records participate in
feature checks. Enabling a feature can supply its newly available targets
(LLP 0017).

Admit structural imports and their extensions without running the full validator.
Keep construction checks and build diagnostics intact. Validate the active graph
on explicit validation and by default at HTTP and WebSocket runner startup
(LLP 0016). Propagate failures from malformed records at those boundaries.
Retain the default result on the admitted graph in its first validation order.
Only the builder may supply completed indexes directly. Keep ownership
independent of its private validation proof.

## Builder-owned configuration

Construct runnable native fields and named types through plain internal record
constructors. Builder authenticates opaque products at its public boundary,
consumes each caller field map once, and fills the final type map as it merges
each group of definitions. Do not reindex those types at finalization.
Share field/object construction and graph finalization with SDL; do not lower
builder declarations into source AST and finalize them back into native records.

Use readonly types for builder declarations, literal ASTs, options and config.
Assume callers do not mutate them. Borrow their data without defensive copies,
snapshots, freezing or readonly Map wrappers. Internal constructors complete fresh
native records directly. Runtime authentication rejects copied opaque products;
it does not promise protection against mutation of originals.

Builder construction checks only invariants its types cannot prove: dynamic name
and value bounds, exact loader/ref binding, feature compatibility, interface and
recursive-input constraints where static proof is incomplete, structural default
literal compatibility and policy limits. Preserve only the facts these checks and
later extension need. Typed-definition witnesses must not be erasable through
broader TypeScript annotations.

Mark proven builder schemas internally with a non-enumerable,
registry-backed symbol whose value is the exact schema. Neither runner startup
nor validateSchema routes those schemas through the full schema validator. Native
record origin alone is not a type proof: SDL, introspection JSON, structural AST
and structural native schema inputs retain full validation. Only deliberate
profile variants preserve provenance. Test spreads and replaced records at
public entry points. Keep unresolved extensions in their owner groups.
An invalid descendant of a proven graph may regain proof only after full
validation of a repair. Track that eligibility privately on the invalid graph.
Never transfer it to structural copies. Borrow readonly extension ASTs.

Print native declarations directly, deriving root syntax only for output.
Builder-native schemas have no source or document fields. Retain minimal
native/extension facts for checks and later extension. Shim AST metadata is lazy
and limited to the applied-directive views remaining consumers read; preserve
argument value kinds. Do not construct structural member nodes for graphql-tools
mapSchema or stitching, and do not retain a source document to back metadata.
Stream shim definitions and applied-directive extensions through the same
owner grouping step used for SDL. Preserve application order for cache
policies and keep sites distinct for extension validation. Never infer those groups from foreign
construction state. Preserve an unchanged directive selection by identity.
Carry existing validation across a pure reorder of the same records.
Invalidate validation results when membership changes and drop the groups
of removed directives. Keep explicit definition applications on matching
standard directive signatures when the import supplies extension groups
separately.
Diagnostic or representative output never justifies another construction layer.
Preserve explicit error locations/paths; new builder errors name coordinates.
No standalone scalar/literal value caches or defensive scalar-result copies belong
in construction. Scalar results are assumed immutable.

### Extension validation

Use local checks only on the exact proven base under its current profile.
Compare each eligible edit with a complete build, including chained batches,
unchanged siblings and the base graph. If independence is uncertain, validate
the whole batch once before issuing proof.
Reserve fresh type definitions together, including forward targets. Allow
plain extensions of objects, unions and enums. Check new declaration sites
and their members against the full child graph. Recheck implementation
obligations on the resulting owners, including older fields when adding an
interface. Recompute inheritance from explicit policies and publish current
object identities in all implementation and possible-type indexes. Share
unchanged type records. Existing input types already admit finite values
and cannot refer to fresh types, so only fresh inputs need cycle checks.

Use one full check for a batch that changes a schema or directive, supplies
a directive application at any depth, extends an interface, input or scalar,
touches a reserved type, introduces a conventional root name, redeclares
a type or has an unknown or mismatched target. These checks cover incoming
dependencies such as existing defaults and directive cycles through enum
values. Keep the declaration and extension sites separate for reachability.
Do not maintain a reverse dependency index. Apply eligible type edits directly
to owned SDL graphs only before default validation and only when there are
no build errors, duplicate declarations or pending repairs. Rebuild other
unproved bases from declaration sites. Replay those sites if removing a directive
could invalidate earlier applications or if edits could reorder diagnostics.
Preserve declaration order. Keep ordinary SDL validation on demand. Check native
repairs and structural imports in full before issuing any new native proof.

## Schema pointer

Standalone planning, execution, validation, coercion and lookup APIs accept
structural schemas without a constructor. Admit them at entry and use the same
graph throughout. Rebuild each foreign input at entry. Never retain the
caller record as a lookup key. Resolve a caller-supplied parent by name because it may come
from another graph. Use the shared `schemaForUse` owner identity check at
standalone entry. Pass that graph to internal planning, traversal,
introspection and coercion without rechecking individual fields or records.

Create a stateful pointer from a root operation type or fragment type
condition. Keep a stack of output types for `selectField`, `selectCondition`,
`leave` and `current`.
The validator shares one cursor's current output type and field with its
rules. Cursor stacks are local to a traversal. The immutable schema's
resolved field transitions are reused across traversals, and normal field
lookup checks the query root only for schema meta-fields. Execution applies
the same lookup discipline when compiling concrete selections (LLP 0009).

## SDL parsing

Use the common AST helper for native boolean, null and enum names.
Share only the three fixed literals (LLP 0003).

`parseSchema(source)` reads a nonempty TypeSystemDocument (Spec §3).
`parseSchemaExtension(source)` reads a nonempty TypeSystemExtensionDocument
(Spec §3.1), including definitions alongside extensions. Both return a
`SchemaDocument`. `parseConstValue` reads a complete constant value, including
introspection default values. Variables are rejected directly in every SDL
value position; descriptions, directives and defaults remain const-only.

The SDL parser depends only on AST records and syntax errors. Its own lexer
implements the same names, numbers, ignored characters, Unicode escapes and
block-string normalization as the executable lexer (LLP 0006). Both modules
cross-reference this boundary. Specialization keeps request admission counters,
policy ceilings, spreads, variable values and fragment argument syntax out of
schema parsing. Guard recursive constant lists and objects at the structural
ceiling (LLP 0006). Report a syntax error at the first excess opener.
Read list and non-null type wrappers iteratively. Keep wrapper depth off the
call stack during interface comparison, printing and introspection export.
Build, validate and print nested list defaults with explicit stacks, including
defaults supplied directly through configuration.
Schema validation happens afterwards.

Neither core parser accepts mixed documents or depends on its sibling. The
shim alone combines SDL and executable definitions for its compatibility
`parse()` entry. The verification adapter delegates mixed `document` requests
to the shim, retaining native error and AST checks at its own boundary.

The brace lookahead in Spec §3.3.2 and §3.6–§3.10 belongs to productions
that can have a braced body. A following brace begins that body even when
its contents are invalid. The shim preserves this rule for mixed documents;
scalars, unions and directives may precede executable shorthand. The printer
keeps an explicit query keyword where shorthand would begin an SDL body.

## Schema validation

Collect reserved scalar coordinates from build diagnostics at most once per
validation pass, on demand. Preserve declaration order and the original
build issue when both checks would report the same coordinate.

`validateSchema(schema)` returns the shared empty result for type-checked builder
schemas. For untyped inputs, it returns a readonly array of coordinate-based
`SchemaError` records. A weak cache keyed by owned schema identity holds
the default result, including failures. An optional list of rule names limits
the checks. `schemaValidationRules` lists the accepted names. Filtered runs
consume matching build errors first. Rules for the same argument, implemented
field, input field or directive application share the traversal. Collect
failures by rule and return them deterministically. Keep filtered checks
separate from the default result. Read OneOf status from the finalized input
record. On structural inputs an authored `@oneOf` still applies even if a
replacement record omits the derived flag or sets it to false. Construct
coordinates only for reported failures. Walk omitted default dependencies
on an explicit stack. A chain of short definitions can be arbitrarily deep.
Check transitive implementation against indexed membership. Reuse a parent's
verified ancestry only after checking that the owner lists all of it. Retain
declaration order when reporting missing interfaces.

Reserve definitions for the entire batch before applying extensions. Group
clauses by owner and append to one private draft per owner in clause order.
Check a clause for duplicates independently of its collisions with earlier
members. Retain all authored sites for diagnostics. Append only the first
binding of each new field, input field, enum value or union member to the
effective owner. Report the conflicting name. Finalize each owner once. Seed an extended object’s field index directly
from its existing bindings so the first declaration still wins on invalid
inputs. Extension application owns checks against the
previous definition (Spec §3.3.2, §3.5.6, §3.6.3, §3.7.1, §3.8.1, §3.9.1,
§3.10.2, §3.13.6). Read directive application sites from their owners and
final type relationships from the effective graph. Check directive definition
cycles against original directives and extended types. Check directive
extension cycles against extended directives and types (Spec §3.13 and §3.13.6).
Compute strongly connected components iteratively within each graph. Keep
direct self-use separate from indirect cycles. Report an indirect extension
cycle only when distinct owner and applied directives share a component.
Profile enforcement uses the same directive
sites, checking a directive definition's name first and nested applications
before their owners. Schema validation checks owners before their children.
A default `Query` object counts as an implicit
schema definition for §3.3.2.

An input type admits a finite value when all of its required singular input
object fields do, or, for OneOf, when any choice does (Spec §3.10).
A worklist lets finite choices settle recursive OneOf graphs without
enumerating paths. Default expansion follows only omitted field defaults
and treats explicit null and empty lists as terminating values. Constant
checks apply Spec §3.5 and §3.9–§3.12 to defaults. SDL defines no coercion
implementation for a custom scalar, so validation accepts its literal and
leaves scalar-specific coercion to the implementation.

## Introspection and coordinates

Expose native object metadata as `ObjectType`. Resolve parsed schema coordinates
and point string callers to `parseSchemaCoordinate`. The public
`materializeIntrospection` admits the schema through `schemaForUse` and
projects an `IntrospectionResult` according to `IntrospectionOptions`.
Keep lazy introspection readers and their view types internal.

Within an introspection root, share lazy views by schema member identity.
Bound retained views by the schema records reached, including wrapped types,
even when recursive paths revisit them. Apply deprecation filtering at each
read. The native executor (LLP 0009) creates independent response objects
for each path through those views.

Ordered schema entries drive the returned lists. The types list
and named lookup omit unreferenced built-in scalars. Reconstruction from
introspection carries fields, roots, wrapped types, defaults, and the
built-in metadata the response exposes. Check each imported name against the
GraphQL Name production before placing it in a schema record or lookup.
Import finite `ofType` chains iteratively regardless of depth. Detect cycles
by object identity within each chain so separate references may share a tail.

The [seeded introspection suite](../bench/differential/__tests__/introspection.test.ts)
executes the full introspection query on both SDL and source-free native
schemas with deprecated entries included and excluded. Spec §4 makes built-in
descriptions optional, and its stable
ordering guidance follows source declarations. The comparison ignores the
reference's built-in description prose and synthetic ordering of top-level
types, built-in directives and interface implementations. It preserves
declared field, argument, enum, input field, union member and interface
order. Default literals are compared as GraphQL values. GraphQL.js 17.1
exposes `FRAGMENT_VARIABLE_DEFINITION` in the default `__DirectiveLocation`
enum. The comparison removes that one stock-only member as it is absent
from Spec §4.2.6 and the pinned fragment-arguments proposal uses
`VARIABLE_DEFINITION` (LLP 0017).

A missing coordinate leaf returns null. A missing container or a container of
the wrong kind produces a resolution error. This follows the assertions in
Spec §2.14. The schema pointer retains its stack across unsuccessful field
selections so a caller can always balance entry and leave.


## Unspecified readings

| Schema vector | Reading |
|---|---|
| `typeNameNotBuiltin.1.invalid` | Reject an explicit declaration of a built-in scalar as a conflicting name in Spec §3.3, with built-in scalar definitions implicit under §3.5. |
| `directiveReferencesItselfIndirectly.1.invalid` and `.3.invalid` | Apply the §3.13 prose prohibition on indirect self-reference. Traversal through an argument's input object or enum closes the cycle. |
| `schemaExtensionDefined.1.invalid` | The conventional `Query` type already defines an implicit schema under Spec §3.3.1, so the schema directive extension is valid under §3.3.2. The pinned reference expects an explicit schema definition in this unspecified vector. |

For the 22 syntax-only coordinate vectors in the kit, use the schema
model's entries for resolution. Spec §2.14 leaves the following cases open.

| Coordinate vectors | Reading |
|---|---|
| `unspecified.1`–`.7`, `.14`–`.16` | Implicit execution meta-fields have no schema entries. A missing field leaf yields null, while a missing field container for an argument or a union used as a member container produces a resolution error. |
| `unspecified.8`–`.11` | Introspection types and their enum values and field arguments are present in the schema model and resolve. |
| `unspecified.12`–`.13`, `.17` | Built-in scalars are available to coordinate resolution even when unreferenced. A scalar used as a member container produces a resolution error. |
| `unspecified.18`–`.22` | Implicit built-in directives and their defined arguments resolve. A missing directive argument leaf yields null. |

[Adapter reading tests](../verification/__tests__/unspecified-readings.test.mjs) submit
these vectors separately from the kit's graded verdicts.

## Verification and completion

Require zero failures in kit `schema` (with `schema-extensions`), `introspect`
and `coordinate`. Run the [SDL build scenario](0022-gqqql-verification.guide.md#choosing-scenarios)
and require the spec examples of §3 and §4 to pass.

Find current vector coverage in [the verification reports](../verification/reports/).
The SDL build model and its comparison with the pinned TypeSystem reference
are documented in
[the schema model notes](../packages/schema/tla/README.md).

The published example suite isolates Spec §3.6 example 56 from request
validation to check ordered field collection. The original document fails
validation because its fragment names an undefined type. In Spec §3.12,
example 91 must fail variable usage validation as stated in the surrounding
prose despite the positive example label.
