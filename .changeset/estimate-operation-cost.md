---
"@gqqql/runtime": minor
"@gqqql/execution": minor
"@gqqql/schema": minor
"@gqqql/builder": minor
---

Finite `maxOperationCost` now estimates one item per unknown list layer.
Set `security.unknownListSize` to `'reject'` to keep requiring explicit sizes.
Review pagination on non-list fields because it now multiplies the whole
selection. Use `costMultiplier` for fixed sizes or alternative integer
arguments without changing resolver inputs.
