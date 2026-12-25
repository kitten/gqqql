---
"@gqqql/execution": patch
---

Fix a resource leak when an open async list cursor arrives after cancellation or a non-null field failure. Execution closes the cursor without pulling another item or opening a lazy iterable.
