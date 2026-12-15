---
"@gqqql/values": patch
"@gqqql/execution": patch
"@gqqql/graphql-js": patch
---

Catch accidental writes to shared arguments and coerced variables in development.
Keep caller inputs, opaque scalar values and the shim's outer resolver arguments untouched.
