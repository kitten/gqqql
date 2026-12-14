# LLP 0008: Validation

**Type:** Guide\
**Status:** Active\
**Systems:** Validation\
**Related:** LLP 0003, LLP 0004, LLP 0007, LLP 0012


## Scope

`@gqqql/validation` implements executable-document validation. Schema
validation stays with LLP 0007. The native validator reports error records
with schema coordinates where applicable. Admit structural schemas at the
public entry (LLP 0007). The executor passes its admitted graph directly to
the internal validator.

## Design notes

Keep a completed pass permanent for its immutable input and matching
environment. Identify a rule by function, never by the list containing it.
Retain proof only on an admitted parent (LLP 0016). An empty diagnostic list
alone proves nothing. Only the internal standard success result discharges
the executor’s standard check (LLP 0009). Test fresh arrays, subsets,
failures, interruptions and budget cutoffs separately.

Keep builtin dispatch descriptors weakly keyed by rule factory. Descriptors
contain static kinds and preparation functions, never validation contexts or documents.

The [rule context](../packages/validation/src/context.ts) maintains the
current schema position and indexes definitions and fragment references.
Each built-in rule declares its hook and AST kinds beside its check. Default
validation routes directly to the prepared checks in specification-rule order.
Configured built-ins adapt the same checks to guarded visitor hooks. For a
complete configured list, compare its factories and their order on each call.
A match uses that configured sequence’s kind index with its original context.
Build field and directive coordinates when a diagnostic or an argument
position needs one. Configured visitors run through the composed visitor
with independent traversal control and receive the owner coordinate in
their frame. Both schedules check argument names at the resolved input
position. A spread parameter with an invalid declared type still defines
its argument name. Each call has fresh context and rule state.

Keep the runner's additional rules separate from public replacement lists.
Prepare missing checks in one walk, using full paths and resolved owner
coordinates whenever visitors participate. Handle unknown fields and types
in those visitors. A visitor's Skip or Break must not suppress sibling
checks. Apply one error cap across the walk. Publish completed obligations
only after traversal returns normally (LLP 0016). Keep the path-free
schedule for standard validation alone.

Count operations and anonymous definitions while indexing fragments.
Share supplied names, first values and duplicate names on the active frame
when arguments or input objects need multiple lookups. Keep omission
distinct from explicit null and count authored entries for OneOf.

### Empty reference inputs at document exit

Reference checks reuse shared empty inputs when there are no references
to collect. Per-document operation and fragment relationships are computed
when the selected validation path needs them.
During standard validation with a runner admission policy, allocate a
fragment index on the first named fragment. For a fragment-free document,
built-in rules read a lazily initialized private index that stays empty.
Use a fresh index for standalone validation and configured rules.
When admission owns fragment summaries, reference checks share their ordered
spread arrays within that validation call. Preserve repeated and unknown targets;
admission counts each spread while reference rules retain their diagnostic order.
Record spreads and variable positions together. Include lexical binding
information for variables when fragment arguments are in use.
In built-in validation under standard grammar, read each operation’s
recorded variable uses directly when there are no named fragments.
Find used fragments by following spreads from all operations in one traversal,
then report unused fragments in definition order. Compute per-operation
closures only when variable checks need them. With no variable uses, report
unused definitions directly and skip reachability. Resolve each operation's
variable definitions and reachable usages once for the selected checks.
Retain at most the most recent shared root's usage sequence. Distinct
forwarding fragments can all reach the same large tail.
Keep fragment-local bindings separate. Bound pending diagnostics by the
error cap and format them only at their reporting hook.
Leave fragment-name uniqueness, unused-fragment and fragment-cycle rules
out of the standard fragment-free schedule. Keep checks for unknown
spread targets and inline-fragment conditions in that schedule.

### Field merge scope visitation

Build scopes from resolved fields and spreads as the validator visits them.
For fragment-free input, start at the first selection set with a possible
collision or spread. Include all children of participating fields.
For ordinary sets with at least four distinct leaf keys and no spreads,
retain resolved types in encounter order and build occurrence records only
if a parent pair or spread needs them. Preserve comparison accounting. Finish
admission before comparing occurrences. Charge each comparison before
consulting overlap or prior pairs. Use deterministic traversal order. Fragment-argument comparisons read lexical variable
identities from each occurrence’s binding when comparing arguments.
Scope visitation may deduplicate repeated work only when those bindings and
applicability agree. The default schedule uses a selection-shape gate where
the document can prove there are no conflicting response keys. Fragment
arguments use the scoped rules of LLP 0017.

### Fragment argument scopes

The fragment-aware check indexes the authored selection sets once. It
validates each independently and follows actual lexical bindings only
in one response scope or across fields with matching response keys.
Intern a fragment invocation by its name and canonical argument syntax
with local variable identities. Finish checking an authored response set
at its first decisive merge conflict, including incompatible invocations
of the same spread in merged child sets. Check other authored sets
independently. Use site identity for shape-only comparisons. For acyclic
fragment homes, reuse full comparisons when the two incoming bindings
have the same equality relationship and neither side can reconstruct
the other's incoming binding from below. A reachable lexical caller
chain retains its incoming identity. When whole-fragment reachability
finds such a chain, check whether the pair can reach it through matched
response keys and argument-bearing comparisons. A call under an
unrelated child cannot make the parent pair depend on its bindings.
Propagate that dependency from observed argument comparisons back
through matched keys, since a shape-only chain can share keys without
ever comparing a binding.

## Validation API

`validate(schema, document, options?)` returns native error records. The
options are `rules`, `maxErrors` and `scalars`. An explicit rule array replaces the
default schedule. An empty array or zero limit returns no errors. The count
must be a non-negative safe integer or `Infinity` (the default). Hosts that need both standard rules and
extra policy can set `validationRules` on `createRunner` (LLP 0016).
Pass the same resolved limits to bounded parsing and standard validation
for client-authored source (LLP 0018). Check labels and variable types
even when no field admission analysis is needed.
Field merging accepts two optional integration hooks. One is called
before each field-pair comparison. The other reserves work before
expansion, scope scans and fragment binding analysis. Use the authored
selection count on each scope to charge fields and spread edges together.
Reserve each reachable adjacency list before iterating it, including
edges to previously visited fragments. Either hook stops
validation by throwing. Without a hook the check makes no call. The
runner supplies its comparison ceiling in place of the comparison hook
and supplies no work hook, so runner admission counts comparisons only.
The shim supplies both hooks (LLP 0011).
Native default traversal
respects the schema's feature profile. The shim adapts rule hooks and result
shapes at its boundary (LLP 0011).
The runner's admission policy also bounds the list wrappers of each
variable definition (LLP 0018).

Keep the document and request inputs stable through validation, coercion and
execution. Reuse a runner-owned document's successful standard-validation
stamp only at the exact schema and rule boundary in LLP 0016.
Keep reference analysis on the rule context for that walk. Discard it
after validation.

## Unspecified readings

The pinned kit submits 13 unspecified vectors and records the validator's
readings separately from its graded verdicts.

| Vectors | Reading |
|---|---|
| `FieldSelectionMerging-valid-11` | Compare the string literal values, so quoted and block strings with identical values merge. |
| `FieldSelectionMerging-107` through `-110` | Compare literal kinds and values before coercion. An omitted argument differs from an explicit value. List structure and numeric kind are significant. |
| `FragmentSpreadIsPossible-19` through `-23`, and `-36` | Apply the formal possible-object intersection. An interface with no concrete implementations cannot overlap another condition or its own scope. |
| `AllVariableUsagesAreAllowed-valid-30` and `-64` | Apply the formal non-null position algorithm. A nullable variable with a non-null default may appear in the OneOf field position. |

## Published example readings

Spec §5.5.2.3.4 Example 169 describes an interface spread and omits
concrete implementations. The formal rule requires at least one common
possible object. The section test checks rejection without that object and
acceptance after adding an object that implements both interfaces. This is
the same reading applied to the unspecified intersection vectors.

Spec §5.8.5 Counter Example 198 uses a field omitted from the chapter's
schema examples. The section test supplies its non-null list argument so the
variable-usage rule can reject the nullable variable at that position.

Field merging marks comparison pairs before following child scopes.
An already-checked strict pair also subsumes an exclusive check. Each
individual scope checks its own pairs, so merged child scopes compare
the cross-scope pairs under the inherited exclusivity. Ordered spread-only
scopes can reuse the same occurrences. Fragment-name uniqueness is a
separate validation rule.

Literal checks account for singleton coercion through nested list types.
Unknown types are handled by the rules for the enclosing position.
SDL-only custom scalar values have no known coercion implementation.

### Custom scalar literals

Apply Spec §5.6.1 to constant literals when a scalar coercion hook is
configured. Validate the scalar at its input position, including nested
fields, list items, singleton list coercion and variable defaults. A hook
that throws or returns `undefined` produces a request error. A literal
containing variable references remains dependent on runtime inputs.
The graphql-tla SDL-only validation vectors accept arbitrary custom scalar
literals. Hook-backed validation is covered by separate native and shim tests.

Bind each successful constant to its typed position in the enclosing field,
fragment spread or variable default. Match object fields by name and list
items by index. Never index results by literal identity. Share the input
plan with execution only under the same scalar implementation. Keep static
rule completion independent of these bindings (LLP 0018). Independent
validation and execution calls have separate lifetimes.
On rejection, use the input coordinate or the scalar type for an
unattributed default. Derive coordinates on demand and use the ordinary
printer for visible literals. Skip formatting when the host masks a thrown
error, the shim returns the original GraphQL error, or a rejection only
signals that the error budget was exceeded. Preserve supplied locations. Never replay
source to locate an input.

Quote at most 1024 UTF-16 code units of a rejected literal's rendering in
its diagnostic and end a longer rendering with `... (truncated)`. A
rendering within the bound is complete and unchanged. Render lazily and stop
before splitting a surrogate pair. The printer's internal value prefix
writer stops at the first excess code unit. A block string may need a
scan of the whole value to choose delimiters and indentation. Escape
only the visible prefix with lookahead for a triple quote or surrogate
pair. Never reprint a child for each enclosing list or object. The bound belongs to the
diagnostic, so standalone validation, execution, the runner and the shim
share it (LLP 0011, LLP 0018). A hook's own error text is host-authored and
is embedded whole.

## Verification and completion

The strict kit checks rule verdicts. The
[composition model](../packages/validation/tla/README.md) covers shared
traversal and independent rule control. Source and published-example tests
cover error caps, merging, reference checks and experimental scopes.
