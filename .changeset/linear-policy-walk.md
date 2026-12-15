---
"@gqqql/execution": patch
"@gqqql/runtime": patch
---

Check field policies of validated runner documents once per selection set,
fragment binding and concrete type where no cost is charged. That walk is now
linear in the selection sets and fragment bindings. Bindings from fragment
arguments can still grow with spreads and depth, as before. Admission limits
bound them for untrusted documents. With a finite ceiling, the charged walk stays bounded by the
ceiling. Operation cost totals are unchanged. When a request has several policy
violations, the first reported error, including its code, may differ.
