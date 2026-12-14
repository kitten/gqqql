# SDL build model

This is the bounded SDL builder model for LLP 0007 and LLP 0012. It starts
from a parsed document with distinct, valid definitions and additions.
Reservation installs name-keyed slots in definition order. Overlay collects
extensions in document order, and finalizers can run in either order after
overlay. References keep their outer-to-inner wrappers and resolve their
named leaf to a reserved slot. This allows cyclic and self references
without requiring an already finalized target. Publication waits for all
finalizers and exposes explicit or conventional operation roots.

The fixtures vary definition order, extension order and whether the
document declares its schema explicitly. They cover two object types,
object field additions interleaved across targets, nested output wrappers,
an explicit query root and an extension-provided mutation root, and a
conventional query root with no mutation or subscription. Parsing, invalid
or duplicate definitions and extensions, other type and extension kinds,
arguments, directives, built-ins and introspection are outside this model.
Its invariants describe the build contract without running the TypeScript
schema implementation.

## TypeSystem comparison

The published field projection is the ordered sequence of
`[name, type: [name, wrappers]]` records for each name in
`TypeSystem!Extended(S).types`. Explicit roots preserve the operations
sequence in `Extended(S)`. Effective roots are the optional names returned
by `TypeSystem!RootTypeName(Extended(S), op)`. Slots are internal to gqqql
and have no upstream counterpart.

`pnpm --filter ./verification run models SdlBuild` checks the symbolic fixture expectations and
the bridge against the installed `TypeSystem.tla` from
the pinned `@0no-co/graphql-tla` dependency. The runner
stages the oracle module in a temporary directory. The same four mutations
run against both models, using the oracle-based field and root properties
in the bridge.

## Sequential extension

The same filter runs [SdlBuildExtensions](SdlBuildExtensions.tla), a
hand-written companion that imports the pinned TypeSystem directly. It
checks every partition of each one-to-five edit sequence into nonempty
batches, starting with both a proved native graph and an unproved SDL
graph. At every boundary the reference applies `Extended`, `RootTypeName`
and `Verdict` to the entire authored prefix. The comparison covers ordered
type records, the optional mutation root and the exact set of broken rules.

The candidate reserves new definitions before applying a batch. It checks
each addition against its current owner using the oracle's extension rules,
then uses `Merge` to update that owner. It carries collision facts, unresolved
extensions and separate directive extension sites. The repair trace checks
that an unrelated edit leaves a missing target invalid, its definition
restores the original addition after the declared field, and the next edit
can use native proof again. The SDL twin remains unproved throughout.

The fixtures specify which batches can use local validation. Plain edits
exercise object and enum reserved names, union member kinds and duplicates
within and across additions. Full validation covers a new conventional
`Mutation` with and without an explicit schema, a pre-existing implementer,
an old directive argument affected by a required input field, cycles through
an enum value or scalar application, and a cycle closed by a second directive
extension. The latter distinguishes definition and extension rule failures.

This model assumes valid, distinct definitions, matching extension kinds
and a fixed feature profile. It abstracts allocation, index maintenance,
diagnostic order and coordinates. Built-in extensions, nested defaults,
field policies, structural imports and the implicit schema extension
reading in LLP 0007 remain outside these traces.
