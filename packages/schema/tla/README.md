# Schema construction models

These TLA+ models check whether [building a schema](../README.md) preserves
field order, type references and operation roots when definitions refer to
each other or extensions arrive in batches.

After [installation](../../../README.md#building-from-source), run all three models
from the repository root.

```sh
pnpm --filter ./verification run models SdlBuild
```

## Resolving a cycle

In [SdlBuild](sdl-build.ts), `Query.item` refers to `Item` and `Item.back`
refers to `Query`. Finishing either type before reserving the other name would leave a
reference unresolved.
The builder reserves a slot for each name, collects extensions in document
order and resolves references to the reserved slots. It keeps the list and
non-null wrappers in order. Either type can finish first. Both have to
finish before the schema becomes visible.

The model starts with valid, distinct definitions and additions in a parsed
document. It varies the order of the two definitions and interleaves field
additions to both types. One fixture uses the conventional `Query` root.
The other explicitly selects `Item` for queries and adds a mutation root
in an extension. The model omits arguments, directives, built-ins and
introspection.

## Comparing the result with TypeSystem

[SdlBuildTypeSystem](SdlBuildTypeSystem.tla) compares each type's ordered
field names, target names and wrappers with `TypeSystem!Extended(S)` from
the pinned `graphql-tla` package. It compares explicit roots in declaration
order and effective roots with `RootTypeName`. The reference has no slots, so the
comparison uses the published types and roots.

## Applying extensions in batches

[SdlBuildExtensions](SdlBuildExtensions.tla) checks every way to split each
sequence of one to five edits into nonempty batches. After each batch, the
reference rebuilds the entire document so far. The model compares the
ordered type records, mutation root and set of broken rules with the result
of updating just the affected types.

In the repair case, an extension arrives before its target. An unrelated
edit leaves the error in place. Defining the missing type restores the
extension's field after the declared field. The next edit can use local
validation again if the starting schema had already passed native validation.
The same sequence starting from unchecked SDL doesn't acquire that proof.

The [scenarios](oracle.checks.mjs) also cover collisions, reserved names,
union members, changes to existing implementers and inputs, and directive
cycles. They assume matching extension kinds, distinct definitions and a
fixed feature profile. They don't compare diagnostic order, coordinates,
allocation or index maintenance. Built-in extensions, nested defaults,
field policies, structural imports and the
[implicit schema extension case](../../../llp/0007-schema.guide.md#unspecified-readings)
fall outside these sequences.
