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
Keep the standard success array and the runner's validation cache hit
distinct from each other and from the shared empty AST list. Freeze these
shared results in development before exposing them.

Keep builtin dispatch descriptors weakly keyed by rule factory. Descriptors
contain static kinds and preparation functions, never validation contexts or documents.

The [rule context](../packages/validation/src/context.ts) maintains the
current schema position and indexes definitions and fragment references.
Each built-in rule declares its hook and AST kinds beside its check. Default
validation routes directly to the prepared checks in specification-rule order.
Resolve configured factories in caller order on each call, including
groups, subsets and repeated checks. Preserve their diagnostic order and
keep configured completion distinct from standard validation.
When every active rule is built in, traverse without paths and derive
owner coordinates on demand. Built-in checks may use frames only during
their hooks. Retain schema members for deferred diagnostics and input
positions. If any external visitor participates, expose
full paths, stable frames and resolved owner coordinates. Compose visitors
in order with independent traversal control. Check argument names at the
resolved input position. A spread parameter with an invalid declared type
still defines its argument name. Index parameters by fragment identity for
spread inputs and local uses. Resolve names to the first declaration and
retain required declarations in authored order for omission checks. Each call has fresh context and rule state.

Keep the runner's additional rules separate from public replacement lists.
Prepare missing checks in one walk. Handle unknown fields and types
in external visitors. A visitor's Skip or Break must not suppress sibling
checks. Apply one error cap across the walk. Publish completed obligations
only after traversal returns normally (LLP 0016).

Count operations and anonymous definitions while indexing fragments.
Preserve the first supplied value and report each subsequent duplicate
in authored order. Bound repeated scans of arguments and input fields
to short lists. Keep omission distinct from explicit null and count
authored entries for OneOf.

### Empty reference inputs at document exit

Reference checks reuse shared empty inputs when there are no references
to collect. Per-document operation and fragment relationships are computed
when the selected validation path needs them.
Share an empty fragment index only between built-in traversals of
fragment-free documents. Give external visitors a fresh index per call.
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
For operations entering a shared fragment, check operation uses first.
Group the entire ordered fragment closure by variable binding, input type,
default presence and OneOf requirement. Preserve first-use order for
undefined names. Link repeated occurrences within each fragment. Merge
those groups for the same ordered spread roots, keeping links between
fragments local to the closure so overlapping closures can differ in order.
For each compatibility rule, merge only the failing groups by authored
position. Keep duplicate failures and their original coordinates. Stop
at the rule's remaining error cap without scanning compatible repeats.
Retain only the latest closure’s ordered fragment groups
so forwarding fragments do not duplicate a shared tail.
Keep fragment-local bindings separate. Bound pending diagnostics by the
error cap and format them only at their reporting hook.
Leave fragment-name uniqueness, unused-fragment and fragment-cycle rules
out of the standard fragment-free schedule. Keep checks for unknown
spread targets and inline-fragment conditions in that schedule.

### Field merge scope visitation

Build scopes from resolved fields and spreads as the validator visits them.
For fragment-free input, start at the first selection set with a possible
collision or spread. Include all children of participating fields.
For ordinary selection sets containing only leaf fields with distinct response
keys, preserve resolved types and encounter order. Defer occurrence records
until a parent pair or spread needs them. Preserve comparison accounting. Finish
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

Use native indexed membership for subscription root fragment conditions.
Within one validation, summarize shared subscription selections once.
Keep only whether they contribute no response key, one particular key or
multiple keys. Propagate key changes and the presence of diagnostics
back to callers until stable, including around cycles. Share the traversal
stack across summaries and release parent links after propagation. Flatten inline
selections into the enclosing operation or named fragment’s diagnostic
sequence. Keep only local failures and the first spread of each reporting
target. Reserve targets in encounter order and expand them in stack order.
Stream failures directly to the reporter so the error cap ends replay.
Merge aliases by response key and stop at fields. Check
directives on spreads even when the target was already visited. Preserve
the order and multiplicity of directive and meta-field errors for each
operation, visiting each named fragment at most once per operation.
Keep the field merge budget independent of this rule.

`validate(schema, document, options?)` returns native error records. The
public options accept `maxErrors`, `scalars` and mutually exclusive rule lists.
Use `rules` to replace the schedule or `additionalRules` to append to the
standard checks. Keep `specifiedRules` public for explicit selection.
An empty replacement list or zero limit returns no errors. The count
must be a non-negative safe integer or `Infinity` (the default).
Hosts can also append rules through `additionalRules` on `createRunner` (LLP 0016).
Pass the same resolved limits to bounded parsing and standard validation
for client-authored source (LLP 0018). Check labels and variable types
even when no field admission analysis is needed.

Shorten long document names in generated messages. In built-in structure
and reference visitors, use `documentName` for names and type conditions.
Preserve lookup keys, schema names, coordinates and custom rule messages.
Apply the same name and scalar excerpts in the shim, where GraphQL.js may show the
full name or embedded message. Keep explicitly thrown GraphQL errors
intact in the shim. Count all native messages and coordinates, including
custom rules and scalar rejections, against the text budget independently
of `maxErrors`.
Reserve space for `Validation aborted.` and stop at the first overflow,
even when every preceding error is distinct. Never certify interrupted
checks. The shim applies its own error count policy (LLP 0011).

Use the same document-wide merge work budget for standalone validation,
the runner and the shim (LLP 0011). Charge comparisons before memoization.
Reserve expansion, scope scans and fragment binding analysis before
retaining results. Charge each scope's authored selections, including
edges to previously visited fragments. The runner's comparison ceiling
applies independently. On work exhaustion return only `Validation aborted.`
and publish no completion proof.

Respect the schema's feature profile in native default traversal.
Adapt rule hooks and result shapes at the shim boundary. Define the
shim's `@defer` and `@stream` checks independently for every schema
and match native incremental validation (LLP 0011).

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

Check singleton coercion through nested list types. Compare variable and
position wrappers iteratively, including implicit list promotion.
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

Bound the quoted literal and the embedded hook message independently.
End each shortened prefix with `... (truncated)`. A
rendering within the bound is complete and unchanged. Render lazily and stop
before splitting a surrogate pair. The printer's internal value prefix
writer stops at the first excess code unit. A block string may need a
scan of the whole value to choose delimiters and indentation. Escape
only the visible prefix with lookahead for a triple quote or surrogate
pair. Never reprint a child for each enclosing list or object. The bound belongs to the
diagnostic, so standalone validation, execution, the runner and the shim
share it (LLP 0011, LLP 0018). Preserve the original cause.

## Verification and completion

The strict kit checks rule verdicts. The
[composition model](../packages/validation/tla/README.md) covers shared
traversal and independent rule control. Source and published-example tests
cover error caps, merging, reference checks and experimental scopes.
