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

`pnpm run verify:specs` checks the symbolic fixture expectations and their
mutants. The shared runner resolves modules from the model directory.
`SdlBuildTypeSystem.tla` supplies the same field and root properties using
the upstream operators directly. Its checker config is assembled separately
so the shared runner can run in a clean checkout without module staging.
The bridge uses `TypeSystem.tla` from the installed
`@0no-co/graphql-tla@0.1.0`, which matches the repository pin at `b74c41c`.
It encodes the same input fixtures as upstream data and invokes the upstream
operators on them.

To run the direct comparison from the repository root, with dependencies
installed:

```sh
repo=$PWD
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cp packages/schema/tla/SdlBuild{,TypeSystem}.tla "$scratch/"
ln -s "$repo/verification/node_modules/@0no-co/graphql-tla/specs/TypeSystem.tla" "$scratch/"
cat > "$scratch/SdlBuildTypeSystem.cfg" <<'CFG'
SPECIFICATION Spec
INVARIANTS placeholdersAreEmpty referencesAgree OrderedFieldsAgreeWithTypeSystem RootsAgreeWithTypeSystem
CFG
(
  cd "$scratch" &&
  pnpm exec node "$repo/verification/node_modules/tla-ts/dist/cli.js" -workers 1 SdlBuildTypeSystem.tla
)
```

When checking mutants against the bridge, substitute
`OrderedFieldsAgreeWithTypeSystem` for `orderedFieldsAgree` and
`RootsAgreeWithTypeSystem` for `rootsAgree`. The placeholder and slot
properties use the same operators in both checks.
