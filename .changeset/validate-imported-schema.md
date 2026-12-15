---
"@gqqql/graphql-js": patch
"@gqqql/printer": patch
"@gqqql/schema": patch
"@gqqql/validation": patch
"@gqqql/values": patch
"@gqqql/visitor": patch
---

Reject malformed GraphQL names and cyclic type references during introspection
import. Traverse deeply wrapped types and nested list literals and defaults iteratively.
Avoid repeated validation walks through interface hierarchies and directive
chains.
