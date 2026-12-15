---
"@gqqql/ast": patch
"@gqqql/validation": patch
"@gqqql/runtime": patch
"@gqqql/schema-parser": patch
"@gqqql/schema": patch
"@gqqql/graphql-js": patch
---

Freeze shared empty AST lists, validation success arrays and library-owned
directive locations in development to catch accidental writes. Production
continues to share these readonly arrays without freezing them.
