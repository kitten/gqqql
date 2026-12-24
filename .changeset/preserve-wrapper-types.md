---
"@gqqql/graphql-js": patch
---

Fix TypeScript inference for `getNullableType` and `isNonNullType` so input and output types stay distinct even when `isListType` runs first.
See: [#20](https://github.com/kitten/gqqql/pull/20)
