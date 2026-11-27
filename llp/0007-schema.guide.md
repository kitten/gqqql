# LLP 0007: Schema parser and schema

**Type:** Guide\
**Status:** Draft\
**Systems:** SchemaParser, Schema, Introspection\
**Related:** LLP 0003, LLP 0004, LLP 0006, LLP 0008, LLP 0012

## Intent and status

Draft. Deliver `@gqqql/schema-parser` and `@gqqql/schema`: type system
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

## Verification and completion

Kit `schema` (with `schema-extensions`), `introspect` and `coordinate` with zero
failures; a gqqql spec for SDL-to-schema building (LLP 0012); spec examples of
§3 and §4 pass.
