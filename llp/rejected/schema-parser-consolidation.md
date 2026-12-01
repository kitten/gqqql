# Schema-parser package consolidation

Keep `@gqqql/schema-parser` separate. The proposal moved SDL and mixed-document
parsing to a subpath of one parser package. The native parsers already share
the lexer and the value, type, and directive productions. The packed runtime
and shim bundles each contain one query-parser module and one SDL module.
Removing the package would change the existing import path, with no measured
benefit from moving the shared code.

At `419d0a6`, the packed query-only entry measured 3,780 minzipped bytes
and the full SDL parser measured 5,214. The runtime and shim root bundles
measured 51,076 and 78,252 bytes. Native SDL parsing took 0.17–0.68 ms
out of 1.06–3.67 ms for the first schema build across seven benchmark schemas.
Importing the query parser alone took 2.33 ms, and importing both parsers took
3.84 ms. The additional import time includes SDL initialization and does not
measure the effect of merging package boundaries. Query-only runner and
schema-AST builder imports loaded no SDL parser module.
