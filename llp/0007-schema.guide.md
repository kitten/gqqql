# LLP 0007: Schema parser and schema

**Type:** Guide\
**Status:** Active\
**Systems:** SchemaParser, Schema, Introspection\
**Related:** LLP 0003, LLP 0004, LLP 0006, LLP 0008, LLP 0012

## Intent and status

This plan governs `@gqqql/schema-parser` and `@gqqql/schema`: type system
documents, the schema model, schema validation, introspection data, schema
pointer, coordinate resolution and schema printing (Spec §3, §4, §2.14).
Inputs: graphql-query-rs's schema model and `SchemaReference`
([graphql-query notes](../docs/support/references/graphql-query.md)).

## Scope

- Type system and type system extension documents (Spec §3, §3.1, Appendix C.4),
  reusing the query parser's value, type and directive productions.
- Schema, root operation types (Spec §3.3), scalars incl. built-ins and
  `@specifiedBy` (§3.5, §3.13.4), objects, interfaces, unions, enums, input
  objects and OneOf (§3.6–§3.10.1), wrapping types (§3.4.1, §3.11, §3.12),
  directives incl. directive extensions (§3.13, §3.13.6), deprecation (§3.6.2,
  §3.13.3).
- Every type validation rule of Spec §3, as an independent rule.
- Introspection types and data (Spec §4).
- Builders from SDL AST, programmatic config and introspection results.

## Schema model

- Name-keyed type map; each type a discriminated union by `kind`.
- Field and argument maps per type, plus arrays in definition order (order
  preserved everywhere; RFC #1063 room).
- `TypeRef` chains (`named | list | nonNull`) resolved through the schema;
  input and output positions typed separately.
- Possible-type sets and interface implementation sets computed once at build.
- Schema objects are immutable after build; `extendSchema` returns a new one.
  Decided: there is no resolver middleware or mutation hook. Wrapping
  resolvers is possible only through the shim's graphql-js objects (LLP 0011).
- Schema validation (Spec §3) runs once per schema and its result is kept
  with the schema, never per request.
- Plain metadata records, not graphql-js-style classes (`GraphQLSchema`,
  `GraphQLObjectType`, field thunks, `instanceof` guards). The shim wraps the
  schema in those classes (LLP 0011).
- Builders: from SDL through placeholders then finalizers (graphql-query-rs
  `sdl/`), from programmatic config, and from introspection results. There
  are no graphql-js-style utility helpers (`buildClientSchema`,
  `buildASTSchema`, `typeFromAST`); the shim maps those names onto the
  builders.

## Schema pointer

A stateful pointer created from a root operation type or fragment type
condition, with `selectField`, `selectCondition`, `leave` and `current`,
keeping a stack of output types, after graphql-query-rs's `SchemaReference`.
Validation and execution planning use it; there is no shared type-info object
that every rule queries.

## SDL parsing

`parseSchema(source)` reads a nonempty TypeSystemDocument (Spec §3).
`parseSchemaExtension(source)` reads a nonempty TypeSystemExtensionDocument
(Spec §3.1), including definitions alongside extensions. Both return the AST's
`SchemaDocument`. `parseDocument(source)` reads the combined grammar
(Spec §2.3, Appendix C.4) and returns a `Document` with executable and
type-system definitions in source order. The kit's `typeSystem`,
`typeSystemExtension` and `document` requests map to these three functions.

The SDL parser uses the query parser's internal grammar productions in a
single parse session. Correctness decided this reuse so descriptions,
constant values and directives, type references, and syntax errors follow
the same lexical rules in all three entry points. Schema validation happens
after parsing.

The brace lookahead in Spec §3.3.2 and §3.6–§3.10 belongs to productions
that can have a braced body. A following brace begins that body, even if
its contents are invalid. Scalars, unions and directives have no braced
body and can precede query shorthand in a combined document. The printer
keeps an explicit query keyword where a shorthand would begin an SDL body.

## Schema validation

`validateSchema(schema)` returns a frozen array of coordinate-based
`SchemaError` records. A weak cache keyed by immutable schema identity holds
the default result, including failures. An optional list of rule names limits
the checks. `schemaValidationRules` lists the accepted names. Filtered runs
consume matching build errors, execute the selected checks independently,
and leave the default cache untouched.

Correctness decided that extension application owns checks against the
previous definition (Spec §3.3.2, §3.5.6, §3.6.3, §3.7.1, §3.8.1, §3.9.1,
§3.10.2, §3.13.6). Validation also reads the source document for directive
application sites and the merged schema for final type relationships.
Directive definition cycles and directive extension cycles have separate
checks (Spec §3.13 and §3.13.6). A default `Query` object counts as an implicit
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

A missing coordinate leaf returns null. A missing container or a container of
the wrong kind produces a resolution error. This follows the assertions in
Spec §2.14. The schema pointer retains its stack across unsuccessful field
selections so a caller can always balance entry and leave.

## Verification and completion

Kit `schema` (with `schema-extensions`), `introspect` and `coordinate` with zero
failures; a gqqql spec for SDL-to-schema building (LLP 0012); spec examples of
§3 and §4 pass.

The pinned kit passed all 2,847 parse vectors, 501 schema vectors,
210 coordinate vectors, and 71 introspection vectors. The kit marks four
schema vectors unspecified. The SDL build model and its direct comparison with
the pinned TypeSystem reference are documented in
[the schema model notes](../packages/schema/tla/README.md).
