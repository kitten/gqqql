---
"@gqqql/graphql-js": patch
"@gqqql/printer": patch
"@gqqql/schema": patch
---

Reject malformed GraphQL names and cyclic type references during introspection
import. Handle deeply wrapped schema types iteratively and avoid repeated
validation walks through interface hierarchies and directive chains.
