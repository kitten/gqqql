# Feature profile references

## Fragment argument drafts

- [RFC #1010](https://rfcs.graphql.org/rfcs/1010/) is the original
  proposal and is marked superseded. [RFC #1081](https://rfcs.graphql.org/rfcs/1081/)
  amends it and is listed as Stage 2. [PR #1224](https://rfcs.graphql.org/rfcs/1224/)
  is a related closed draft and points to #1081.
- The November 28 #1081 revisions specify [scope-aware merging](https://github.com/graphql/graphql-spec/commit/c7a6b837e9164e4ee504f323db283882d255174e)
  and [selection collection coercion errors](https://github.com/graphql/graphql-spec/commit/a2ae06090dcbd2aafca725b01e36a96af9c8b56f).
- [graphql-spec #1081 at `dfd8475`](https://github.com/graphql/graphql-spec/pull/1081/commits/dfd847524d25b27c210186e10c58a08977f856eb)
  and [graphql-tla PR 9 at `0b85aa1`](https://github.com/JoviDeCroock/graphql-tla/blob/0b85aa11c6661816b15dfc36581019f5ea848801/docs/fragment-arguments.md)
  are the proposal text and oracle for [LLP 0017](../../../llp/0017-feature-profiles.guide.md).

## Parser prior art

| Reference | Surface observed at the project pin |
|---|---|
| [GraphQL.js parser](https://github.com/graphql/graphql-js/blob/32e9bf1/src/language/parser.ts) and [AST](https://github.com/graphql/graphql-js/blob/32e9bf1/src/language/ast.ts) | Exposes an opt-in parser option for fragment arguments. Fragment declarations have variable definitions. Spread arguments have a distinct public `FragmentArgumentNode`. |
| [graphql-query-rs AST](https://github.com/StellateHQ/graphql-query/blob/842f47a/src/ast/ast.rs) | Fragment spreads carry a name and directives. Fragment definitions have no fragment-local variable list at the pin. |
| [graphql.web query parser](https://github.com/0no-co/graphql.web/blob/b0376b3/src/parser.ts) | A fragment definition reads its name followed by `on`. Fragment spreads read a name and directives. The pin exposes neither syntax extension. |

## OneOf

[Spec §3.10.1](https://spec.graphql.org/September2026/#sec-OneOf-Input-Objects)
defines the marked input object and its coercion. [Spec §3.13.5](https://spec.graphql.org/September2026/#sec--oneOf)
defines the built-in directive. [Spec §4.2.2](https://spec.graphql.org/September2026/#sec-The-__Type-Type)
defines the corresponding introspection field.
