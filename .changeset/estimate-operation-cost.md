---
"@gqqql/runtime": minor
"@gqqql/execution": minor
"@gqqql/schema": minor
"@gqqql/builder": minor
---

Finite `maxOperationCost` now charges one extra unit per unsized list
layer and counts its children once. No field configuration is required.
If you relied on rejection of unsized lists, enforce complete coverage in
your schema build or with custom validation rules before upgrading.
Review pagination on non-list fields because it now multiplies the whole
selection. Use `costMultiplier` for fixed sizes or alternative integer
arguments without changing resolver inputs.
