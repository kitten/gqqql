# LLP 0002: Using LLP

**Type:** Guide\
**Status:** Active\
**Systems:** Documentation, Workflow\
**Related:** Independent

An LLP is a numbered document that owns a durable decision. It tells a
maintainer what behaviour to preserve, why it matters and how to check it.
The adopting repository chooses its owners, paths, commands and review rules.

## Set up a repository

1. Create a single `llp/` directory. Put active documents directly inside it.
   Name the index that holds source attribution and dated upstream revisions.
   Use `llp/references.md` if the local checker permits unnumbered files.
2. Give contributors one entry point that explains when to read and update
   an LLP. Link from a subsystem index to the owner of each contract.
3. Start with the project's boundaries and setup. Add a separate document
   when a decision has its own audience, verification procedure or lifespan.
   Extend an existing owner for a narrower change.
4. Choose an unused four-digit number. Keep it for the life of the decision
   and retire it with the document. When importing a guide, resolve number
   collisions once and update its references. A private contributor handbook
   can keep reusable methods unnumbered outside the published index.

Use `NNNN-slug.explainer.md` for what a system promises and why. Start with
who acts, under which conditions and what an observer can see. Use
`NNNN-slug.guide.md` for a procedure. Give prerequisites before each step
and the expected result beside it. Keep headings stable.

```md
# LLP NNNN: Closing a resource

**Type:** Guide\
**Status:** Active\
**Systems:** Resource lifecycle\
**Related:** Independent

## Closing

Concurrent callers share one cleanup operation. Starting it twice can
release a resource after another caller has acquired it. In the test
named "concurrent close shares cleanup", suspend cleanup and call close
twice. Expect one start and no completed calls before release.
```

## Documentation authority

Give each decision one owner. Group rules by behaviour even when several
modules implement it. A specification defines external behaviour. An LLP
records the adopted interpretation, tradeoffs and justified exceptions.
Separate what a source requires, what a check observed and what the
project decided. READMEs explain usage and route readers to those owners.

Keep a reusable method independent of package names, workspace paths,
fixtures and release policy. Record the local application separately and
link from it to the method. A reader copying the method should be able
to identify every input they need to supply.

Before importing a method into an existing collection, list the local
rules it would replace and the readers and tools that use them. Preserve
stronger requirements in their local owner. Check references from source,
generated indexes and published examples as well as Markdown links.
Keep local anchor aliases and source attribution checks in the adopting
repository. Compare the evidence a reader can retrieve before and after
the move, including from any installed package. If examples supply citations
to a generated index, compare the returned citations for every affected
claim. A link can still resolve after its evidence has disappeared.

## Connect claims to evidence

Give a rule a stable heading or identifier. Name the test, model property
or other check that could contradict it. From the check, point back to the
rule. A source reference, test registration or shared index can carry that
link. Follow it in both directions when either side changes.

Distinguish what the model checks, what the implementation tests exercise
and what rests on prose alone. A rule may need several checks. In the
closing example, counting starts checks ownership. Establishing eventual
completion also requires assumptions about the cleanup operation.

Keep the evidence needed to apply or challenge the decision. This includes
relevant inputs, bounds, counterexamples, source revisions and observation
points. Keep a count if it defines a limit or justifies the conclusion.
Leave incidental timings, retries, progress reports and unrelated findings
in the handoff. If readers receive a subset of the repository, check that
they can still follow the evidence for claims in that subset.

## Workflow

Read the governing document before changing behaviour. Update the contract
and its evidence in the same change. For a refactor, check that the existing
contract and evidence still apply. Keep the active text about the current
system. Leave superseded decisions in history.

When shortening an LLP, compare the claims before and after. Preserve who
acts, action order, negation, quantifiers, the direction of implications
and any fairness assumptions. An enabled action may never run. A result
for one build or finite trace applies only within its stated scope.
Retain exceptions and limits beside the claims they qualify.

## References

Cite a non-obvious invariant near its implementation with a sparse reference
such as `@ref LLP NNNN#closing`. Substitute the owning number and anchor.
A checker may read literal references inside examples. Move the reference
when ownership moves.
Keep numbered documents self-contained or link to repository artifacts.
Route external material through the reference index. Attribute summaries,
date snapshots and mark claims that still need verification.

Check incoming references before moving a heading, example or line-cited
passage. Preserve identifiers, formulas, quoted evidence and commands
when reflowing text. Verify any intentional changes against their sources.

Check unique numbers, active status, file names, heading anchors, local
links and source references. Include automated checks in the normal
validation command and identify what reviewers still need to inspect.
Before merging, follow the contributor entry point to the owner and
replay a check against the stated conditions.
