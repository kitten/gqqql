---
"@gqqql/ast": patch
"@gqqql/builder": patch
"@gqqql/errors": patch
"@gqqql/execution": patch
"@gqqql/graphql-js": patch
"@gqqql/query-parser": patch
"@gqqql/runtime": patch
"@gqqql/schema": patch
"@gqqql/validation": patch
"@gqqql/values": patch
"@gqqql/visitor": patch
---

Use `ObjectType` for schema objects and `materializeIntrospection` for public
introspection. Keep feature helpers internal, reject duplicate extension
members and allow replacement field policies when extending a schema.

Pass parent, arguments, context and result types to `FieldResolver` and
`PlainFieldResolver`. Use typed resolvers and loader handles with execution
and read the active schema and fragments from resolver fields.

Append validation rules with `additionalRules` or replace them with `rules`.
Allow optional visitor hooks and remove list elements when a fold hook
returns `undefined`. Preserve input error extensions, clamp syntax offsets
and resolve bundled declarations with Node10 module resolution.
