# References and measurements

External source readings, citation indexes and measured results for the active LLPs.

## Source provenance

### Repository references

Pinned inputs and their roles. Project boundaries are in [LLP 0000](../llp/0000-boundaries.explainer.md);
implementation contracts and design choices are in the [LLP index](../packages/README.md).

| Source | Read at | Role |
|---|---|---|
| GraphQL spec, working draft: https://spec.graphql.org/draft/ | `graphql/graphql-spec@bfcc722` (fetched 2026-11-27) | Tracked normative target; cite as `Spec §N.N` |
| GraphQL spec, September 2026: https://spec.graphql.org/September2026/ | Edition (fetched 2026-11-27) | Published-edition reference; section numbering |
| GraphQL over HTTP, Current Working Draft: https://http-spec.graphql.org/draft/ | Draft (fetched 2026-11-27) | Media types, GET/POST, status codes for the runner (LLP 0016); cite as `HTTP §N.N` |
| GraphQL over HTTP persisted documents appendix, PR: https://github.com/graphql/graphql-over-http/pull/264 | `b47d9b3` (PR head; open, not merged) | Document identifier format for the runner allowlist (LLP 0015) |
| GraphQL RFCs: https://rfcs.graphql.org/rfcs/ | Snapshot 2026-11-27 | Proposal status snapshot |
| graphql-tla: https://github.com/JoviDeCroock/graphql-tla | `638d3f9cd6455aaa3a9981ea465a3b062fb95302` | Shared conformance oracle: kit, vectors, references, TLA+ layout; kit comparison and known gaps |
| graphql-query-rs (StellateHQ graphql-query): https://github.com/StellateHQ/graphql-query | `842f47a` | Primary internal design source: AST, schema pointer, visitors and validation; no executor. |
| envelop (in graphql-yoga): https://github.com/graphql-hive/graphql-yoga/tree/main/packages/envelop | `graphql-hive/graphql-yoga@d450b6e` | Inspiration for package structure only (contracts, small core, single-purpose packages); otherwise relevant only for shim compatibility, since yoga runs on it |
| graphql-yoga: https://github.com/graphql-hive/graphql-yoga | `d450b6e` | Shim consumer and end-to-end baseline; runner scope, not implementation design |
| apollo-server: https://github.com/apollographql/apollo-server | `89486b2` | First shim compatibility target (peers `graphql ^17.1.0`) |
| graphql.web: https://github.com/0no-co/graphql.web | `b0376b3` | Parser material, printer and visitor techniques, and the parser benchmark baseline |
| graphql-web-lite: https://github.com/0no-co/graphql-web-lite | `e8b88d7` | How the shim stands in for `graphql`: alias/override, export map, differences table |
| graphql-breadth-js: https://github.com/gmac/graphql-breadth-js | `5e6dd02` | The executor algorithm (confirmed), field plans, batch resolvers; benchmark shapes |
| graphql-jit: https://github.com/zalando-incubator/graphql-jit | `87963a6` | Benchmark baseline and workloads |
| graphcache (urql): https://github.com/urql-graphql/urql/tree/main/exchanges/graphcache | `urql-graphql/urql@70626db` | Hot-path coding style |
| urql `fetchSource.ts`: https://github.com/urql-graphql/urql/blob/main/packages/core/src/internal/fetchSource.ts | `70626db` | Incremental delivery wire formats a client consumes |
| urql core document keys (`keyDocument`, `stringifyDocument`, `phash`): https://github.com/urql-graphql/urql/blob/main/packages/core/src/utils/request.ts | `70626db` | Prior art for document keys (LLP 0015) |
| gql.tada: https://github.com/0no-co/gql.tada | `074ae3f` | Per-package setup: build, tsconfig, exports, vitest |
| graphql-tools, graphql-ws, graphql-http, mercurius: https://github.com/ardatan/graphql-tools, https://github.com/enisdenjo/graphql-ws, https://github.com/graphql/graphql-http, https://github.com/mercurius-js/mercurius | `feb5c4b`, `98b3e23`, `2c70d95`, `757b24d` | Shim compatibility consumers, added as they are tried; graphql-ws's protocol for the runner's separate WebSocket transport |
| graphql-sse: https://github.com/enisdenjo/graphql-sse | `c798fa5` | SSE subscription protocol for the runner (LLP 0016), distinct connections mode first |
| graphql-js: https://github.com/graphql/graphql-js | `32e9bf1` (17.1.0 surface) | Shim compatibility surface and benchmark baseline only; never internal design, algorithms or expected results |

The initial source readings were taken in November 2026. This table records
provenance, not a claim that an upstream default branch or proposal status is
current. Package versions and the installed oracle are pinned in workspace
manifests. Spec citations resolve through [the core index](references.md#graphql-section-index)
and [the HTTP index](references.md#http-section-index).

### Oracle references

The oracle uses NDJSON adapter messages, generated vectors and bounded scenario
models. Original protocol reading: [conformance](https://github.com/JoviDeCroock/graphql-tla/blob/b74c41c1682486f4eef8ff142c8e6a8c1f491618/docs/conformance.md),
[protocol schema](https://github.com/JoviDeCroock/graphql-tla/blob/b74c41c1682486f4eef8ff142c8e6a8c1f491618/kit/protocol.schema.json),
and [model authoring](https://github.com/JoviDeCroock/graphql-tla/blob/b74c41c1682486f4eef8ff142c8e6a8c1f491618/docs/writing-specs.md).
The oracle's own differential checks against GraphQL.js are not independent
spec evidence. The current pin, local gaps, strict location-presence waiver,
scenario/mutant contract and checker limitations are recorded in
[LLP 0012](../llp/0012-tla-verification.guide.md). Commands are in
[verification/README.md](../verification/README.md).

### Document identifiers

The [persisted-documents appendix at b47d9b3](https://github.com/graphql/graphql-over-http/blob/b47d9b32c1b1d90734a0a775bc6b620550864b7e/spec/Appendix%20A%20--%20Persisted%20Documents.md)
was an unmerged proposal in the November 2026 reading. It defines `documentId`
and `sha256:` over exact UTF-8 source text, including whitespace; it does not
define canonical printing. urql's document-key implementation at the pin above
hashes sanitized/printed text rather than the AST. gqqql's implemented registry
and identity contract is in [LLP 0015](../llp/0015-trusted-documents.guide.md).

### Publishing tooling

- [pnpm manifest overrides](https://pnpm.io/package_json#publishconfig): publish-time export maps.
- [pnpm publish](https://pnpm.io/cli/publish): recursive pnpm publication and provenance options.
- [pnpm 12.12.1 OIDC support](https://github.com/pnpm/pnpm/releases/tag/v12.12.1): native trusted publishing in the pinned pnpm major.
- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/): per-package OIDC publisher configuration and provenance requirements.
- [Changesets](https://github.com/changesets/changesets): release plans and snapshot versioning.
- [Changesets Action inputs](https://github.com/changesets/action/blob/v2/action.yml): version-pull-request and release orchestration.
- [GitHub Actions repository settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository): enabling workflow-created version pull requests.

## GraphQL section index

gqqql tracks the [working draft](https://spec.graphql.org/draft/). The
[September 2026 edition](https://spec.graphql.org/September2026/) is the
published-edition reference (decided 2026-11-27). The links below point to
the edition. On 2026-11-27 the draft (`graphql/graphql-spec@bfcc722`) has
the same 347 section ids and numbering, so `Spec §N.N` means the same
section in both.

Draft differences from the edition on 2026-11-27 (both small, so both on by
default):

- [#1253](https://github.com/graphql/graphql-spec/pull/1253) "Define
  'unwrapped type'": an editorial definition in §3.4.1 Wrapping Types, used
  by §5.3.3 leaf field selections. No behaviour change.
- [#1252](https://github.com/graphql/graphql-spec/pull/1252): fixes a
  list-variable counter-example that used an undefined field. No behaviour
  change.

Regenerate this list from `https://spec.graphql.org/draft/` when updating.
LLPs cite sections as `Spec §N.N` (for example `Spec §6.4.4`); this file resolves those to links.
Generated on 2026-11-27 from the published HTML (section ids and `secid` attributes). Regenerate rather than hand-edit.

| § | Title | Link |
|---|---|---|
| 1 | Overview | [sec-Overview](https://spec.graphql.org/September2026/#sec-Overview) |
| 2 | Language | [sec-Language](https://spec.graphql.org/September2026/#sec-Language) |
| 2.1 | &nbsp;&nbsp;Source Text | [sec-Language.Source-Text](https://spec.graphql.org/September2026/#sec-Language.Source-Text) |
| 2.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;White Space | [sec-White-Space](https://spec.graphql.org/September2026/#sec-White-Space) |
| 2.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;Line Terminators | [sec-Line-Terminators](https://spec.graphql.org/September2026/#sec-Line-Terminators) |
| 2.1.3 | &nbsp;&nbsp;&nbsp;&nbsp;Comments | [sec-Comments](https://spec.graphql.org/September2026/#sec-Comments) |
| 2.1.4 | &nbsp;&nbsp;&nbsp;&nbsp;Insignificant Commas | [sec-Insignificant-Commas](https://spec.graphql.org/September2026/#sec-Insignificant-Commas) |
| 2.1.5 | &nbsp;&nbsp;&nbsp;&nbsp;Lexical Tokens | [sec-Language.Source-Text.Lexical-Tokens](https://spec.graphql.org/September2026/#sec-Language.Source-Text.Lexical-Tokens) |
| 2.1.6 | &nbsp;&nbsp;&nbsp;&nbsp;Ignored Tokens | [sec-Language.Source-Text.Ignored-Tokens](https://spec.graphql.org/September2026/#sec-Language.Source-Text.Ignored-Tokens) |
| 2.1.7 | &nbsp;&nbsp;&nbsp;&nbsp;Punctuators | [sec-Punctuators](https://spec.graphql.org/September2026/#sec-Punctuators) |
| 2.1.8 | &nbsp;&nbsp;&nbsp;&nbsp;Names | [sec-Names](https://spec.graphql.org/September2026/#sec-Names) |
| 2.2 | &nbsp;&nbsp;Descriptions | [sec-Descriptions](https://spec.graphql.org/September2026/#sec-Descriptions) |
| 2.3 | &nbsp;&nbsp;Document | [sec-Document](https://spec.graphql.org/September2026/#sec-Document) |
| 2.4 | &nbsp;&nbsp;Operations | [sec-Language.Operations](https://spec.graphql.org/September2026/#sec-Language.Operations) |
| 2.5 | &nbsp;&nbsp;Selection Sets | [sec-Selection-Sets](https://spec.graphql.org/September2026/#sec-Selection-Sets) |
| 2.6 | &nbsp;&nbsp;Fields | [sec-Language.Fields](https://spec.graphql.org/September2026/#sec-Language.Fields) |
| 2.7 | &nbsp;&nbsp;Arguments | [sec-Language.Arguments](https://spec.graphql.org/September2026/#sec-Language.Arguments) |
| 2.8 | &nbsp;&nbsp;Field Alias | [sec-Field-Alias](https://spec.graphql.org/September2026/#sec-Field-Alias) |
| 2.9 | &nbsp;&nbsp;Fragments | [sec-Language.Fragments](https://spec.graphql.org/September2026/#sec-Language.Fragments) |
| 2.9.1 | &nbsp;&nbsp;&nbsp;&nbsp;Type Conditions | [sec-Type-Conditions](https://spec.graphql.org/September2026/#sec-Type-Conditions) |
| 2.9.2 | &nbsp;&nbsp;&nbsp;&nbsp;Inline Fragments | [sec-Inline-Fragments](https://spec.graphql.org/September2026/#sec-Inline-Fragments) |
| 2.10 | &nbsp;&nbsp;Input Values | [sec-Input-Values](https://spec.graphql.org/September2026/#sec-Input-Values) |
| 2.10.1 | &nbsp;&nbsp;&nbsp;&nbsp;Int Value | [sec-Int-Value](https://spec.graphql.org/September2026/#sec-Int-Value) |
| 2.10.2 | &nbsp;&nbsp;&nbsp;&nbsp;Float Value | [sec-Float-Value](https://spec.graphql.org/September2026/#sec-Float-Value) |
| 2.10.3 | &nbsp;&nbsp;&nbsp;&nbsp;Boolean Value | [sec-Boolean-Value](https://spec.graphql.org/September2026/#sec-Boolean-Value) |
| 2.10.4 | &nbsp;&nbsp;&nbsp;&nbsp;String Value | [sec-String-Value](https://spec.graphql.org/September2026/#sec-String-Value) |
| 2.10.5 | &nbsp;&nbsp;&nbsp;&nbsp;Null Value | [sec-Null-Value](https://spec.graphql.org/September2026/#sec-Null-Value) |
| 2.10.6 | &nbsp;&nbsp;&nbsp;&nbsp;Enum Value | [sec-Enum-Value](https://spec.graphql.org/September2026/#sec-Enum-Value) |
| 2.10.7 | &nbsp;&nbsp;&nbsp;&nbsp;List Value | [sec-List-Value](https://spec.graphql.org/September2026/#sec-List-Value) |
| 2.10.8 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Values | [sec-Input-Object-Values](https://spec.graphql.org/September2026/#sec-Input-Object-Values) |
| 2.11 | &nbsp;&nbsp;Variables | [sec-Language.Variables](https://spec.graphql.org/September2026/#sec-Language.Variables) |
| 2.12 | &nbsp;&nbsp;Type References | [sec-Type-References](https://spec.graphql.org/September2026/#sec-Type-References) |
| 2.13 | &nbsp;&nbsp;Directives | [sec-Language.Directives](https://spec.graphql.org/September2026/#sec-Language.Directives) |
| 2.14 | &nbsp;&nbsp;Schema Coordinates | [sec-Schema-Coordinates](https://spec.graphql.org/September2026/#sec-Schema-Coordinates) |
| 3 | Type System | [sec-Type-System](https://spec.graphql.org/September2026/#sec-Type-System) |
| 3.1 | &nbsp;&nbsp;Type System Extensions | [sec-Type-System-Extensions](https://spec.graphql.org/September2026/#sec-Type-System-Extensions) |
| 3.2 | &nbsp;&nbsp;Type System Descriptions | [sec-Type-System-Descriptions](https://spec.graphql.org/September2026/#sec-Type-System-Descriptions) |
| 3.3 | &nbsp;&nbsp;Schema | [sec-Schema](https://spec.graphql.org/September2026/#sec-Schema) |
| 3.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Root Operation Types | [sec-Root-Operation-Types](https://spec.graphql.org/September2026/#sec-Root-Operation-Types) |
| 3.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;Schema Extension | [sec-Schema-Extension](https://spec.graphql.org/September2026/#sec-Schema-Extension) |
| 3.4 | &nbsp;&nbsp;Types | [sec-Types](https://spec.graphql.org/September2026/#sec-Types) |
| 3.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Wrapping Types | [sec-Wrapping-Types](https://spec.graphql.org/September2026/#sec-Wrapping-Types) |
| 3.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Input and Output Types | [sec-Input-and-Output-Types](https://spec.graphql.org/September2026/#sec-Input-and-Output-Types) |
| 3.4.3 | &nbsp;&nbsp;&nbsp;&nbsp;Type Extensions | [sec-Type-Extensions](https://spec.graphql.org/September2026/#sec-Type-Extensions) |
| 3.5 | &nbsp;&nbsp;Scalars | [sec-Scalars](https://spec.graphql.org/September2026/#sec-Scalars) |
| 3.5.1 | &nbsp;&nbsp;&nbsp;&nbsp;Int | [sec-Int](https://spec.graphql.org/September2026/#sec-Int) |
| 3.5.2 | &nbsp;&nbsp;&nbsp;&nbsp;Float | [sec-Float](https://spec.graphql.org/September2026/#sec-Float) |
| 3.5.3 | &nbsp;&nbsp;&nbsp;&nbsp;String | [sec-String](https://spec.graphql.org/September2026/#sec-String) |
| 3.5.4 | &nbsp;&nbsp;&nbsp;&nbsp;Boolean | [sec-Boolean](https://spec.graphql.org/September2026/#sec-Boolean) |
| 3.5.5 | &nbsp;&nbsp;&nbsp;&nbsp;ID | [sec-ID](https://spec.graphql.org/September2026/#sec-ID) |
| 3.5.6 | &nbsp;&nbsp;&nbsp;&nbsp;Scalar Extensions | [sec-Scalar-Extensions](https://spec.graphql.org/September2026/#sec-Scalar-Extensions) |
| 3.6 | &nbsp;&nbsp;Objects | [sec-Objects](https://spec.graphql.org/September2026/#sec-Objects) |
| 3.6.1 | &nbsp;&nbsp;&nbsp;&nbsp;Field Arguments | [sec-Field-Arguments](https://spec.graphql.org/September2026/#sec-Field-Arguments) |
| 3.6.2 | &nbsp;&nbsp;&nbsp;&nbsp;Field Deprecation | [sec-Field-Deprecation](https://spec.graphql.org/September2026/#sec-Field-Deprecation) |
| 3.6.3 | &nbsp;&nbsp;&nbsp;&nbsp;Object Extensions | [sec-Object-Extensions](https://spec.graphql.org/September2026/#sec-Object-Extensions) |
| 3.7 | &nbsp;&nbsp;Interfaces | [sec-Interfaces](https://spec.graphql.org/September2026/#sec-Interfaces) |
| 3.7.1 | &nbsp;&nbsp;&nbsp;&nbsp;Interface Extensions | [sec-Interface-Extensions](https://spec.graphql.org/September2026/#sec-Interface-Extensions) |
| 3.8 | &nbsp;&nbsp;Unions | [sec-Unions](https://spec.graphql.org/September2026/#sec-Unions) |
| 3.8.1 | &nbsp;&nbsp;&nbsp;&nbsp;Union Extensions | [sec-Union-Extensions](https://spec.graphql.org/September2026/#sec-Union-Extensions) |
| 3.9 | &nbsp;&nbsp;Enums | [sec-Enums](https://spec.graphql.org/September2026/#sec-Enums) |
| 3.9.1 | &nbsp;&nbsp;&nbsp;&nbsp;Enum Extensions | [sec-Enum-Extensions](https://spec.graphql.org/September2026/#sec-Enum-Extensions) |
| 3.10 | &nbsp;&nbsp;Input Objects | [sec-Input-Objects](https://spec.graphql.org/September2026/#sec-Input-Objects) |
| 3.10.1 | &nbsp;&nbsp;&nbsp;&nbsp;OneOf Input Objects | [sec-OneOf-Input-Objects](https://spec.graphql.org/September2026/#sec-OneOf-Input-Objects) |
| 3.10.2 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Extensions | [sec-Input-Object-Extensions](https://spec.graphql.org/September2026/#sec-Input-Object-Extensions) |
| 3.11 | &nbsp;&nbsp;List | [sec-List](https://spec.graphql.org/September2026/#sec-List) |
| 3.12 | &nbsp;&nbsp;Non-Null | [sec-Non-Null](https://spec.graphql.org/September2026/#sec-Non-Null) |
| 3.12.1 | &nbsp;&nbsp;&nbsp;&nbsp;Combining List and Non-Null | [sec-Combining-List-and-Non-Null](https://spec.graphql.org/September2026/#sec-Combining-List-and-Non-Null) |
| 3.13 | &nbsp;&nbsp;Directives | [sec-Type-System.Directives](https://spec.graphql.org/September2026/#sec-Type-System.Directives) |
| 3.13.1 | &nbsp;&nbsp;&nbsp;&nbsp;@skip | [sec--skip](https://spec.graphql.org/September2026/#sec--skip) |
| 3.13.2 | &nbsp;&nbsp;&nbsp;&nbsp;@include | [sec--include](https://spec.graphql.org/September2026/#sec--include) |
| 3.13.3 | &nbsp;&nbsp;&nbsp;&nbsp;@deprecated | [sec--deprecated](https://spec.graphql.org/September2026/#sec--deprecated) |
| 3.13.4 | &nbsp;&nbsp;&nbsp;&nbsp;@specifiedBy | [sec--specifiedBy](https://spec.graphql.org/September2026/#sec--specifiedBy) |
| 3.13.5 | &nbsp;&nbsp;&nbsp;&nbsp;@oneOf | [sec--oneOf](https://spec.graphql.org/September2026/#sec--oneOf) |
| 3.13.6 | &nbsp;&nbsp;&nbsp;&nbsp;Directive Extensions | [sec-Directive-Extensions](https://spec.graphql.org/September2026/#sec-Directive-Extensions) |
| 4 | Introspection | [sec-Introspection](https://spec.graphql.org/September2026/#sec-Introspection) |
| 4.1 | &nbsp;&nbsp;Type Name Introspection | [sec-Type-Name-Introspection](https://spec.graphql.org/September2026/#sec-Type-Name-Introspection) |
| 4.2 | &nbsp;&nbsp;Schema Introspection | [sec-Schema-Introspection](https://spec.graphql.org/September2026/#sec-Schema-Introspection) |
| 4.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;The __Schema Type | [sec-The-__Schema-Type](https://spec.graphql.org/September2026/#sec-The-__Schema-Type) |
| 4.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;The __Type Type | [sec-The-__Type-Type](https://spec.graphql.org/September2026/#sec-The-__Type-Type) |
| 4.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;The __Field Type | [sec-The-__Field-Type](https://spec.graphql.org/September2026/#sec-The-__Field-Type) |
| 4.2.4 | &nbsp;&nbsp;&nbsp;&nbsp;The __InputValue Type | [sec-The-__InputValue-Type](https://spec.graphql.org/September2026/#sec-The-__InputValue-Type) |
| 4.2.5 | &nbsp;&nbsp;&nbsp;&nbsp;The __EnumValue Type | [sec-The-__EnumValue-Type](https://spec.graphql.org/September2026/#sec-The-__EnumValue-Type) |
| 4.2.6 | &nbsp;&nbsp;&nbsp;&nbsp;The __Directive Type | [sec-The-__Directive-Type](https://spec.graphql.org/September2026/#sec-The-__Directive-Type) |
| 5 | Validation | [sec-Validation](https://spec.graphql.org/September2026/#sec-Validation) |
| 5.1 | &nbsp;&nbsp;Documents | [sec-Documents](https://spec.graphql.org/September2026/#sec-Documents) |
| 5.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;Executable Definitions | [sec-Executable-Definitions](https://spec.graphql.org/September2026/#sec-Executable-Definitions) |
| 5.2 | &nbsp;&nbsp;Operations | [sec-Validation.Operations](https://spec.graphql.org/September2026/#sec-Validation.Operations) |
| 5.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;All Operation Definitions | [sec-All-Operation-Definitions](https://spec.graphql.org/September2026/#sec-All-Operation-Definitions) |
| 5.2.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Operation Type Existence | [sec-Operation-Type-Existence](https://spec.graphql.org/September2026/#sec-Operation-Type-Existence) |
| 5.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;Named Operation Definitions | [sec-Named-Operation-Definitions](https://spec.graphql.org/September2026/#sec-Named-Operation-Definitions) |
| 5.2.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Operation Name Uniqueness | [sec-Operation-Name-Uniqueness](https://spec.graphql.org/September2026/#sec-Operation-Name-Uniqueness) |
| 5.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;Anonymous Operation Definitions | [sec-Anonymous-Operation-Definitions](https://spec.graphql.org/September2026/#sec-Anonymous-Operation-Definitions) |
| 5.2.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Lone Anonymous Operation | [sec-Lone-Anonymous-Operation](https://spec.graphql.org/September2026/#sec-Lone-Anonymous-Operation) |
| 5.2.4 | &nbsp;&nbsp;&nbsp;&nbsp;Subscription Operation Definitions | [sec-Subscription-Operation-Definitions](https://spec.graphql.org/September2026/#sec-Subscription-Operation-Definitions) |
| 5.2.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Single Root Field | [sec-Single-Root-Field](https://spec.graphql.org/September2026/#sec-Single-Root-Field) |
| 5.3 | &nbsp;&nbsp;Fields | [sec-Validation.Fields](https://spec.graphql.org/September2026/#sec-Validation.Fields) |
| 5.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Field Selections | [sec-Field-Selections](https://spec.graphql.org/September2026/#sec-Field-Selections) |
| 5.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;Field Selection Merging | [sec-Field-Selection-Merging](https://spec.graphql.org/September2026/#sec-Field-Selection-Merging) |
| 5.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;Leaf Field Selections | [sec-Leaf-Field-Selections](https://spec.graphql.org/September2026/#sec-Leaf-Field-Selections) |
| 5.4 | &nbsp;&nbsp;Arguments | [sec-Validation.Arguments](https://spec.graphql.org/September2026/#sec-Validation.Arguments) |
| 5.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Argument Names | [sec-Argument-Names](https://spec.graphql.org/September2026/#sec-Argument-Names) |
| 5.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Argument Uniqueness | [sec-Argument-Uniqueness](https://spec.graphql.org/September2026/#sec-Argument-Uniqueness) |
| 5.4.3 | &nbsp;&nbsp;&nbsp;&nbsp;Required Arguments | [sec-Required-Arguments](https://spec.graphql.org/September2026/#sec-Required-Arguments) |
| 5.5 | &nbsp;&nbsp;Fragments | [sec-Validation.Fragments](https://spec.graphql.org/September2026/#sec-Validation.Fragments) |
| 5.5.1 | &nbsp;&nbsp;&nbsp;&nbsp;Fragment Declarations | [sec-Fragment-Declarations](https://spec.graphql.org/September2026/#sec-Fragment-Declarations) |
| 5.5.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Name Uniqueness | [sec-Fragment-Name-Uniqueness](https://spec.graphql.org/September2026/#sec-Fragment-Name-Uniqueness) |
| 5.5.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spread Type Existence | [sec-Fragment-Spread-Type-Existence](https://spec.graphql.org/September2026/#sec-Fragment-Spread-Type-Existence) |
| 5.5.1.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragments on Object, Interface or Union Types | [sec-Fragments-on-Object-Interface-or-Union-Types](https://spec.graphql.org/September2026/#sec-Fragments-on-Object-Interface-or-Union-Types) |
| 5.5.1.4 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragments Must Be Used | [sec-Fragments-Must-Be-Used](https://spec.graphql.org/September2026/#sec-Fragments-Must-Be-Used) |
| 5.5.2 | &nbsp;&nbsp;&nbsp;&nbsp;Fragment Spreads | [sec-Fragment-Spreads](https://spec.graphql.org/September2026/#sec-Fragment-Spreads) |
| 5.5.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spread Target Defined | [sec-Fragment-Spread-Target-Defined](https://spec.graphql.org/September2026/#sec-Fragment-Spread-Target-Defined) |
| 5.5.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spreads Must Not Form Cycles | [sec-Fragment-Spreads-Must-Not-Form-Cycles](https://spec.graphql.org/September2026/#sec-Fragment-Spreads-Must-Not-Form-Cycles) |
| 5.5.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spread Is Possible | [sec-Fragment-Spread-Is-Possible](https://spec.graphql.org/September2026/#sec-Fragment-Spread-Is-Possible) |
| 5.5.2.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Object Spreads in Object Scope | [sec-Object-Spreads-in-Object-Scope](https://spec.graphql.org/September2026/#sec-Object-Spreads-in-Object-Scope) |
| 5.5.2.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Abstract Spreads in Object Scope | [sec-Abstract-Spreads-in-Object-Scope](https://spec.graphql.org/September2026/#sec-Abstract-Spreads-in-Object-Scope) |
| 5.5.2.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Object Spreads in Abstract Scope | [sec-Object-Spreads-in-Abstract-Scope](https://spec.graphql.org/September2026/#sec-Object-Spreads-in-Abstract-Scope) |
| 5.5.2.3.4 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Abstract Spreads in Abstract Scope | [sec-Abstract-Spreads-in-Abstract-Scope](https://spec.graphql.org/September2026/#sec-Abstract-Spreads-in-Abstract-Scope) |
| 5.6 | &nbsp;&nbsp;Values | [sec-Values](https://spec.graphql.org/September2026/#sec-Values) |
| 5.6.1 | &nbsp;&nbsp;&nbsp;&nbsp;Values of Correct Type | [sec-Values-of-Correct-Type](https://spec.graphql.org/September2026/#sec-Values-of-Correct-Type) |
| 5.6.2 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Field Names | [sec-Input-Object-Field-Names](https://spec.graphql.org/September2026/#sec-Input-Object-Field-Names) |
| 5.6.3 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Field Uniqueness | [sec-Input-Object-Field-Uniqueness](https://spec.graphql.org/September2026/#sec-Input-Object-Field-Uniqueness) |
| 5.6.4 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Required Fields | [sec-Input-Object-Required-Fields](https://spec.graphql.org/September2026/#sec-Input-Object-Required-Fields) |
| 5.7 | &nbsp;&nbsp;Directives | [sec-Validation.Directives](https://spec.graphql.org/September2026/#sec-Validation.Directives) |
| 5.7.1 | &nbsp;&nbsp;&nbsp;&nbsp;Directives Are Defined | [sec-Directives-Are-Defined](https://spec.graphql.org/September2026/#sec-Directives-Are-Defined) |
| 5.7.2 | &nbsp;&nbsp;&nbsp;&nbsp;Directives Are in Valid Locations | [sec-Directives-Are-in-Valid-Locations](https://spec.graphql.org/September2026/#sec-Directives-Are-in-Valid-Locations) |
| 5.7.3 | &nbsp;&nbsp;&nbsp;&nbsp;Directives Are Unique per Location | [sec-Directives-Are-Unique-per-Location](https://spec.graphql.org/September2026/#sec-Directives-Are-Unique-per-Location) |
| 5.8 | &nbsp;&nbsp;Variables | [sec-Validation.Variables](https://spec.graphql.org/September2026/#sec-Validation.Variables) |
| 5.8.1 | &nbsp;&nbsp;&nbsp;&nbsp;Variable Uniqueness | [sec-Variable-Uniqueness](https://spec.graphql.org/September2026/#sec-Variable-Uniqueness) |
| 5.8.2 | &nbsp;&nbsp;&nbsp;&nbsp;Variables Are Input Types | [sec-Variables-Are-Input-Types](https://spec.graphql.org/September2026/#sec-Variables-Are-Input-Types) |
| 5.8.3 | &nbsp;&nbsp;&nbsp;&nbsp;All Variable Uses Defined | [sec-All-Variable-Uses-Defined](https://spec.graphql.org/September2026/#sec-All-Variable-Uses-Defined) |
| 5.8.4 | &nbsp;&nbsp;&nbsp;&nbsp;All Variables Used | [sec-All-Variables-Used](https://spec.graphql.org/September2026/#sec-All-Variables-Used) |
| 5.8.5 | &nbsp;&nbsp;&nbsp;&nbsp;All Variable Usages Are Allowed | [sec-All-Variable-Usages-Are-Allowed](https://spec.graphql.org/September2026/#sec-All-Variable-Usages-Are-Allowed) |
| 6 | Execution | [sec-Execution](https://spec.graphql.org/September2026/#sec-Execution) |
| 6.1 | &nbsp;&nbsp;Executing Requests | [sec-Executing-Requests](https://spec.graphql.org/September2026/#sec-Executing-Requests) |
| 6.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;Validating Requests | [sec-Validating-Requests](https://spec.graphql.org/September2026/#sec-Validating-Requests) |
| 6.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;Coercing Variable Values | [sec-Coercing-Variable-Values](https://spec.graphql.org/September2026/#sec-Coercing-Variable-Values) |
| 6.2 | &nbsp;&nbsp;Executing Operations | [sec-Executing-Operations](https://spec.graphql.org/September2026/#sec-Executing-Operations) |
| 6.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;Query | [sec-Query](https://spec.graphql.org/September2026/#sec-Query) |
| 6.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;Mutation | [sec-Mutation](https://spec.graphql.org/September2026/#sec-Mutation) |
| 6.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;Subscription | [sec-Subscription](https://spec.graphql.org/September2026/#sec-Subscription) |
| 6.2.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Source Stream | [sec-Source-Stream](https://spec.graphql.org/September2026/#sec-Source-Stream) |
| 6.2.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Response Stream | [sec-Subscription.Response-Stream](https://spec.graphql.org/September2026/#sec-Subscription.Response-Stream) |
| 6.2.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Unsubscribe | [sec-Unsubscribe](https://spec.graphql.org/September2026/#sec-Unsubscribe) |
| 6.3 | &nbsp;&nbsp;Executing Selection Sets | [sec-Executing-Selection-Sets](https://spec.graphql.org/September2026/#sec-Executing-Selection-Sets) |
| 6.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Executing the Root Selection Set | [sec-Executing-the-Root-Selection-Set](https://spec.graphql.org/September2026/#sec-Executing-the-Root-Selection-Set) |
| 6.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;Field Collection | [sec-Field-Collection](https://spec.graphql.org/September2026/#sec-Field-Collection) |
| 6.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;Executing Collected Fields | [sec-Executing-Collected-Fields](https://spec.graphql.org/September2026/#sec-Executing-Collected-Fields) |
| 6.3.4 | &nbsp;&nbsp;&nbsp;&nbsp;Normal and Serial Execution | [sec-Normal-and-Serial-Execution](https://spec.graphql.org/September2026/#sec-Normal-and-Serial-Execution) |
| 6.4 | &nbsp;&nbsp;Executing Fields | [sec-Executing-Fields](https://spec.graphql.org/September2026/#sec-Executing-Fields) |
| 6.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Coercing Field Arguments | [sec-Coercing-Field-Arguments](https://spec.graphql.org/September2026/#sec-Coercing-Field-Arguments) |
| 6.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Value Resolution | [sec-Value-Resolution](https://spec.graphql.org/September2026/#sec-Value-Resolution) |
| 6.4.3 | &nbsp;&nbsp;&nbsp;&nbsp;Value Completion | [sec-Value-Completion](https://spec.graphql.org/September2026/#sec-Value-Completion) |
| 6.4.4 | &nbsp;&nbsp;&nbsp;&nbsp;Handling Execution Errors | [sec-Handling-Execution-Errors](https://spec.graphql.org/September2026/#sec-Handling-Execution-Errors) |
| 7 | Response | [sec-Response](https://spec.graphql.org/September2026/#sec-Response) |
| 7.1 | &nbsp;&nbsp;Response Format | [sec-Response-Format](https://spec.graphql.org/September2026/#sec-Response-Format) |
| 7.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;Execution Result | [sec-Execution-Result](https://spec.graphql.org/September2026/#sec-Execution-Result) |
| 7.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;Response Stream | [sec-Response-Format.Response-Stream](https://spec.graphql.org/September2026/#sec-Response-Format.Response-Stream) |
| 7.1.3 | &nbsp;&nbsp;&nbsp;&nbsp;Request Error Result | [sec-Request-Error-Result](https://spec.graphql.org/September2026/#sec-Request-Error-Result) |
| 7.1.4 | &nbsp;&nbsp;&nbsp;&nbsp;Response Position | [sec-Response-Position](https://spec.graphql.org/September2026/#sec-Response-Position) |
| 7.1.5 | &nbsp;&nbsp;&nbsp;&nbsp;Data | [sec-Data](https://spec.graphql.org/September2026/#sec-Data) |
| 7.1.6 | &nbsp;&nbsp;&nbsp;&nbsp;Errors | [sec-Errors](https://spec.graphql.org/September2026/#sec-Errors) |
| 7.1.7 | &nbsp;&nbsp;&nbsp;&nbsp;Extensions | [sec-Extensions](https://spec.graphql.org/September2026/#sec-Extensions) |
| 7.1.8 | &nbsp;&nbsp;&nbsp;&nbsp;Additional Entries | [sec-Additional-Entries](https://spec.graphql.org/September2026/#sec-Additional-Entries) |
| 7.2 | &nbsp;&nbsp;Serialization Format | [sec-Serialization-Format](https://spec.graphql.org/September2026/#sec-Serialization-Format) |
| 7.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;JSON Serialization | [sec-JSON-Serialization](https://spec.graphql.org/September2026/#sec-JSON-Serialization) |
| 7.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;Serialized Map Ordering | [sec-Serialized-Map-Ordering](https://spec.graphql.org/September2026/#sec-Serialized-Map-Ordering) |
| A | Appendix: Conformance | [sec-Appendix-Conformance](https://spec.graphql.org/September2026/#sec-Appendix-Conformance) |
| B | Appendix: Notation Conventions | [sec-Appendix-Notation-Conventions](https://spec.graphql.org/September2026/#sec-Appendix-Notation-Conventions) |
| B.1 | &nbsp;&nbsp;Context-Free Grammar | [sec-Context-Free-Grammar](https://spec.graphql.org/September2026/#sec-Context-Free-Grammar) |
| B.2 | &nbsp;&nbsp;Lexical and Syntactic Grammar | [sec-Lexical-and-Syntactic-Grammar](https://spec.graphql.org/September2026/#sec-Lexical-and-Syntactic-Grammar) |
| B.3 | &nbsp;&nbsp;Grammar Notation | [sec-Grammar-Notation](https://spec.graphql.org/September2026/#sec-Grammar-Notation) |
| B.4 | &nbsp;&nbsp;Grammar Semantics | [sec-Grammar-Semantics](https://spec.graphql.org/September2026/#sec-Grammar-Semantics) |
| B.5 | &nbsp;&nbsp;Algorithms | [sec-Algorithms](https://spec.graphql.org/September2026/#sec-Algorithms) |
| B.6 | &nbsp;&nbsp;Data Collections | [sec-Data-Collections](https://spec.graphql.org/September2026/#sec-Data-Collections) |
| C | Appendix: Grammar Summary | [sec-Appendix-Grammar-Summary](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary) |
| C.1 | &nbsp;&nbsp;Source Text | [sec-Appendix-Grammar-Summary.Source-Text](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary.Source-Text) |
| C.2 | &nbsp;&nbsp;Ignored Tokens | [sec-Appendix-Grammar-Summary.Ignored-Tokens](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary.Ignored-Tokens) |
| C.3 | &nbsp;&nbsp;Lexical Tokens | [sec-Appendix-Grammar-Summary.Lexical-Tokens](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary.Lexical-Tokens) |
| C.4 | &nbsp;&nbsp;Document Syntax | [sec-Document-Syntax](https://spec.graphql.org/September2026/#sec-Document-Syntax) |
| C.5 | &nbsp;&nbsp;Schema Coordinate Syntax | [sec-Schema-Coordinate-Syntax](https://spec.graphql.org/September2026/#sec-Schema-Coordinate-Syntax) |
| D | Appendix: Type System Definitions | [sec-Appendix-Type-System-Definitions](https://spec.graphql.org/September2026/#sec-Appendix-Type-System-Definitions) |
| E | Appendix: Copyright and Licensing | [sec-Appendix-Copyright-and-Licensing](https://spec.graphql.org/September2026/#sec-Appendix-Copyright-and-Licensing) |

## HTTP section index

Source: https://http-spec.graphql.org/draft/, fetched 2026-11-27, titled "GraphQL over HTTP — Current Working Draft".
The draft extends the GraphQL spec for HTTP transport. LLP citations use `HTTP §N.N`.

| § | Title | Link |
|---|---|---|
| 1 | Overview | [sec-Overview](https://http-spec.graphql.org/draft/#sec-Overview) |
| 2 | URL | [sec-URL](https://http-spec.graphql.org/draft/#sec-URL) |
| 3 | Serialization Format | [sec-Serialization-Format](https://http-spec.graphql.org/draft/#sec-Serialization-Format) |
| 3.1 | &nbsp;&nbsp;Media Types | [sec-Media-Types](https://http-spec.graphql.org/draft/#sec-Media-Types) |
| 4 | Request | [sec-Request](https://http-spec.graphql.org/draft/#sec-Request) |
| 4.1 | &nbsp;&nbsp;GraphQL-over-HTTP Request | [sec-GraphQL-over-HTTP-Request](https://http-spec.graphql.org/draft/#sec-GraphQL-over-HTTP-Request) |
| 4.2 | &nbsp;&nbsp;Accept | [sec-Accept](https://http-spec.graphql.org/draft/#sec-Accept) |
| 4.3 | &nbsp;&nbsp;GET | [sec-GET](https://http-spec.graphql.org/draft/#sec-GET) |
| 4.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Example | [sec-GET.Example](https://http-spec.graphql.org/draft/#sec-GET.Example) |
| 4.4 | &nbsp;&nbsp;POST | [sec-POST](https://http-spec.graphql.org/draft/#sec-POST) |
| 4.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;JSON Encoding | [sec-JSON-Encoding](https://http-spec.graphql.org/draft/#sec-JSON-Encoding) |
| 4.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Example | [sec-POST.Example](https://http-spec.graphql.org/draft/#sec-POST.Example) |
| 5 | Response | [sec-Response](https://http-spec.graphql.org/draft/#sec-Response) |
| 5.1 | &nbsp;&nbsp;Body | [sec-Body](https://http-spec.graphql.org/draft/#sec-Body) |
| 5.2 | &nbsp;&nbsp;Validation | [sec-Validation](https://http-spec.graphql.org/draft/#sec-Validation) |
| 5.3 | &nbsp;&nbsp;Execution | [sec-Execution](https://http-spec.graphql.org/draft/#sec-Execution) |
| 5.4 | &nbsp;&nbsp;Status Codes | [sec-Status-Codes](https://http-spec.graphql.org/draft/#sec-Status-Codes) |
| 5.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Examples | [sec-Examples](https://http-spec.graphql.org/draft/#sec-Examples) |
| 6 | Non-normative notes | [sec-Non-normative-notes](https://http-spec.graphql.org/draft/#sec-Non-normative-notes) |
| 6.1 | &nbsp;&nbsp;Partial success | [sec-Partial-success](https://http-spec.graphql.org/draft/#sec-Partial-success) |
| 6.2 | &nbsp;&nbsp;Security | [sec-Security](https://http-spec.graphql.org/draft/#sec-Security) |
| 6.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;HTTP | [sec-HTTP](https://http-spec.graphql.org/draft/#sec-HTTP) |
| 6.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;GraphQL | [sec-GraphQL](https://http-spec.graphql.org/draft/#sec-GraphQL) |
| 6.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;Exercise caution | [sec-Exercise-caution](https://http-spec.graphql.org/draft/#sec-Exercise-caution) |
| 6.2.4 | &nbsp;&nbsp;&nbsp;&nbsp;Other resources | [sec-Other-resources](https://http-spec.graphql.org/draft/#sec-Other-resources) |
| 6.3 | &nbsp;&nbsp;Future compatibility | [sec-Future-compatibility](https://http-spec.graphql.org/draft/#sec-Future-compatibility) |

### Draft requirement excerpts

Quoted or closely paraphrased from the draft as fetched.

| Topic | Rule | HTTP § |
|---|---|---|
| Serialisation | Servers and clients MUST support JSON and MAY support others. | [3](https://http-spec.graphql.org/draft/#sec-Serialization-Format) |
| Media types | Officially recognised: `application/json` (requests) and `application/graphql-response+json` (responses); UTF-8 MUST be assumed when no encoding is given. | [3.1](https://http-spec.graphql.org/draft/#sec-Media-Types) |
| Methods | Server MUST support POST; MAY support GET and others. | [4](https://http-spec.graphql.org/draft/#sec-Request) |
| Request parameters | `query` (required string), `operationName`, `variables`, `extensions`; empty optional GET parameters and null optional POST parameters equal absence. | [4.1](https://http-spec.graphql.org/draft/#sec-GraphQL-over-HTTP-Request) |
| Accept | Client MUST send `Accept` including `application/graphql-response+json`; if unsure of server support, SHOULD send `application/graphql-response+json, application/json;q=0.9`. A client without it is a "legacy client". | [4.2](https://http-spec.graphql.org/draft/#sec-Accept) |
| GET | Parameters in the URL query component, `application/x-www-form-urlencoded` per WHATWG URLSearchParams; `variables`/`extensions` JSON-encoded strings. GET MUST NOT execute mutations: respond 4xx and halt, 405 RECOMMENDED (with `Allow`). | [4.3](https://http-spec.graphql.org/draft/#sec-GET) |
| POST | Body in a recognised media type; server MUST support UTF-8 JSON `application/json`; no extra top-level properties (MUST NOT add; servers MUST ignore unknown ones). | [4.4](https://http-spec.graphql.org/draft/#sec-POST), [4.4.1](https://http-spec.graphql.org/draft/#sec-JSON-Encoding) |
| Response body | Execution result or request error result encoded in the chosen media type; `Content-Type` MUST be set, encoding SHOULD be; server MUST support `application/graphql-response+json`; MUST respect `Accept` priority; otherwise 406 or disregard `Accept`. A server without `application/graphql-response+json` is a "legacy server". | [5.1](https://http-spec.graphql.org/draft/#sec-Body) |
| Validation | SHOULD apply all GraphQL validation rules; MAY add more (depth, complexity). | [5.2](https://http-spec.graphql.org/draft/#sec-Validation) |
| Execution | Follows the GraphQL spec's `ExecuteRequest()`. | [5.3](https://http-spec.graphql.org/draft/#sec-Execution) |
| Status codes (graphql-response+json) | `data` present and non-null: MUST 2xx; `data` without `errors`: SHOULD 200; `data` (even null) plus `errors`: SHOULD 294; no `data` (request error): MUST 4xx/5xx — 405 mutation via GET or unsupported method, 415 unsupported Content-Type, 406 unacceptable Accept, 400 unparsable JSON body or GraphQL document, 422 malformed request / validation failure / ambiguous operation / variable coercion failure, 413/414/431/408 size and timeouts, 401/403 not permitted, 503 overload. If no well-formed response can be produced, 4xx/5xx and MUST NOT use `application/graphql-response+json`. Clients should ignore the status code for this media type. | [5.4](https://http-spec.graphql.org/draft/#sec-Status-Codes), [6.1](https://http-spec.graphql.org/draft/#sec-Partial-success) |
| Legacy `application/json` responses | If `Accept` lacks the server's preferred types but includes `application/json`, the request SHOULD be performed as if `Accept: application/graphql-response+json` were sent, except that any 2xx response uses `Content-Type: application/json`. If `Accept` includes neither, SHOULD respond 406. | [5.1](https://http-spec.graphql.org/draft/#sec-Body), [5.4.1](https://http-spec.graphql.org/draft/#sec-Examples) |
| Subscriptions | "GraphQL Subscriptions are beyond the scope of this specification at this time." | [1](https://http-spec.graphql.org/draft/#sec-Overview) |
| Other formats | Formats not described may conflict with future versions; adhere to the recognised formats. | [6.3](https://http-spec.graphql.org/draft/#sec-Future-compatibility) |

### Relation to incremental delivery

The draft does not define incremental delivery, `multipart/mixed`, `text/event-stream` or `@defer`/`@stream` (none of those terms appear in it; checked 2026-11-27). Those formats are separate RFC documents in the graphql-over-http repository (Incremental Delivery, GraphQL over SSE; see [rfcs.md](references.md#graphql-over-http-and-related)) and are therefore "formats not described by this specification" under HTTP §6.3. [LLP 0010](../llp/0010-incremental-delivery.guide.md) specifies gqqql’s encoders.

### Body framing

HTTP/1.1 uses a valid Content-Length as the body boundary when
Transfer-Encoding is absent. A Fetch Request constructor accepts headers
and an independent body stream. See [RFC 9112 §6.3](https://www.rfc-editor.org/rfc/rfc9112.html#section-6.3)
and the [Fetch Request constructor](https://fetch.spec.whatwg.org/#dom-request).

### Endpoint conformance checklist

[Fetch tests](../packages/runner/test/http.test.ts) exercise the complete
runner with Fetch requests. [Wire tests](../packages/runner/test/http-wire.test.ts)
exercise the mounted Node endpoint over loopback. [HTTP validation tests](../verification/http-validation.test.mjs)
exercise rule families through the runner using pinned negative vectors. The
status-code reading is recorded in [LLP 0016](../llp/0016-runner.guide.md).

| HTTP § | Requirement | Test or scope |
|---|---|---|
| 2 | Serve a schema at a URL | Wire: mounts a schema and round-trips UTF-8 JSON. |
| 2 | Use an appropriate status for request rejection and base server admission on HTTP information | Wire: host authorization checks the headers and returns 401 for both valid and malformed GraphQL bodies. Application authorization remains the host's responsibility. |
| 3 | Support JSON serialization on both sides | Wire: a Fetch client sends JSON and consumes JSON responses on both methods. Client implementation guarantees are outside the runner's scope. |
| 3.1 | Assume UTF-8 for recognized media types when no encoding is given | Wire: non-ASCII JSON with no declared charset. Fetch: absent charset with other parameters and distinction between malformed UTF-8 and an unsupported encoding. |
| 4 | Support POST | Wire: POST executes a mutation. |
| 4.1 | Require a query string and accept optional operation name, variables and extensions in their declared shapes | Fetch: named GET, optional GET parameters, POST with optional nulls, and malformed parameter cases. The opt-in persisted-document policy is covered separately by LLP 0015. |
| 4.2 | Client sends Accept and includes the modern response type | Wire: requests send Accept and read the negotiated media type. A server cannot enforce the recommendation that a client advertise this type when interoperating with legacy clients. |
| 4.2 | Client offers modern JSON ahead of legacy JSON when the server's support is unknown | Wire: the two-type Accept header selects modern JSON. Fetch: quality weights, wildcard matching and exclusions. |
| 4.3 | Encode GET parameters as URL form data, including JSON variable and extension values | Fetch: named operation, decoded variables and extensions, malformed JSON options and empty optional values. |
| 4.3 | Halt a GET mutation with a 4xx response, preferably 405 | Fetch and Wire: 405, Allow and no resolver call. |
| 4.4 | Client encodes POST in a recognized media type and declares Content-Type | Wire: JSON POST sets Content-Type and receives a result. Producing other client request formats is outside the runner's scope. |
| 4.4 | Accept UTF-8 JSON POST and assume UTF-8 when the encoding is omitted | Fetch and Wire: UTF-8 JSON, including absent charset and other parameters. |
| 4.4 | Reject POST without Content-Type with a 4xx response | Fetch: missing Content-Type returns 415. |
| 4.4 | Client uses JSON when server support for other request media types is unknown | Wire uses JSON. Choosing a request media type is the client's responsibility. |
| 4.4.1 | Clients reserve extra top-level members and servers ignore unknown members | Fetch: deliberate unknown members are ignored. The wire client sends only standard request members. |
| 5 | Follow HTTP semantics and produce a well-formed GraphQL response when the request permits it | Wire exercises complete JSON responses and a non-GraphQL failure. Fetch also checks HEAD and Allow. The remaining generic HTTP semantics belong to the host and HTTP stack under RFC 9110. |
| 5.1 | Encode the GraphQL result in the response body and declare its Content-Type, preferably with an encoding | Wire: decoded success, partial success and request errors have the expected media type and UTF-8 header. |
| 5.1 | Support the modern media type and respect Accept priorities | Fetch: quality, specificity and exclusions. Wire: modern and legacy media negotiation. |
| 5.1 | Handle unacceptable Accept according to HTTP negotiation and prefer 406 over silently disregarding it | Fetch and Wire: 406 and no GraphQL execution. |
| 5.1 | Handle legacy JSON Accept as modern GraphQL semantics and use legacy JSON for 2xx | Wire: legacy partial success uses legacy JSON, and a legacy request error uses the modern error media type. |
| 5.2 | Apply GraphQL validation rules | HTTP validation tests cover negative rule families. Mixed executable and SDL requests currently fail executable parsing with 400, before the executable-definitions validation rule can return 422. Subscription-only rule fixtures take the experimental SSE route because HTTP §1 excludes subscriptions. |
| 5.3 | Execute according to the GraphQL specification | Wire checks query execution, variable coercion, mutation side effects and field errors. The strict graphql-tla gate checks executor behavior exhaustively over its fixture schedules. |
| 5.4 | Clients handling modern responses use the body regardless of status | Wire reads a GraphQL request error from a 422 response. Client behavior outside this probe is outside the server's scope. |
| 5.4 | If a well-formed GraphQL response cannot be produced, use a suitable 4xx or 5xx and avoid the modern GraphQL media type | Wire and Fetch: a failed context produces a plain 500 with no GraphQL result. |
| 5.4 | Non-null data requires 2xx. Data without errors should use 200 | Fetch and Wire: successful GET and POST use 200. |
| 5.4 | Data and field errors should use 294, including when data is null | Fetch checks partial and null data. Wire checks partial data under both media types. |
| 5.4 | A GraphQL request error without data requires 4xx or 5xx | Fetch and Wire: errors omit data and produce 4xx under both media negotiation paths. |
| 5.4 | Prefer 405 for GET mutations and for unsupported methods | Fetch: both cases include Allow. Wire: a rejected GET mutation does not execute. |
| 5.4 | Prefer 415 for unsupported request media and 406 for unacceptable response media | Fetch covers both statuses. Wire also verifies that a 406 does not execute. |
| 5.4 | Prefer 408 for request timeouts, 414 for oversized request targets, 431 for oversized headers and 413 for oversized bodies | The runner checks request-target and upload bytes and bounds operation time. See LLP 0018. Headers remain part of host HTTP admission. |
| 5.4 | Prefer 400 for malformed JSON or GraphQL syntax and 422 for invalid parameter shapes | Fetch covers each case. |
| 5.4 | Prefer 422 for failed validation, operation selection and variable coercion | Fetch covers each stage. The mixed-document classification caveat is recorded under §5.2. |
| 5.4 | Prefer 401 or 403 for denied requests | Wire: the host sends 401 before GraphQL parsing. Credential and authorization decisions belong to the host. |
| 5.4 | Prefer 503 when instances cannot accept work | Host availability and load shedding are outside the runner. |
| 5.4 | Use the draft's suggested 418 for a ceramic vessel | Inapplicable to the HTTP adapter. |

## Implemented proposals

Snapshot provenance: the [RFC index](https://rfcs.graphql.org/rfcs/) was read
2026-11-27. The normative published baseline is [September 2026](https://spec.graphql.org/September2026/);
these proposal references are separate from that edition. Feature defaults and
scope are in [LLP 0000](../llp/0000-boundaries.explainer.md#spec-tracking)
and [LLP 0017](../llp/0017-feature-profiles.guide.md).

### Fragment arguments

[#1081 at a2ae060](https://github.com/graphql/graphql-spec/pull/1081/commits/a2ae06090dcbd2aafca725b01e36a96af9c8b56f)
and the [oracle reading at 638d3f9](https://github.com/JoviDeCroock/graphql-tla/blob/638d3f9cd6455aaa3a9981ea465a3b062fb95302/docs/fragment-arguments.md)
are the pinned proposal inputs. The November 28 revisions cover scope-aware
merging and collection-time coercion errors. #1081 supersedes #1010;
[LLP 0017](../llp/0017-feature-profiles.guide.md#fragment-argument-semantics)
records the implemented binding, validation and collection semantics.

### Incremental delivery

[#1110's July 2026 head](https://github.com/robrichard/graphql-spec/tree/045e19363c2b55f127960bd3b5e8072a15b29aec/spec)
uses non-null `if`/`initialCount` with defaults `true`/`0`, and unique literal
labels. Its nested-subscription explanation allows disableable directives,
but the formal condition disagrees on literal `false`.
[LLP 0010](../llp/0010-incremental-delivery.guide.md#execution-and-validation-decisions)
records the chosen explanatory reading and indexed stream-item placement.
The [urql merger at 70626db](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/result.ts)
would merge a patch with no numeric suffix from index zero; explicit `subPath`
indices preserve append placement. The pinned `@urql/core@6.0.3` source is
byte-identical for `fetchSource.ts`/`result.ts` at that pin and its
[attested build commit](https://registry.npmjs.org/-/npm/v1/attestations/@urql%2fcore@6.0.3).

### GraphQL over HTTP and related

The [HTTP draft](https://http-spec.graphql.org/draft/) covers ordinary HTTP,
not subscriptions or incremental payload formats. Its section index and
endpoint conformance evidence are [here](references.md#http-section-index).

- [Incremental Delivery over HTTP](https://github.com/graphql/graphql-over-http/blob/main/rfcs/IncrementalDelivery.md): multipart framing.
- [GraphQL over SSE](https://github.com/graphql/graphql-over-http/blob/main/rfcs/GraphQLOverSSE.md): SSE framing.
- [Defer/Stream payload format](https://github.com/graphql/graphql-wg/blob/main/rfcs/DeferStream.md).
- [graphql-sse protocol at c798fa5](https://github.com/enisdenjo/graphql-sse/blob/c798fa5a0f4a1c768ff035de03bf9075d668c361/PROTOCOL.md): distinct connections use one response per operation with `next`/`complete` events.
- [graphql-ws protocol at 98b3e23](https://github.com/enisdenjo/graphql-ws/blob/98b3e23fc7e1734787bf0faf9e5c2557beb941b4/PROTOCOL.md): `graphql-transport-ws`.
- [Persisted-documents appendix](references.md#document-identifiers): unmerged proposal source for exact-text IDs.

OneOf is published in [Spec §3.10.1](https://spec.graphql.org/September2026/#sec-OneOf-Input-Objects),
[§3.13.5](https://spec.graphql.org/September2026/#sec--oneOf) and
[§4.2.2](https://spec.graphql.org/September2026/#sec-The-__Type-Type), not an
experimental addition. Other proposal status snapshots are omitted; active
LLPs record each implemented reading or rejection.

## Shim compatibility evidence

The [shim README](../packages/graphql-js/README.md) lists all supported exports,
import paths and observable differences. [LLP 0011](../llp/0011-graphql-js-shim.guide.md)
governs compatibility. This index records source inputs and maintained consumer probes.

The November 2026 import scan used these source pins:

| Consumer | Source pin |
|---|---|
| Yoga + Envelop | `graphql-hive/graphql-yoga@d450b6e` |
| GraphQL Tools | `ardatan/graphql-tools@feb5c4b` |
| Apollo Server | `apollographql/apollo-server@89486b2` |
| graphql-ws | `enisdenjo/graphql-ws@98b3e23` |
| graphql-http | `graphql/graphql-http@2c70d95` |
| Mercurius | `mercurius-js/mercurius@757b24d` |
| urql | `urql-graphql/urql@70626db` |
| graphql-jit | `zalando-incubator/graphql-jit@87963a6` |
| graphql-breadth | `gmac/graphql-breadth-js@5e6dd02` |

That scan counted named imports and destructured requires in non-test source;
namespace access, dynamic imports and re-exports were not complete. Import-site
counts were not compatibility verdicts. graphql-jit and Mercurius JIT remain
outside the supported shim surface.

Maintained end-to-end probes live in [bench/compat](../bench/compat/), with
host-level coverage for Yoga/Envelop, Apollo, GraphQL Tools, graphql-http,
graphql-ws, Mercurius and urql. Native Fetch/Node/SSE/WebSocket contract tests
live in [packages/runner/test](../packages/runner/test/). Repository URLs and
roles are in [the source index](references.md#repository-references).

## Prerelease benchmarks

Measured 2026-12-12 on Apple M3 Ultra (arm64), Node.js 24.22.3,
using the built workspace shim and GraphQL.js 17.1.0. This is a small
single-host sample, not the full packed-shim direct/HTTP parity gate.

The existing [direct scoreboard driver](../bench/scoreboard-direct.mjs)
ran each row in two independent process orders: shim then stock, and stock
then shim. Each process used the defaults: 500 ms warmup and three 330 ms
measurement windows. Rates below are medians over all six windows per
engine. Ratios divide those medians; no confidence interval is claimed.
The driver checked authored expected results and response hashes before
measurement. Both engines and both orders produced identical hashes per
fixture.

Hot rows reuse a parsed and validated document and measure execution. Cold
rows use new source text and include parsing, validation and execution.
Schema construction and ordinary response serialization are outside timing.
The tree fixture has 24 nested levels across 512 list items. Fixture sources:
[scoreboard fixtures](../bench/scoreboard-fixtures.mjs) and
[execution workloads](../bench/execution-workloads.ts).

| Workload | State | gqqql shim ops/s | GraphQL.js ops/s | Ratio |
|---|---|---:|---:|---:|
| Hello | hot | 2,207,548 | 431,599 | 5.11× |
| Hello | cold | 120,442 | 18,066 | 6.67× |
| Tree in list 24×512 | hot | 634 | 354 | 1.79× |
| Tree in list 24×512 | cold | 596 | 320 | 1.86× |

Single-row driver example from the built checkout:

```sh
pnpm run build
pnpm --filter ./bench exec node scoreboard-direct.mjs hello shim hot
pnpm --filter ./bench exec node scoreboard-direct.mjs hello stock hot
```

The complete table requires both fixture IDs (`hello`, `deep-tree`), both
phases (`hot`, `cold`), and both engine orders. The example above runs only
the Hello/hot row in one order. Workload, cache state,
hardware and runtime affect the result. This sample says nothing about
HTTP throughput, other Node versions or the native runner's security overhead.
