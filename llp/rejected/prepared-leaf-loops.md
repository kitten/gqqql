# Prepared leaf loop selection

Tagging each built-in scalar field in a reused plan let the default-property
completion path select a typed loop before walking its parents. It improved
fixed Multi-root by 8.89% on Node 22 and 9.41% on Node 24, but regressed
warm Deep 18 on Node 24 by 1.25% (95% interval −2.44% to −0.04%) across 16
mirrored pairs. The tags also added retention accounting for each affected
field.

Use the existing canonical built-in coercers from the prepared query's
request-local leaf callback instead (LLP 0009). That smaller design gained
7.70% and 8.40% on Multi-root in the same screen without extra retained data
or a Deep 18 regression.
