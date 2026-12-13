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
bulk-ID inputs and opt-in operation cost. Validate and freeze these
coordinate declarations with the schema (LLP 0018).

Reuse schema-owned type and coercion metadata by schema identity. The
schema input compiler can retain named input object slots compiled from
schema definitions. It cannot retain a query's variable type nodes
(LLP 0005). Callback input types follow the readonly rules in LLP 0009.

- Name-keyed type map; each type a discriminated union by `kind`.
- Field and argument maps per type, plus arrays in definition order (order
  preserved for declared entries). Empty name indexes share one frozen map view.
- `TypeRef` chains (`named | list | nonNull`) resolved through the schema;
  input and output positions typed separately.
- Possible-type sets and interface implementation sets computed once at build.
- Schema objects are immutable after build; `extendSchema` returns a new one.
  Copy caller-owned SDL deeply, including children of frozen containers. The
  normalized document reuses frozen source subtrees when applying extensions.
  Finalized built-in metadata shares deeply frozen copies keyed only by private
  original definitions. Extended or caller-defined entries are finalized separately;
  type, directive and possible-type indexes remain local to each schema.
  Decided: there is no resolver middleware or mutation hook. Wrapping
  resolvers is possible only through the shim's graphql-js objects (LLP 0011).
- Default schema validation caches its result by schema identity. Filtered
  rule checks run separately.
- Plain metadata records, not graphql-js-style classes (`GraphQLSchema`,
  `GraphQLObjectType`, field thunks, `instanceof` guards). The shim wraps the
  schema in those classes (LLP 0011).
- Builders: from SDL through placeholders then finalizers, from programmatic config, and from introspection results. There
  are no graphql-js-style utility helpers (`buildClientSchema`,
  `buildASTSchema`, `typeFromAST`); the shim maps those names onto the
  builders.

## Builder-owned configuration

`schema/internal.profileSchemaFromOwnedTypes` accepts explicit root slots and
owned non-extension type definitions. Build native roots and their source
RootOperation nodes together. Reject schema definitions, directive definitions
and extensions on this narrow entry; general SDL/config construction retains
those grammar forms and their validation rules.

Freeze owned AST records deeply in place and pass prepared type indexes to the
same native finalizer used by SDL. Preserve source definitions, uniqueness and
reserved-name diagnostics, profile enforcement and full schema validation.
Enforce nested profile directives before discarding duplicate definitions.
Never infer ownership from frozen containers or put native indexes on source
AST records.

The code-first builder constructs its nodes directly and copies foreign default
literals before this transfer (LLP 0019). Public SDL/config construction continues
to copy caller-owned ASTs deeply. Reject extensions on the owned path; extend the
finished immutable schema through the ordinary extension API instead. Use one
recursive ownership walker: public copy mode copies all children, private reuse
mode may retain frozen owned subtrees, and transfer mode traverses even frozen
containers before freezing them in place.

## Schema pointer

A stateful pointer created from a root operation type or fragment type
condition, with `selectField`, `selectCondition`, `leave` and `current`,
keeping a stack of output types.
The validator shares one cursor's current output type and field with its
rules. Cursor stacks are local to a traversal. The immutable schema's
resolved field transitions are reused across traversals, and normal field
lookup checks the query root only for schema meta-fields. Execution applies
the same lookup discipline when compiling concrete selections (LLP 0009).

## SDL parsing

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
syntax ceilings, spreads, variable values, literal-position replay and fragment
argument retries out of schema parsing. Schema validation happens afterwards.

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

`validateSchema(schema)` returns a frozen array of coordinate-based
`SchemaError` records. A weak cache keyed by immutable schema identity holds
the default result, including failures. An optional list of rule names limits
the checks. `schemaValidationRules` lists the accepted names. Filtered runs
consume matching build errors first. Rules for the same argument, implemented
field or directive application share the traversal, collect failures by rule,
and return them in the published rule order. Filtered checks leave the
default cache untouched. Each input-field rule visits fields
in definition order and constructs coordinates when it reports errors. The
OneOf field rules select input objects marked with `@oneOf` before visiting
their fields.

Correctness decided that extension application owns checks against the
previous definition (Spec §3.3.2, §3.5.6, §3.6.3, §3.7.1, §3.8.1, §3.9.1,
§3.10.2, §3.13.6). Validation also reads the source document for directive
application sites and the merged schema for final type relationships.
Directive definition cycles and directive extension cycles have separate
checks (Spec §3.13 and §3.13.6). Profile enforcement uses the same directive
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

The schema model supplies lazy field views for introspection. The adapter
uses the native executor (LLP 0009) to resolve introspection queries through
those views. Ordered schema entries drive the returned lists. The types list
and named lookup omit unreferenced built-in scalars. Reconstruction from
introspection carries fields, roots, wrapped types, defaults, and the
built-in metadata the response exposes.

The [seeded introspection suite](../bench/differential/introspection.test.ts)
executes the full introspection query with deprecated entries included and
excluded. Spec §4 makes built-in descriptions optional, and its stable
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

[Adapter reading tests](../verification/unspecified-readings.test.mjs) submit
these vectors separately from the kit's graded verdicts.

## Verification and completion

Kit `schema` (with `schema-extensions`), `introspect` and `coordinate` with zero
failures; a gqqql spec for SDL-to-schema building (LLP 0012); spec examples of
§3 and §4 pass.

Find current vector coverage in [the verification reports](../verification/reports/).
The SDL build model and its comparison with the pinned TypeSystem reference
are documented in
[the schema model notes](../packages/schema/tla/README.md).

The published example suite isolates Spec §3.6 example 56 from request
validation to check ordered field collection. The original document fails
validation because its fragment names an undefined type. In Spec §3.12,
example 91 must fail variable usage validation as stated in the surrounding
prose despite the positive example label.
