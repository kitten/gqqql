# Request admission models

These TLA+ models check when a [runner](../README.md) can reuse a validation
result or serve a registered operation.

After [installation](../../../README.md#building-from-source), run either check from
the repository root.

```sh
pnpm --filter ./verification run models Registration
pnpm --filter ./verification run models AdmissionProof
```

## When is a document ready?

The document’s hash can match its registered ID before planning finishes, and
startup may already seed the runner FIFO with the parsed AST and an optional
prepared recipe before digest verification settles. [Registration](registration.ts)
varies the order of these steps, including FIFO eviction, and checks that
publication and any cached or prepared hit require both a complete plan and a
matching digest, and that recipes stay tied to a cached entry. With two
possible schemas, one registration and one request, the model checks that only
a known ID can run against the current schema. See [trusted documents](../../../llp/0015-trusted-documents.guide.md).

## Which checks still apply?

[AdmissionProof](admission-proof.ts) follows three requests for one retained
document. An independent history records which checks succeeded. The model
compares that history with what the runner reuses on the next request.

| Cached work | What the model varies |
| --- | --- |
| Parsing | Source text, feature profile, policy and document ownership |
| Validation | Schema, subsets of two additional rules and a fresh function for the same rule |
| Operation preparation | Whether the selected operation matches |
| Coercion of a typed constant | Two implementations of the same scalar hook |

A rejected scalar can leave completed validation checks intact. An interrupted
check can't count as a pass. The runner replaces the input plan only after
the new checks pass. Eviction clears the stored evidence. The model treats coercion as
success or failure. The [coercion comparison](../../../verification/reports/coerce.json)
checks the values themselves.

The [model guide](../../../llp/0012-tla-verification.guide.md#model-runner)
covers the separate checks for schema provenance and parser bounds.
