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
`@0no-co/graphql-tla@0.1.0`, matching repository pin `b74c41c`. The runner
stages the oracle module in a temporary directory. The same four mutations
run against both models, using the oracle-based field and root properties
in the bridge.
