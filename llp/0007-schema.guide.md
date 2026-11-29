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
- LLP 0017 governs the OneOf-disabled schema profile.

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
The validator shares one cursor's current output type and field with its
rules. Cursor stacks are local to a traversal. The immutable schema's
resolved field transitions are reused across traversals, and normal field
lookup checks the query root only for schema meta-fields. Execution applies
the same lookup discipline when compiling concrete selections (LLP 0009).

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

### Boundary and semantic checks

SDL dispatches directive definitions and extensions before reading their
respective payloads. Their grammar checks still enforce the required
tokens and nonempty extension payload. Schema building keeps the defensive
copy of caller-owned definitions and checks extension targets, kind agreement,
duplicates and feature restrictions. Name lookup and coordinate resolution
keep missing and wrong-kind handling. The cursor keeps cached misses and
empty-stack handling, and schema meta-fields still require the query root.
The meta-field branch already narrows the name to two choices.

Introspection reconstructs applied metadata directives from typed argument
lists once the optional response values are resolved. Missing wrapped or
named types, nested non-null wrappers and optional response metadata still
need boundary checks. Correctness determines these checks.

### SDL build and print round trips

The [seeded SDL suite](../bench/differential/sdl.test.ts) compares builds
and rebuilds across the native, shim and GraphQL.js printers and
builders. It compares the type and directive definitions exposed by
introspection, parses printed defaults as GraphQL values, and checks
applied directives separately. Native and shim printers retain
authored custom applications. GraphQL.js 17.1 `printSchema` retains
the definitions and omits those applications.

Spec §3.3.1 infers conventional operation roots from a complete
implicit SDL schema. The native and shim extension APIs rebuild the
combined SDL and infer a newly added conventional `Mutation` root
when the schema is implicit. GraphQL.js 17.1 keeps the old unset root
when extending an existing schema. All three infer the root when
building the combined SDL and agree on an explicitly declared
extension root. The test checks the API outcomes separately.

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

## Schema-time output lookup trial at scale

One trial built a weak index of the terminal output type for every object
and interface field. It paired that index with an execution change that
binds the current scalar registry's leaf coercer once per primitive array.
The independent timings below used six 310 ms laps per build. Schema
construction starts with prepared SDL, either one entry type or 96 linked
entry types. Allocation is sampled by the Inspector.

| Schema and profile | Baseline builds/s | Trial builds/s | Sampled bytes/build |
|---|---:|---:|---:|
| Small, all off | 6,632 (6,319–6,755) | 6,399 (6,293–6,464) | 293,176 → 302,141 |
| Small, all on | 6,186 (5,723–6,246) | 5,799 (5,666–5,985) | 318,075 → 324,515 |
| 96 entry types, all off | 545 (527–557) | 528 (524–531) | 3,759,027 → 3,832,987 |
| 96 entry types, all on | 550 (519–556) | 528 (525–537) | 3,663,278 → 3,722,939 |

The combined trial moved catalog 144×96 from 108.0 to 115.2 ops/s with
overlapping ranges. Warm 1,000-row property execution went from 4,607 to
5,349 ops/s. Flat 50,000 went from 45.4 to 45.0 ops/s. The combined
result by itself cannot attribute a win to the schema index, since the
two changes affect different parts of the same request.

The output index alone was also measured after the liveness change.
The catalog 144×96 median changed from 106.7 (99.7–115.6) to
109.8 (108.2–110.6) ops/s, and the 768×1 catalog changed from
179.6 (166.5–192.5) to 187.9 (185.3–190.8). The build and direct
pipeline ranges overlapped. Warm flat execution gained 4.0% even
though it reused an already built field plan, so that shift does not
isolate the output lookup. Reject the output index. The separate
leaf-coercion trial belongs to LLP 0009.

The same [schema build workloads](../bench/workload-matrix.mjs) run on
the interpreter baseline and candidate. Build both checkouts and use
separate Node processes in ABBA order.

```sh
GQQQL_MEASURE_MS=310 pnpm --filter ./bench run bench:measure schema-build schema-build.json
GQQQL_PROFILE_MS=300 pnpm --filter ./bench run bench:profile schema-build schema-allocation.json
```

## Wide abstract membership

Schema construction indexes possible-object lists of at least 32
members for membership checks. The ordered lists still supply
introspection and type enumeration. Fragment validation probes the
smaller list when an index exists for the larger one. Schemas without an
index and smaller lists retain their existing membership behavior. An
empty type cannot overlap even itself for fragment validation.

The [wide schema fixture](../bench/schema-precompute-workloads.mjs) uses
135 authored types. Each interface has 65 possible types and they share
the last one. It measures validation and a fresh parse-to-bytes request
against a reused schema. Cold build uses the same prepared SDL.

| Profile | Request ops/s | Cold builds/s | Sampled bytes/build |
|---|---:|---:|---:|
| All off | 3,240 → 3,386 | 1,110 → 1,094 | 1,862,171 → 1,881,534 |
| All on | 3,237 → 3,424 | 1,113 → 1,088 | 1,825,665 → 1,841,210 |

Performance decided to keep the index. The observed request ranges
separated across six 270 ms laps per build. On this fixture the added
build cost is smaller than the time saved by about one or two requests.
The extra allocation was about 1%. The index follows abstract membership
and is independent of optional features.

### Resolved input reference trials

The first input trial indexed schema-owned type references for arguments,
directives and nested input fields. The 135-type directive pipeline gained
5.6% all off and 4.2% all on. The 15-type pipeline gained 5.9% and 4.8%.
In the 135-type build, all-off throughput changed from 1,110 to 1,095
builds/s and sampled allocation from 1,862,171 to 1,904,318 bytes/build.
The all-on results were 1,113 → 1,089 builds/s and
1,825,665 → 1,870,782 bytes/build. The off profile did not index the
references of disabled directives.

The first trial used a global weak map keyed by type reference whose
value held the schema type map. Shared built-in references may outlive
the schemas that use them and keep that type map reachable. The follow-up
owned the index by schema type-map identity. Shared references then
cannot retain a discarded schema, and schema extensions get separate
indexes. It used six 300 ms laps per build against the interpreter with
wide membership indexing.

| Scale profile | Request ops/s | Cold builds/s | Sampled bytes/build |
|---|---:|---:|---:|
| All off | 1,586 (1,467–1,712) → 1,597 (1,392–1,781) | 939 → 921 | 1,890,218 → 1,917,912 |
| All on | 1,532 (1,428–1,658) → 1,549 (1,339–1,711) | 931 → 924 | 1,858,826 → 1,895,182 |

Keep name-based input resolution. The schema-owned variant improved
validation-only medians by 4.7–6.9%, with overlapping ranges. The
whole-pipeline gain shrank to 0.7–1.2% and the build still allocated
more. Correctness eliminated the first ownership model. Performance
decided against paying for the follow-up index.

## Verification and completion

Kit `schema` (with `schema-extensions`), `introspect` and `coordinate` with zero
failures; a gqqql spec for SDL-to-schema building (LLP 0012); spec examples of
§3 and §4 pass.

The pinned kit passed all 2,847 parse vectors, 501 schema vectors,
210 coordinate vectors, and 71 introspection vectors. The kit marks four
schema vectors unspecified. The SDL build model and its direct comparison with
the pinned TypeSystem reference are documented in
[the schema model notes](../packages/schema/tla/README.md).

The published example suite isolates Spec §3.6 example 56 from request
validation to check ordered field collection. The original document fails
validation because its fragment names an undefined type. In Spec §3.12,
example 91 must fail variable usage validation as stated in the surrounding
prose despite the positive example label.
