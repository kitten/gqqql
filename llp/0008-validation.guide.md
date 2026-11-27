# LLP 0008: Validation

**Type:** Guide\
**Status:** Draft\
**Systems:** Validation\
**Related:** LLP 0003, LLP 0004, LLP 0007, LLP 0012

## Intent and status

Draft. Deliver `@gqqql/validation` implementing every rule of Spec §5 in one
traversal. Inputs: graphql-query-rs's rule structure (independent rule state,
`ComposedVisitor`, `ValidationContext`) and its schema pointer
([graphql-query notes](../docs/support/references/graphql-query.md)).

## Scope

Spec §5.1 executable definitions; §5.2 operations (type existence, name
uniqueness, lone anonymous, subscription single root field without
`@skip`/`@include`); §5.3 fields (selections, field selection merging, leaf
selections); §5.4 arguments; §5.5 fragments (declarations, spreads, cycles,
spread is possible); §5.6 values; §5.7 directives; §5.8 variables.
Rule variants for proposals (RFC #1059, #509) are separate rule
implementations, off by default.

## Design notes

- One rule per spec subsection, each owning its state, created fresh per
  validation.
- Rules compose into one document traversal with per-rule skip and break.
- The traversal maintains one schema pointer; rules read it.
- Errors accumulate in a context with `maxErrors`. Message details render
  when an error is reported.
- Errors carry no `locations` (the AST has no positions). An error names the
  schema element involved by its schema coordinate (Spec §2.14), read from
  the schema pointer, for example `Query.search(term:)`, serialised as
  `extensions.coordinate` (Q39). Document-only
  errors (fragments, variables, operation names) carry only the message.
  This is the SHOULD-level departure from Spec §7.1.6 decided as Q38
  (LLP 0000). There are no "did you mean" suggestions
  (dropped as redundant, LLP 0000).
- Field selection merging (§5.3.2) is the known cost centre: memoise pair
  comparisons per document; benchmark separately.
- Results cached per (schema, document) by callers, not inside `validate`.

## Verification and completion

Kit `validate` with zero failures outside `unspecified` vectors, each
`unspecified` reading recorded here; a gqqql spec showing composed results
equal independent per-rule results (LLP 0012); spec examples and
counter-examples of §5 pass.
