# graphql-query (graphql-query-rs)

Source: https://github.com/StellateHQ/graphql-query, read at `842f47a`
(2026-03-22). Rust crate `graphql-query@1.0.1`, MIT. Originally authored by
Phil Pluckthun. Role for gqqql: structures and principles for AST, schema,
schema pointer, visitor composition and validation; general module layout.

## Scope of the crate

From [README.md](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/README.md): a fast, ergonomic query-language toolkit for
intermediary layers. It parses, prints, validates (schema-less rules), visits
and folds executable documents; it reads a schema from introspection JSON or
SDL as a **client schema** (type information only, never executable). It does
not execute. Benchmarks in the README are on an M1 (parse ~2.9 µs vs
graphql-parser ~25 µs, apollo-parser ~36 µs for its fixture).

## Module map

| Module | Files | Contents |
|---|---|---|
| `ast` | [ast/ast.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/ast.rs), [lexer.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/lexer.rs) (logos), [parser.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/parser.rs), [printer.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/printer.rs), [ast_kind.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/ast_kind.rs), [ast_util.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/ast_util.rs) | `ASTContext` (bump arena), node structs, `ParseNode`/`PrintNode` traits |
| `schema` | [schema.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/schema.rs), [schema_reference.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/schema_reference.rs), [build_client_schema.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/build_client_schema.rs), [introspection.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/introspection.rs), [sdl/](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/sdl) | `Schema`, type structs, `TypeRef`, `SchemaReference` pointer, introspection and SDL builders |
| `validate` | [validate/mod.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/mod.rs), [context.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/context.rs), [rules/](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/rules) | `ValidationRule`, `ValidationContext`, `DefaultRules` |
| `visit` | [visitor.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/visitor.rs), [compose.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/compose.rs), [folder.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/folder.rs), [folder_simple.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/folder_simple.rs), [path.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/path.rs) | `Visitor` with `VisitFlow`, `ComposedVisitor`, `Folder`, `Path` |
| `json` | [json/](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/json) | value conversion to/from `serde_json` |

## Principles to carry into TypeScript

1. **One context owns a document's lifetime.** `ASTContext` holds a bump arena;
   every node and string slice borrows from it. In TS there is no arena, but the
   principle maps to: one parse produces one immutable tree; nodes are plain,
   monomorphic objects created once; derived data (fragment maps, directive
   maps, field plans) is cached per document, never recomputed per request.
2. **Schema is type metadata keyed by name, with references by name.**
   `Schema { query_type, mutation_type, subscription_type, types: HashMap<&str, &SchemaType> }`;
   `SchemaField { name, arguments: HashMap, output_type: &TypeRef }`;
   `TypeRef = Type(&str) | ListType(&TypeRef) | NonNullType(&TypeRef)`
   resolved lazily through `TypeRef::of_type(schema)`. Separate enums for
   `SchemaType`, `OutputType`, `InputType` make illegal positions
   unrepresentable. Traits `SchemaFields`, `SchemaInterfaces`,
   `SchemaPossibleTypes`, `SchemaSuperType` give one subtyping entry point
   (`Schema::is_sub_type`).
   TS translation: discriminated unions with a `kind` field; `Map<string, …>`
   per type for fields/args; possible-type sets precomputed at build.
3. **Schema pointer (`SchemaReference`).** A stateful traverser that follows
   a document walk: `from_schema(schema, OperationKind)`, `from_fragment`,
   `select_field(name)`, `select_condition(type)`, `leave_type()`, with an
   `output_stack` (capacity 32) and a `pointer: OutputType`. Validation and
   execution planning both use it instead of a graphql-js-style `TypeInfo`
   object that every rule queries. This is the "schema pointer" the brief means.
4. **Visitors return control flow.** `VisitFlow = Next | Break | Skip`
   ([visitor.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/visitor.rs)); `VisitInfo { path }`.
5. **Rules compose into one pass.** `ComposedVisitor<A, B>` runs two visitors in
   lock-step and tracks each one's `Skip`/`Break` separately (`skip_a`,
   `skip_b`, `depth`), so a rule that skips a subtree does not stop the others.
   `DefaultRules` is a type-level tree of `ComposedVisitor`s
   ([validate/rules/mod.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/rules/mod.rs)). Each rule is
   independent state created with `DefaultIn` (`default_in(arena)`); rules hold
   no external state. Example: [no_fragment_cycles.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/rules/no_fragment_cycles.rs)
   skips operations, records spread edges per fragment and detects cycles in
   `leave_document`.
6. **Errors collect in a context, not via exceptions.** `ValidationContext`
   accumulates errors ([context.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/context.rs)).
7. **Folder for transforms.** `Folder` rebuilds a document, with optional
   by-operation traversal that pulls in used fragments
   ([folder.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/visit/folder.rs)).
8. **SDL builds through placeholders then finalizers.**
   [sdl/parse_ast.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/sdl/parse_ast.rs) produces placeholder types;
   [sdl/finalizers.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/schema/sdl/finalizers.rs) converts to schema types
   (`convert_to_schema_field`, `map_input_type`, `map_output_type`). The SDL path
   has its own lexer/parser, separate from the query parser.

9. **AST nodes are lean and uniform**
   ([ast/ast.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/ast/ast.rs)).
   Names are `&str`, not wrapper nodes (`Field { alias: Option<&str>, name: &str, arguments, directives, selection_set }`).
   Child lists are always present and empty when absent (`Arguments::is_empty`,
   `SelectionSet::is_empty`). Selections and definitions are enums. `Document`
   carries a `size_hint` for printing, and nodes carry no location objects.
   TS translation for gqqql: numeric kind tags, string names, shared frozen
   empty arrays, no positions on nodes (Q38: only the parser tracks offsets,
   for its own errors).
10. **Errors are data.** `ValidationContext { arena, errors }` collects
    messages; rules never throw.

These principles, not graphql-js's shapes, govern gqqql's internals
(requirements, "graphql-query-rs principles, not graphql-js shapes").

## Gaps relative to gqqql's goal

- Only schema-less validation rules are implemented (9 rules listed in
  [validate/mod.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/mod.rs)); the comment in
  [rules/mod.rs](https://github.com/StellateHQ/graphql-query/blob/842f47a82935487a75186a2ad8272b4e082a7c1f/src/validate/rules/mod.rs) notes missing schemaless rules for
  defer/stream labels. Schema-aware rules (§5.3–§5.8) must be written for gqqql.
- No execution, no schema validation (§3 rules), no extensions handling (UNVERIFIED
  beyond the files read), references October 2021 spec links.

## Package mapping (see LLP 0003)

`ast` → `ast`, `query-parser`, `printer`; `visit` → `visitor`;
`schema` + `schema_reference` → `schema`; `schema/sdl` → `schema-parser`;
`schema/introspection` + `build_client_schema` → `schema` (`fromIntrospection`);
`validate` → `validation`; `json` → `values`.
