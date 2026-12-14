# Runtime admission models

[AdmissionProof](admission-proof.ts) explores three requests against one
retained document and schema. Matching source, parser profile, policy and
ownership establish the parser proof. Matching schema establishes the owner
of the standard check and additional rules A, B and a fresh B closure.
Completed static checks survive different rule subsets, scalar rejection and
changes of scalar implementation. A cutoff leaves pending checks incomplete.

The same owner has one input plan. The model follows one typed constant in
that plan, using two identities for the applicable hook implementation.
A hit requires the matching identity. Successful admission can replace the
plan. Rejection or interruption leaves the previous binding intact. Eviction
clears both kinds of evidence. Independent histories check publication
against required work and its outcomes. The model treats scalar success as a
verdict and leaves the value semantics to the pinned Coercion model.

The `standard` and `operation` probes exercise the default HTTP recipe route
with and without a matching selected operation. The remaining probes include
scalar hooks and stay outside that route. Separate branches check schema
provenance and parser bounds.

[Registration](registration.ts) checks trusted admission, digest readiness
and publication separately. Run each model and its isolated mutants with
`pnpm --filter ./verification run models AdmissionProof` or
`pnpm --filter ./verification run models Registration`.
