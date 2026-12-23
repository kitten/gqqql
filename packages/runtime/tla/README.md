# Request admission models

These TLA+ models check when a [runner](../README.md) can reuse a validation
result, serve a registered operation or dispatch an HTTP batch.

After [installation](../../../verification/README.md#setup), run the relevant check from
the repository root.

```sh
pnpm --filter ./verification run models Registration
pnpm --filter ./verification run models AdmissionProof
pnpm --filter ./verification run models HttpBatch
```

## When is a document ready?

The document’s hash can match its registered ID before planning finishes, and
startup can seed the cache with an optional prepared plan. [Registration](registration.ts)
varies the order of these steps, including cache eviction, and checks that
publication and any cached or prepared hit require both a complete plan and a
matching digest. With two possible schemas, one registration and one request,
the model checks that only a known ID can run against the current schema. See
[trusted documents](../../../llp/0015-trusted-documents.guide.md).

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

The [model guide](../../../llp/0022-gqqql-verification.guide.md#model-runner)
covers the separate checks for schema provenance and parser bounds.

## When can a batch member start?

[HttpBatch](HttpBatch.tla) checks three envelope positions, one through
three workers, arbitrary completion order and optional disconnect. Only
one worker can run before the host turn, even if it finishes several
members. A bad envelope at any position prevents all dispatch. A disconnect
cancels the active set and freezes the queue. Under fair scheduling and eventual member
settlement, a connected valid request fills every result slot in input order.
The [HTTP contract](../../../llp/0016-runner.guide.md#http-batching) covers
the preceding media and size checks.
