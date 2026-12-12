# LLP 0018: Runner security defaults

**Type:** Guide\
**Status:** Active\
**Systems:** Parser, Schema, Validation, Execution, Runner, Shim\
**Related:** LLP 0002, LLP 0005, LLP 0006, LLP 0007, LLP 0008, LLP 0009, LLP 0010, LLP 0011, LLP 0013, LLP 0015, LLP 0016, LLP 0017

## Construction and scope

Accept one optional `security` object at `createRunner` and
`createWebSocketRunner`. Resolve both with the same internal policy
constructor. Fetch, Node and `runOperation` use the same normalized policy
when they use the same runner. A decoded caller supplies an envelope,
context and an abort signal. Policy and validation callbacks are fixed at
construction.

The policy contains `limits` for source and document work, `introspection`
for schema introspection, `deadlines` for live work, `http` for HTTP adapter
checks and `maskErrors` for emitted GraphQL errors. Default omitted
properties individually. Copy and deeply freeze boundary values, including
coordinate override records. Normalize internal lookup structures once and
keep mutable interfaces private. Reject unknown coordinates and configuration
keys. Numeric settings accept positive safe integers and `Infinity`. Reject
zero, negative, fractional and non-numeric values at construction. An
infinite ceiling disables its check. An infinite deadline arms no timer. For
a pagination default, infinity means supply no runner default and requires
an independently finite effective size before I/O when a maximum is set.

Apply defaults whenever a native runner accepts client-authored text. Use
the trusted manifest for first-party IDs. A trusted runner admits the matching
registered source under its schema and profile at construction, with
standard validation, configured admission callbacks and planning as in
LLP 0015. Manifest entries control which first-party operations can
introspect. Trusted source skips open-text demand ceilings. Transport
limits, explicit introspection denial, execution deadlines, input policies
and masking still apply. Unknown IDs follow the existing rejection path.
Resolve the introspection mode to `bounded` for open source and `manifest`
for trusted admission. Accept `deny` for either. Reject `manifest` on an
open runner and `bounded` on a trusted-only runner at construction.
Keep standalone native parsing and validation unlimited by default. Use
rule factories for host-specific additions and preserve `validationRules`
ordering, context and hit behavior. This policy is shared internally across
entry points in [the runner](../packages/runner/src/index.ts) and
[WebSocket adapter](../packages/runner/src/websocket.ts).

## Admission pipeline

### Adapter

Check the HTTP request target before parsing parameters. Count bytes in the
path and query, including percent escapes. Count the original target as
received by Node and the serialized target visible to the Fetch Request.
Raw wire enforcement before Fetch URL normalization stays with the host.
Reject above 8,192 bytes with HTTP 414. Reject a declared length above
1,048,576 bytes with HTTP 413 before reading the body. For bodies with
unproved framing, count actual bytes as chunks arrive and return HTTP 413
on the first chunk that crosses the ceiling. Cancel the Fetch reader or
discard unread Node data while preserving the reply. Check the ceiling
before decoding JSON.

Apply the Node runner's body ceiling before admitting the operation for
every method, including GET and HEAD. Count unproved framing as bytes
arrive even if the method will not use the body. Do not decode an ignored
body as GraphQL input. A Fetch Request can expose bodies on other methods
but its constructor rejects bodies on GET and HEAD. A host that receives
raw HTTP before constructing a Fetch Request owns limits on bytes it
discards there.

Require a nonempty `GraphQL-Require-Preflight` request header on GET and
HEAD, including trusted IDs. Validate any configured replacement as a
browser-settable, non-CORS-safelisted HTTP header name. Reject an absent
header with HTTP 400 before GraphQL work. HEAD can execute a query and
suppresses the response body. Existing method and media admission still
apply, including HTTP 405 for mutations via GET or HEAD. Hosts set CORS
and handle preflight OPTIONS. Decoded callers own checks on the wire
request they decoded. WebSocket hosts own origin checks and frame and
connection quotas. The WebSocket runner enforces the same operation policy
on accepted envelopes. See HTTP §4 and §5.4 and LLP 0016.

Use the Node adapter’s parsed Content-Length for the declared-size check.
When the raw HTTP/1 header view confirms one matching Content-Length
and no Transfer-Encoding, Node bounds the body before it reaches the
reader. Use that framing proof to skip counting each chunk. Keep actual
byte counting when the raw header view may be truncated, framing is
ambiguous or the request uses chunked transfer coding. Reuse the
accumulated bytes when concatenating a counted body. Fetch Requests can
pair an independent body stream with the header, so keep counting their
actual bytes. See [HTTP body framing](../docs/support/http-spec-sections.md#body-framing).
Carry an origin-form target as an absolute string through native
dispatch and parse it when a consumer needs the URL. Parse absolute-form
targets at entry to reject credentials.

### Parser

Check exact decoded source length during parsing. A private FIFO hit
already proves the source passed. Check length before probing a
host-supplied cache.
The ceiling is 262,144 UTF-16 code units. Count at most 5,000 significant
tokens as the shared cursor advances to its next lookahead. Ignore
whitespace, comments, BOM, commas and end of input. A complete string or
block string is one token. Bound syntactic nesting at 128 simultaneously
active grammar constructs. Charge a recognized opening delimiter
before descent, and release its nesting slot when consuming the closer.
Include selection sets, argument and variable lists, value lists and
objects, and nested type references. If syntax fails with an unconsumed
opener in lookahead, apply its nesting ceiling before reporting the
syntax error. If that lookahead exceeds both budgets, report the token
ceiling at its position. GraphQL output depth is a separate validation
measure.

Use a distinct limit rejection from syntax failure. Only an eligible
syntax failure can trigger the existing fragment-arguments grammar retry.
A retry uses the same effective profile and ceilings, and checks the token
and nesting limits on its own traversal. Treat identical source tokens
across attempts as one logical token sequence. Keep the successful bounded
parse as the source of reusable proof. See LLP 0006 and LLP 0017.

### Validation

For a runner-owned standard parse without fragment definitions or spread
syntax, use the cursor's token count, peak syntactic nesting and largest
directive group to rule out static limit violations before the walk.
A terminal lookahead may add one to the token upper bound. The parser
ceiling still counts significant tokens only.
A selection uses at least one token, an alias at least three and a
directive at least two. Nesting bounds field depth, bounds repeat count
by one less and bounds list depth when multiplied by the greatest schema
field list width. Compare these depth bounds against the strictest
applicable default or coordinate override. Without spread syntax, the
authored root selection count bounds distinct response keys. Use exact
counters where a bound cannot rule out a violation, including for
fragment-bearing documents, grammar retries, bounds that exceed the
parser's packed representation and documents without owned parser facts.
Always enforce introspection denial, the field-merge comparison budget
and the validation error cap independently of these bounds.

Count directives and selections that require exact checks during the
standard validation walk, using its resolved fields and schema
coordinates. Count
directives across the source document, including definitions and unused
fragments. Limit the document to 50 occurrences and any attachment site
to eight. Keep an authored count for each definition and record named
spread edges as the walker visits them. Keep standard diagnostics for cycles, missing targets and independent
validation errors within the cap. Skip document-wide merging when the
spread graph contains a cycle or missing target.

For each operation, sum expanded selection occurrences across its
reachable fragment graph. Charge fields, inline fragments and spreads,
with repeated spreads charged at each use, including occurrences guarded
by directives. Use a bottom-up saturated sum on the DAG, with an overflow
sentinel, and stop above 100,000. Keep counters and traversal scratch
request-local. Never materialize the expanded tree. Finish the graph
checks before field merging. Apply the same ceiling to any unselected
fragment definition that validation processes independently.
See Spec §5.5.2.2 and LLP 0008.

Apply static limits to every operation in a client document. Compute
field depth, list depth, and repeat counts on the existing validation
frame for each nested field. When a document contains named fragments, propagate caller budgets
through the authored graph after the occurrence count. For ordinary and
introspection paths separately, combine the maximum depth, list depth
and repeat count for each coordinate before processing a shared fragment.
Each coordinate check is independent, so it uses its own maximum even
when the maxima come from different operations. Do not replay expansion
when the occurrence ceiling is disabled.
Count every expanded alias before merging, even if its response key
duplicates another or a directive skips it. Allow 30 aliases per operation.
Count distinct root response keys after root fragments, before runtime
directives. Allow 50 for queries and 10 for mutations. Keep the spec rule
for subscriptions. Union bounded sets of distinct fragment root keys
bottom-up without expanding the graph. When the authored root fits the ceiling, start collecting only
on reaching a root inline fragment and seed the preceding field keys.
Use schema output types to measure height along each selection
path. Count fields for depth, list wrappers for list depth and subsequent
occurrences of the same schema field coordinate for self-reference. Count
the first field as depth one. Non-null wrappers, fragment boundaries and
aliases do not increase those counts. Default ceilings are 12, 4 and 1.
Compile list widths, introspection entry points and coordinate overrides
once per runner against its schema. Resolve the field and its policy in
one field-name lookup in the current parent type's compiled scope. Use
separate scope entries when parent types share a field definition.
Carry inherited list depth and introspection state on the walk frame.
Evaluate applicable branches for abstract types conservatively without
executing a runtime type resolver or reading request variables.
Use the admitted walk result to hold the policy counters. Size nested
validation frames for their path fields when the frames are created.
Allocate error storage when validation first reports an issue.

For permitted `__schema` and `__type` subtrees on open endpoints, apply
depth 15, list depth 3 and self-reference 2 in that subtree. Allow nine
self-references at `__Type.ofType`. Count depth from the introspection
root field. Keep general document budgets in force. `deny` rejects
`__schema` and `__type` even at manifest admission. Always allow
`__typename` under ordinary validity and resource limits. Use schema
field identity so aliases cannot bypass the rule.

Charge each actual field-merge comparison before it runs, including
comparisons skipped later by type overlap or cache checks in the comparison
path. Share the 100,000 comparison budget across the entire validation of
a client document. Keep one 20-error budget across native policy, standard
and configured validation passes. Stop at the cap. Return the limit
diagnostic for a work-limit rejection, within the same cap. Configure
callbacks to run after native policy and standard validation succeed and
on every otherwise eligible ordinary request. Preserve their standalone
and trusted-admission semantics. See Spec §5.3.2 and LLP 0008.

### Before execution

Select the operation and start its applicable operation deadline before
input preparation. Coerce variables and apply request-dependent input
policy with request-local state. Declare pagination and bulk-ID policies
against schema field coordinates at schema construction. Check declaration
coordinates, argument types and bounds once. A page declaration names the
integer size argument. Preserve GraphQL coercion and its declared defaults.
Apply a service default of 20 to a page size absent or null after coercion.
Clamp a nonnegative effective page size to 100 before invoking the
resolver. An explicit zero size stays zero and a negative size is an input
error. A bulk-ID declaration names its list argument. Reject a list above
50 entries without truncating it. Use per-field overrides. Ensure declared
policies cover every input controlling the backend page size for that
field. Resolvers receive the effective values using existing signatures.
A field with no declaration keeps its usual arguments.

Opt in to weighted costs with schema-owned field weights and a finite
operation ceiling. Sum weights for selected work with list multiplicity
from declared effective sizes. Where a safe finite multiplier cannot be
inferred, require a declared bound or reject the costed operation.
Conservatively bound unresolved type branches and conditional delivery.
When checking only input policies without fragment argument bindings,
visit each selection scope and concrete type once per request.
Resolve costs and applicable input policies before invoking any field
resolver, including before the first mutation write. Include declared
fields reached via fragments and incremental selections. Reuse those
request-local coerced inputs at execution, including fragment bindings.
Keep schema-owned declarations separate from AST proofs. See LLP 0007,
LLP 0009 and LLP 0010.

### Execution and delivery

Use a monotonic deadline and compose its abort signal with the caller or
transport signal. Default to 15,000 ms for queries and 60,000 ms for
mutations, including defer and stream from the originating operation.
Keep a numeric absolute deadline for ordinary decoded operations and
HTTP operations without a context factory or incremental delivery.
Check it before publishing timed-out work. Allocate a deadline scope when work
suspends or when context preparation or incremental delivery needs it.
Arm a timer only for pending work. Check the same absolute deadline
when pending work fulfills or rejects, even if its timer has not fired.
Take the entry sample before input preparation and the exit sample after
synchronous execution for a direct scalar root. Other execution checks the
clock at dispatch and completion boundaries. Use `performance.now()` in the same
monotonic clock domain as asynchronous expiry. Skip both samples when the
deadline is `Infinity`. Leave optional phase measurements at their own
boundaries.
No payload or patch restarts that deadline. Start a 15,000 ms event
deadline when a subscription source yields an event for execution. Carry
it through that event's incremental work. The caller signal covers source
startup and idle time between events. Use event-local signals where events
overlap. Keep backpressure and cancellation through iterator cleanup.
On timeout abort in-flight work, suppress its late results, finish the
affected operation or subscription once and clear timers. Cancellation of a
caller that has disconnected requires no reply. Deadline delivery is
cooperative and does not preempt synchronous JavaScript or reverse writes.
Return input overruns from context, variable or argument coercion, or
input-policy preparation without `data`. Once streaming has started, use
the existing incremental framing rather than rewriting the response status.
On execution expiry keep already completed values, including before the
first payload. Give each unfinished field a timeout error with its response
path and null it using ordinary non-null propagation. Close unfinished
deferred work and list sources, and retain the data already delivered.
Capture unfinished positions from the request's pending work only on
expiry. Do not retain timeout state across executions.
See LLP 0009 and LLP 0010.

Classify errors where they enter the runner. Engine-controlled syntax,
validation and input diagnostics can be sent to clients. An unexpected
resolver, scalar hook, context or downstream failure gets a generic
message when masking is enabled. For example, an invalid scalar literal
retains its validation phase and locations. A thrown unmarked hook error
can supply a cause to the host. Use the generic `Invalid GraphQL input.`
message for unmarked scalar failures in validation or input coercion.
Treat application-supplied errors as exposable only when
explicitly marked by trusted application code. A GraphQLError class or an
extension code conveys no permission. Mark only the individual error with
`markSafeError(error)` and authorize its message and deliberately safe
extensions. Use a private identity marker on the value or a host-owned
wrapper. Keep raw causes, stack traces and arbitrary extensions out of
default wire errors.

Give host formatters and diagnostics access to the original GraphQLError
and originalError where those exist, or the native record and its cause.
Retain that cause through the native error-access mechanism. Apply masking
after host formatting at the output boundary, including formatter-created
errors, and before serialization. Pass successful results and patches
through without a masking copy. Keep the default mask on decoded results
too. Classify formatter exceptions as host failures. A host can opt out
explicitly. Preserve partial data, locations and error paths, envelopes
and patch indices. Cover initial results, deferred and streamed patches,
completion entries, subscription events and WS operation errors.
[Native errors](../packages/errors/src/index.ts) and the
[shim bridge](../packages/graphql-js/src/error.ts) define the existing
host-side cause boundary.

## Reuse proof

Use the existing bounded FIFO and immutable ASTs. Keep 256 slots, an exact
source key in the fixed-profile FIFO, and reparse on promotion. Write
neither a key nor an AST on parser rejection. First-seen request-local
documents do not become reusable proof. A positive parser proof travels
with a runner-owned deeply frozen AST and attests to exact source,
effective parser profile and normalized policy identity. Copy the packed
lexical upper bounds, when present, into that frozen document. Bind the
source without retaining a second encoded copy. A host cache lookup can only
reuse an AST if its private proof matches all three. Reparse supplied
source on a missing or foreign proof. Tokens and source lengths cannot be
recovered from a host-provided AST.

Attach a positive static validation stamp only after successful standard
validation and all static policy checks. Bind it to the parser proof and
the exact schema identity, held weakly. Treat a different policy identity,
source, profile or schema as a miss for the corresponding proof. Keep
configured callbacks and custom-scalar hooks on their existing per-request
path for client-authored source, with no validation stamp. Keep
registration's existing treatment of those hooks. Do not stamp failed or
partial validation. Store no request values, mutable counters, deadline,
input-policy outcome or masking outcome in either proof.

Enter shared planning from HTTP only through the existing
standard-validation stamp-hit progression on the default runner FIFO.
Check the exact selected operation and schema in the shared executor
plan (LLP 0009). Do not treat an executor plan as an admission proof. Keep current exclusions for host caches,
configured rules, scalar hooks, WS, trusted IDs and incremental
execution. Measure admission separately from reuse. Recompute variable
coercion, conditional inclusion, abstract resolution, input and cost
policy, signals and delivery per request. Neither the policy nor its
proofs introduce a second document cache. See LLP 0005, LLP 0009,
LLP 0015 and LLP 0016.

## Rejection and delivery

| Check | Native phase and shape | HTTP and WebSocket delivery |
|---|---|---|
| Oversized target or body, missing preflight header | Adapter rejection. Fixed message and no GraphQL result. | Plain 414, 413 or 400 respectively. HEAD has no body. |
| Source, token or syntax nesting ceiling | `parse`. Request error with `errors` and no `data`. Include a location when the parser has one. | 400 for a single HTTP reply. WS operation error. |
| Document budgets, introspection denial or validation | `validation`. Request error with source locations where available and no `data`. | 422 for a single HTTP reply under the default runner status contract. WS operation error. |
| Input policy or weighted cost rejection | `input`. Request error with no `data` and no resolver execution. | Default 422 for a single HTTP reply. WS operation error. |
| Deadline after selection, during input preparation or coercion | `input`. Request error with no `data`. | 408 for a single HTTP reply. WS operation error. |
| Execution deadline or unexpected field failure | `execution`. Keep completed values, null unfinished fields with their response paths on timeout, and apply normal null propagation. | Existing single-result status of 294 when data and errors are present. Once streaming starts, use its payload and terminal messages. Subscription events with errors use the execution-result channel. |
| Host failure without a GraphQL result | Transport failure, or a rejected decoded promise for a host programming failure. Preserve host cause. | Generic 500 before a reply. After output starts, close through the transport's failure path. |

Keep LLP 0016 media negotiation, accepted SSE and multipart framing for
request errors, and protocol-specific completion. Once headers are sent,
do not rewrite their status. For policy rejections use stable
`errors[].extensions.code` values from the public contract. Keep public
messages bounded and avoid echoing untrusted source or downstream text.
A truncation at the validation error budget needs no extra error entry.

## Shim boundary

Add `MaxIntrospectionDepthRule` to the shim's `specifiedRules` at the
pinned GraphQL.js 17.1.0 position, with that rule's traversal semantics,
message and locations. Preserve explicit rule replacement and parser and
validation options, including their current defaults and error shape.
Check parser-owned native documents for schema introspection fields when
a copied rule list leaves the depth rule as its sole shim visitor. When
neither field is present, omit the public AST traversal.
Keep native service ceilings, masking, input policy and deadlines out of
implicit shim behavior. See LLP 0011 and
[shim validation](../packages/graphql-js/src/validation.ts).

## Benchmark and release checks

Compare a baseline runner and the security-policy build on the same
schema, inputs, Node versions and harness. Report ops/s, CPU and
allocations per request, retained heap after GC, and rejection latency
including p99. Keep paired windows, report intervals and record cache,
stamp and recipe eligibility for each row. Measure decoded first to
separate service checks from wire overhead. Repeat adapter and WS
end-to-end paths and verify the decoded and wire rejection shapes.

- Measure first sight, promotion, standard stamp hit and recipe hit as
  different transitions. Include a no-cache control and a long unique
  valid stream larger than the FIFO. Compare policy-enabled and explicitly
  disabled ceilings. Probe host cache and trusted-ID behavior separately.
- Include an invalid syntax stream, invalid documents that exercise the
  error cap, and a valid large single token with lengths below, at and
  above the source ceiling. Test both proposal-grammar success and parser
  limit rejection with a retry-attempt count.
- Probe just below, at and above every budget. Include wide operations,
  repeated fragments and merge conflicts. Measure counts and heap to
  verify bounded DAG work and timely cutoff. Include distinct directives,
  aliases, output list nesting and very large bodies arriving in chunks.
- Before release, run representative production codegen-heavy manifests
  as open source and as registered IDs. Run standard tooling introspection
  with fragments and full type-reference nesting and record headroom.
  Exercise bounded and denied introspection, manifest control and
  `__typename`. Record which defaults reject real operations before
  adopting them as release defaults.
- Exercise successful pagination and bulk-ID inputs plus rejects before
  resolver I/O. Measure masked errors on initial and incremental results
  and WS subscription events. Exercise deadline and disconnect races for
  deferred, streamed and subscription work, including late results and
  iterator cleanup. Run the normal conformance, model and shim gates
  alongside the runner suite. See LLP 0013.

### Release corpus

Probe representative manifests with validated schemas and each operation's
transitive fragments. Separate authored and server text when client-only
directives differ. Exercise open admission and trusted registration under the
same policy. Include tooling introspection with fragments, optional metadata
and full type-reference nesting; probe its overrides separately.

### Corpus limit headroom

Measure every static budget independently and together so one rejection cannot
hide another. Count each list wrapper, including multiple wrappers on one field.
Test ordinary list depth four and explicit overrides for deeper paths; test
introspection depth and `__Type.ofType` re-entry overrides separately, including
rejections when too small. Corpus headroom is not a universal safe minimum;
transport and deadline ceilings also need wire/resolver measurements.

### Policy costs on hits and misses

On a validation-stamp hit, reuse the parser and validation verdict.
Skip token accounting, selection accounting and field-merge checks.
Resolve the decoded execution schema and operation deadlines when creating
the runner. Sample the monotonic clock at entry and at completion to catch
synchronous overruns. An ordinary synchronous success allocates no deadline
scope, controller or timer and does no error masking work. The transport
still monitors connection cancellation.

A source miss counts significant tokens as the shared cursor advances
and syntax nesting as the grammar consumes delimiters. Pass the packed
upper bounds on the fresh AST without a separate proof allocation. Skip
allocating the admission walk when the bounds discharge all its checks.
Apply these same bounds to source accepted by `runOperation`.
For exact checks, reuse the compiled field information and store path
state on the validation frame. Carry the repeat count from the nearest
matching ancestor. Derive diagnostic coordinates when an argument position
or diagnostic needs them (LLP 0008). Carry the parser's packed bounds
when promoting the exact source to a frozen FIFO document, so its first
validation can use the same conservative proof. Subsequent requests
reuse the standard validation stamp when eligible.

On the Multi-root random probe, all 49,902 validations across 50,000
requests discharge the admission walk with parser bounds. This
includes 3,047 FIFO promotions of the exact parsed source.

A runner-owned parse in the standard grammar proves that the document
does not require fragment arguments. With standard validation and
ordinary execution, pass the selected operation to the executor so it
can reuse both facts. Standalone validation and execution still check
caller-supplied documents.

### Parser throughput

Measure token-only, nesting-only and combined ceilings against the same
parser/source baseline in mirrored pairs with equal warmup on each supported
Node runtime. Leave the other ceiling infinite in isolated arms. Measure the
complete parser so optimization effects remain included.

### Admission allocations

Measure the default and static-admission-off routes with allocation
sampling in both orders. Use the same process warmup and workloads.
Skip the admission walk allocation when parser bounds discharge its
checks. Use one result object for the exact walk and its policy state.
Size nested frames for their policy fields when they are created. Allocate
fragment facts and graph traversal scratch for named fragments only.
Allocate distinct root keys when the authored shape can exceed the
root ceiling. Carry the field-merge limit as a number. Create the
comparison counter only when the merge check runs. Allocate error storage
and its validation-local cutoff on the error path.
Use the standard validator's private empty fragment index until there
is a named fragment to index (LLP 0008).

### Policy control measurements

Compare enabled policy with one disabled group in mirrored pairs. Static
admission controls include validator allocation and optimization. Separate
fixed-length and chunked Node uploads. Fetch with an infinite body ceiling
selects the platform reader, so that control changes both reader and ceiling.
Attribute costs with independent CPU and allocation profiles.

Preserve entry and completion clock samples: synchronous work may never yield
to timers. Use the same monotonic millisecond domain for comparisons and
asynchronous expiry. Isolate two reads, one deadline addition and one
comparison when measuring clock overhead.

### Deep 18 host policy

Use the same successful workload on the baseline and with the following
opt-in policy. The fixture traverses `Widget.child` 17 times and selects
`Widget.id` at field depth 19. The recursive coordinate admits 16
re-entries. The terminal selection needs a depth override too.

```ts
security: {
  limits: {
    coordinateOverrides: {
      'Widget.child': { maxDepth: 18, maxSelfReferences: 16 },
      'Widget.id': { maxDepth: 19 },
    },
  },
}
```

### Default-on benchmark results

Confirm every default-policy row against a matched baseline under LLP 0013's
contention filter. Use fresh text and random-document pools independently.
Report arm medians, paired 95% throughput intervals and paired reciprocal-rate
latency differences. Apply the release gate per row. Compare policy arms
within each block; a fixed-framing Node POST and an infinite-body control
use different framing proofs even when they share the collector.

### Shim scoreboard

Run LLP 0013's packed scoreboard against stock in both orders on each
supported runtime. Match launch path, heap settings and timing windows.
Record major collections and p99 for tree-in-list HTTP. Measure first
validation with a copied `specifiedRules` list separately, including retained
heap per document after collection. Use the same native AST provenance as
the packed HTTP row.

## Public contract

| Surface | Name and default |
|---|---|
| Constructor option | `security` |
| Policy type | `RunnerSecurityPolicy` |
| Static group | `limits` |
| Source ceiling | `maxSourceCodeUnits` · 262,144 UTF-16 code units |
| Lexical ceiling | `maxTokens` · 5,000 significant tokens |
| Parser depth | `maxSyntaxNesting` · 128 active grammar constructs |
| Output depth | `maxDepth` · 12 fields |
| List depth | `maxListDepth` · 4 list wrappers |
| Coordinate recurrence | `maxSelfReferences` · 1 re-entry |
| Coordinate override map | `coordinateOverrides` · schema field coordinate keys with `maxDepth`, `maxListDepth` and `maxSelfReferences` overrides |
| Alias ceiling | `maxAliasesPerOperation` · 30 expanded alias occurrences |
| Document directive ceiling | `maxDirectivesPerDocument` · 50 AST directive occurrences |
| Site directive ceiling | `maxDirectivesPerLocation` · 8 occurrences at one attachment site |
| Query root ceiling | `maxQueryRootKeys` · 50 distinct response keys |
| Mutation root ceiling | `maxMutationRootKeys` · 10 distinct response keys |
| Expansion ceiling | `maxExpandedSelections` · 100,000 occurrences per operation |
| Merge ceiling | `maxFieldMergeComparisons` · 100,000 comparisons per document |
| Validation error ceiling | `maxValidationErrors` · 20 returned errors |
| Introspection group | `introspection` |
| Introspection selector | `mode` |
| Open mode value | `'bounded'` · default on open endpoints |
| Trusted mode value | `'manifest'` · default for registered-ID endpoints |
| Denial mode value | `'deny'` · reject schema meta-fields, allow `__typename` |
| Introspection ceilings | Reuse `maxDepth`, `maxListDepth`, `maxSelfReferences`, `coordinateOverrides` · 15 fields, 3 wrappers, 2 re-entries and `__Type.ofType` 9 re-entries |
| Deadline group | `deadlines` |
| Query deadline | `queryMs` · 15,000 ms |
| Mutation deadline | `mutationMs` · 60,000 ms |
| Subscription deadline | `subscriptionEventMs` · 15,000 ms per event |
| Adapter group | `http` |
| Body ceiling | `maxBodyBytes` · 1,048,576 bytes |
| URL ceiling | `maxRequestTargetBytes` · 8,192 encoded bytes |
| Header option | `preflightHeader` · fixed at construction |
| Default header | `GraphQL-Require-Preflight` |
| Masking switch | `maskErrors` · true |
| Safe-error marker | `markSafeError(error)` · returns an exposable error for the host to throw |
| Schema builder declaration | `fieldPolicies` · coordinate-keyed immutable metadata |
| Page declaration | `pagination` |
| Page size argument | `sizeArgument` · schema argument name |
| Default page size | `defaultSize` · 20 items |
| Maximum page size | `maxSize` · 100 items |
| Bulk declaration | `bulkIds` |
| Bulk list argument | `argument` · schema argument name |
| Bulk list ceiling | `maxIds` · 50 list entries |
| Cost weight | `costWeight` · integer units per field occurrence before list multiplication, omitted means unit weight |
| Cost ceiling | `maxOperationCost` · weighted units, default `Infinity` |
| Work-limit error code | `OPERATION_LIMIT_EXCEEDED` |
| Introspection error code | `INTROSPECTION_DISABLED` |
| Input policy error code | `INPUT_LIMIT_EXCEEDED` |
| Deadline error code | `OPERATION_TIMEOUT` |
| Masked error code | `INTERNAL_SERVER_ERROR` |
| Shim rule export | `MaxIntrospectionDepthRule` matches the pinned compatibility surface |

## Model coverage

- [Admission proof](../packages/runner/tla/admission-proof.ts) isolates
  ownership and the exact-source, profile, policy, schema and selected
  operation requirements. It checks that a skipped counter has an owned,
  conservative bound within the ceiling, without fragment expansion.
  Configured rules prevent a stamp hit.
  [Registration](../packages/runner/tla/registration.ts) still requires a
  matching digest, a planned operation and the current schema.
- [Budget cutoff](../packages/validation/tla/budget-cutoff.ts) checks shared
  fragment expansion, spending before a comparison and the final validation
  error. [Composition](../packages/validation/tla/composition.ts) retains
  independent-rule traversal equivalence for uncapped validation.
- [Delivery deadlines](../packages/execution/tla/delivery-deadline.ts)
  check expiry after work starts, terminal error delivery, interaction
  with disconnect, suppression of late output and exactly-once close.
  [Cancellation](../packages/execution/tla/cancel.ts) and
  [SubscriptionOverlap](../packages/execution/tla/subscription-overlap.ts)
  retain subtree, ordering and accepted-event invariants. Check stream
  byte counting and protocol error shapes in the runner suite.
