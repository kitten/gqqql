---
'@gqqql/execution': patch
---

Fix `subscribe()` staying pending when the request aborts while the source is opening. Preserve the abort reason and close a late source without pulling from it.
