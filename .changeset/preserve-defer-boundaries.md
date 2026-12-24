---
"@gqqql/execution": patch
---

Fix overlapping `@defer` selections so unrelated fragments stay deferred and shared objects resolve once while their unique deferred fields arrive in later patches.
See: [#24](https://github.com/kitten/gqqql/pull/24)
