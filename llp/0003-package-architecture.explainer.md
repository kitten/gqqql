# LLP 0003: Package architecture

**Type:** Explainer\
**Status:** Active\
**Systems:** Packages, API\
**Related:** LLP 0000, LLP 0001, LLP 0006, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0011, LLP 0014, LLP 0015, LLP 0016

## Packages

Scope `@gqqql/` is a placeholder; final names are a later-phase decision
([requirements](./0001-project-setup.guide.md#later-phase)).

| Package | Owns | Spec |
|---|---|---|
| `@gqqql/ast` | gqqql AST node types (graphql-query-rs principles, see [AST shape](#ast-shape)), numeric kind tags, operation kinds, node guards. No runtime dependencies. | §2, §3 (node shapes) |
| `@gqqql/errors` | Plain error records (message, a source offset for parser errors only, path, schema coordinate, extensions) collected in contexts and returned as data; conversion to the response error shape. No `Error` subclass; `GraphQLError` exists only in the shim. | §7.1.6 |
| `@gqqql/query-parser` | Lexer and parser for executable documents, values and types; schema coordinate parsing. | §2, §2.14, Appendix C |
| `@gqqql/schema-parser` | Parser for type system and type system extension documents. | §3, §3.1, Appendix C |
| `@gqqql/printer` | Printing executable and type system ASTs; string and block string printing. | §2.10.4 |
| `@gqqql/visitor` | Control-flow visitors (`Next`/`Skip`/`Break`, no replacement returns), composed visitors, folders for transforms, paths (graphql-query-rs `visit`). | — |
| `@gqqql/schema` | Schema model, builders (SDL AST, config, introspection result), schema validation, introspection data, schema pointer, coordinate resolution, schema printing. | §3, §4, §2.14 |
| `@gqqql/validation` | Every validation rule, composed into one traversal. | §5 |
| `@gqqql/values` | Input coercion, variable and argument coercion, leaf result coercion, AST value conversion. | §3.5, §3.9–§3.12, §6.1.2, §6.4.1, §6.4.3 |
| `@gqqql/execution` | Request execution: operation selection, plans, breadth-first executor, mutations, subscriptions, error handling, result types and incremental payload types. | §6, §7, RFC #1110 |
| `@gqqql/runner` | gqqql's Fetch API runner, with a Node HTTP adapter, parse and validation caches, phase timings, opt-in incremental delivery, SSE subscriptions, HTTP status mapping, ordered JSON serialization and incremental framing (LLP 0016). | HTTP §3–§5 |
| `@gqqql/runtime` | Host facade for binding one feature profile across the phases and transports (LLP 0017). | — |
| `@gqqql/graphql-js` | Compatibility layer for libraries that expect graphql-js, of lower priority than the runner. The only package with graphql-js shapes, exposed only where consumers need them (LLP 0011). | — |

Native result types live in execution. The runner owns the transport
encoders and exposes them through its response subpath for custom hosts.
This retains dependency direction without a separate response package.
Tie-breaker: API ownership and dependency scope.

Private workspace packages: `verification` (graphql-tla adapter and TLA+
runner, LLP 0012) and `bench` (LLP 0013). There is no engine package: caches
belong to the runner or the host (decided; tie-breaker performance, with no
orchestration layer on the hot path).

Internal shapes follow graphql-query-rs, not graphql-js (LLP 0000). It is
vital that gqqql takes graphql-query-rs's principles to heart for
performance, rather than graphql-js's abstractions. No package except
`@gqqql/graphql-js` defines or accepts graphql-js shapes or utilities
(`DocumentNode` with `NameNode`s and `Location`s, `TypeInfo`,
`GraphQLSchema` classes, `GraphQLError`, `GraphQLResolveInfo`,
`buildClientSchema`, `getOperationAST`, `valueFromAST` and similar). Table:
[requirements](./0000-boundaries.explainer.md#internal-shapes-follow-graphql-query-rs).

## Dependency graph

```mermaid
graph BT
  errors --> ast
  query-parser --> ast
  query-parser --> errors
  schema-parser --> query-parser
  printer --> ast
  visitor --> ast
  schema --> schema-parser
  schema --> printer
  schema --> visitor
  values --> schema
  validation --> schema
  validation --> values
  execution --> values
  execution --> validation
  execution --> errors
  runtime --> runner
  runtime --> execution
  runtime --> validation
  runtime --> schema
  runtime --> schema-parser
  runtime --> query-parser
  runtime --> ast
  runtime --> errors
  runner --> execution
  runner --> query-parser
  runner --> schema
  runner --> validation
  runner --> ast
  runner --> errors
  graphql-js --> execution
  graphql-js --> printer
```

Arrows point from a package to what it depends on. Layers, lowest first:
`ast`; `errors`; `query-parser`, `printer`, `visitor`; `schema-parser`;
`schema`; `values`; `validation`; `execution`; `runner`,
`graphql-js`; `runtime`. A package depends only on lower layers; `scripts/check-graph.mjs`
enforces this. `execution` depends on `validation` only for the optional
validate-before-execute step of Spec §6.1.1; callers may pass pre-validated
documents.

## Why this split

Tie-breakers: correctness and performance (LLP 0000). Neither decides the
package boundaries directly; they come from the two structural inputs below
and from keeping each spec chapter's implementation testable alone, which
serves correctness.

### Against envelop

envelop inspired the package structure only: a contract package with no
dependency on graphql (`@envelop/types`), a small core, and many
single-purpose packages ([envelop notes](../docs/support/references/envelop.md)).
Envelop is not a runtime concern for gqqql. Outside package structure it
matters only for shim compatibility, because yoga runs on it.

- `@gqqql/ast` plays the contract role: types and kind tags only, so every other
  package and third-party tool can depend on it without pulling in a parser.
- Parse, validate and execute are separate packages, each a plain function.
- There is no engine package, no hooks and no orchestration. Caches (parse,
  validation, plans) live in gqqql's runner (LLP 0016) or in the host, above
  the pure functions.
- The shim is one more package, not a mode of the core. Envelop's `useEngine`
  and its plugins see graphql-js shapes, so yoga uses the shim (LLP 0011).

#### Envelop units mapped to gqqql packages

The split matches envelop where envelop has a phase function (parse,
validate, execute, subscribe): each is one gqqql package and one plain
function. Where envelop has orchestration, context or per-request state,
gqqql deliberately has nothing; those concerns belong to the runner, the
host, or the shim's compatibility surface. Evidence:
[envelop notes](../docs/support/references/envelop.md#unit-mapping).

| envelop unit | gqqql | Decision |
|---|---|---|
| `@envelop/types` (contracts, no graphql dependency) | `@gqqql/ast` (AST types, kind tags); each phase package exports its own signature types | No separate types package |
| `@envelop/core` orchestrator, `envelop()` | None | No engine, hooks or orchestration |
| `useEngine` seam | `@gqqql/runtime` | Host facade for binding one feature profile across the phases and transports (LLP 0017). | — |
| `@gqqql/graphql-js` functions | Shim compatibility only |
| `onParse` / `afterParse` | `@gqqql/query-parser` `parse` | Phase function |
| `onValidate` / `afterValidate` | `@gqqql/validation` `validate(schema, doc, { rules })` | Phase function |
| `onContextBuilding` / `contextFactory` | Runner option; otherwise the host. `context` is an opaque `execute` argument | No context package |
| `onExecute` / `onExecuteDone` | `@gqqql/execution` `execute`, `executeIncrementally` | Phase function; envelop's result contract is met by the shim |
| `onSubscribe*` | `@gqqql/execution` `subscribe` | Phase function |
| `onSchemaChange`, `useSchema` | `@gqqql/schema` (immutable) | Resolver wrapping only through the shim's graphql-js objects; no `execute` middleware |
| `useMaskedErrors`, `usePayloadFormatter`, `useErrorHandler` | `@gqqql/errors`, `@gqqql/runner/response` | Policy is the runner's or the host's; envelop plugins work through the shim |
| `@envelop/instrumentation` | Runner phase callbacks; hosts wrap phase calls | Phase level only, no per-field hook |
| `parser-cache`, `validation-cache` | Runner caches; `plan()` is cacheable | In the runner, not a package |
| `graphql-jit` plugin | Evaluated in LLP 0014 | Experiment rejected |
| `usePersistedOperations`, `useAPQ` | Later opt-in slot (LLP 0015) | In the runner and other hosts over pre-parsed, pre-validated entry points (Q31) |
| `@envelop/testing` | None; private test helpers only | No public testing package |

### Against graphql-query-rs

graphql-query-rs has modules `ast` (lexer, parser, printer), `schema`
(model, schema reference, introspection and SDL builders), `validate`
(context, rules), `visit` (visitor, composed visitor, folder, path) and `json`
([graphql-query notes](../docs/support/references/graphql-query.md#package-mapping-see-llp-0003)).

- `ast` splits into `ast`, `query-parser` and `printer`, because TS packages
  are the unit of reuse and many consumers need AST types or printing without
  parsing.
- `schema/sdl` becomes `schema-parser`: the brief names it, and the crate
  already keeps SDL parsing separate from the query parser.
- `schema` keeps the model, the schema reference (schema pointer) and the
  builders together, as the crate does; gqqql adds schema validation (§3) and
  introspection (§4), which a full implementation needs.
- `validate` becomes `validation`, `visit` becomes `visitor`, `json` becomes
  part of `values`.
- `values` and `execution` have no counterpart in the crate,
  which does not execute; they follow the spec's chapter boundaries (§6, §7)
  and graphql-breadth-js's executor structure.

## Public API sketch

Signatures are indicative; each plan LLP owns its package's final API.

```ts
// @gqqql/query-parser
parse(source: string, options?: { experimental?: { fragmentArguments?: boolean } }): Document;
parseValue(source: string): Value;
parseConstValue(source: string): ConstValue;
parseType(source: string): TypeRef;
parseSchemaCoordinate(source: string): SchemaCoordinate;

// @gqqql/schema-parser
parseSchema(source: string, options?): TypeSystemDocument;      // §3 TypeSystemDocument
parseSchemaExtension(source: string, options?): TypeSystemExtensionDocument;

// @gqqql/visitor
visit(root: Node, visitor: Visitor): void;                    // enter/leave return Next | Skip | Break only
compose(...visitors: Visitor[]): Visitor;                     // per-visitor skip/break (ComposedVisitor)
fold(document: Document, folder: Folder): Document;           // transforms build a new tree (Folder)

// @gqqql/schema
schemaFromSDL(document: TypeSystemDocument, options?): Schema;   // placeholders then finalizers (graphql-query-rs sdl/)
schemaFromConfig(config: SchemaConfig): Schema;
schemaFromIntrospection(result: IntrospectionResult): Schema;
extendSchema(schema: Schema, document: TypeSystemExtensionDocument): Schema;
validateSchema(schema: Schema, rules?: SchemaRule[]): readonly ErrorRecord[];
createSchemaPointer(schema: Schema, root: OperationKind | string): SchemaPointer;   // selectField, selectCondition, leave, current
resolveCoordinate(schema: Schema, coordinate: SchemaCoordinateNode): Resolved | null;
printSchema(schema: Schema): string;

// @gqqql/validation
validate(schema: Schema, document: Document, options?: { rules?: Rule[]; maxErrors?: number }): readonly ErrorRecord[];
specifiedRules: readonly Rule[];

// @gqqql/values
coerceVariableValues(schema, operation, inputs): Result<VariableValues, ErrorRecord[]>;   // Spec CoerceVariableValues
coerceArgumentValues(field, node, variables): Result<ArgumentValues, ErrorRecord[]>;   // Spec CoerceArgumentValues
coerceInput(value, type): Result<unknown, ErrorRecord[]>;

// @gqqql/execution
execute(request: Request): PromiseOrValue<ExecutionResult>;     // Request: schema, document, operationName, variables, context, root; result per Spec §7.1
executeIncrementally(request: Request): PromiseOrValue<ExecutionResult | AsyncIterable<IncrementalPayload>>;   // experimental
subscribe(request: Request): PromiseOrValue<AsyncIterable<ExecutionResult> | ExecutionResult>;
plan(schema, document, operationName?): OperationPlan;                                                          // cacheable

// @gqqql/runner/response
serialize(result): string;                                       // §7.2, ordered maps
httpStatus(outcome: ExecutionResult | RequestError): number;     // HTTP §5.4: 200, 294, 400/422/... by request-error cause
mediaType(accept?: string): 'application/graphql-response+json' | 'application/json' | null;   // HTTP §5.1
encodeMultipart(payloads, boundary?): AsyncIterable<Uint8Array>;
encodeEventStream(payloads): AsyncIterable<Uint8Array>;
```

## AST shape

Decided: the AST follows graphql-query-rs's `ast` module, not graphql-js
([graphql-query notes](../docs/support/references/graphql-query.md#principles-to-carry-into-typescript)):

- One parse produces one immutable tree of plain, monomorphic objects. Each
  node kind has one object shape, created once with all fields.
- Kinds are small numeric tags; there is no string `Kind` enum.
- Names, aliases and type names are plain strings, not `NameNode` wrappers.
  Selections, arguments, directives and variable definitions are always
  present, using shared frozen empty arrays.
- Nodes carry no positions (decided 2026-11-27, Q38). Positions matter only
  to the parser, which keeps its offset in its own state and records it on a
  syntax error; line and column are computed from the source only when that
  error is reported. There are no `Location`, `Token` or `Source` objects.
- Derived per-document data (fragment map, directive maps, plans) is cached
  beside the document in a `WeakMap`, never written onto nodes.

Tie-breaker: performance. The shim offers lazy look-alike views of the AST
only where a consumer reads documents, and a full `DocumentNode` converter as
a separate opt-in export (LLP 0011). Any conversion cost is measured as an
LLP 0013 workload.

## Error records

Decided: errors inside gqqql are plain records (message; a source offset
for parser errors only; path; the schema coordinate (Spec §2.14) of the
element involved, where there is one; extensions; and the cause for a thrown
resolver error). They are
collected in a context and returned as data, after graphql-query-rs's
`ValidationContext`. A parser error's line and column, and message details,
are computed when an error is reported (LLP 0000, "Avoid unnecessary work"). `GraphQLError` exists
only in the shim. Tie-breaker: performance.

Validation and execution errors carry no `locations`. Spec §7.1.6 makes them
a SHOULD for errors tied to a point in the document, so this is a conscious,
maintainer-approved departure at SHOULD level (Q38, LLP 0000). Execution
errors keep `path` (a MUST). Errors with no schema element (document-only
validation errors, meta-fields) carry the message and, where it applies,
the path. In the response the coordinate is serialised as
`extensions.coordinate` only, with no top-level entry (decided 2026-11-27,
Q39).
