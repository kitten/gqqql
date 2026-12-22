# LLP 0002: Using LLP

**Type:** Guide\
**Status:** Active\
**Systems:** Documentation, Workflow\
**Related:** Independent

An LLP is a numbered document that owns a durable decision. It tells a
maintainer what behaviour to preserve, why it matters and how to check it.
This guide can travel on its own. Choose local owners, paths, commands and
review rules in the adopting repository.

## Set up a repository

1. Create a single `llp/` directory. Put active documents directly inside it.
   Keep source attribution and dated upstream revisions in `llp/references.md`.
2. Give contributors one entry point that explains when to read and update
   an LLP. Link from a subsystem index to the owner of each contract.
3. Start with the project's boundaries and setup. Add a separate document
   when a decision has its own audience, verification procedure or lifespan.
   Extend an existing owner for a narrower change.
4. Choose an unused four-digit number. Keep it for the life of the decision
   and retire it with the document. When importing a guide, resolve number
   collisions once and update its references.

Use `NNNN-slug.explainer.md` for what a system promises and why.
Use `NNNN-slug.guide.md` for a procedure. Keep headings stable. A guide
can start with this example.

```md
# LLP 0042: Closing a resource

**Type:** Guide\
**Status:** Active\
**Systems:** Resource lifecycle\
**Related:** Independent

## Closing

Concurrent callers share one cleanup operation. Starting it twice can
release a resource after another caller has acquired it. Suspend cleanup,
call close twice and count starts before releasing the first call.
```

## Documentation authority

Give each decision one owner. A specification defines external behaviour.
An LLP records the adopted interpretation, tradeoffs and justified exceptions.
A model states what holds within its assumptions. Tests exercise the
implementation. READMEs explain usage and route readers to those owners.

Keep a reusable method independent of package names, workspace paths,
fixtures and release policy. Record the local application separately and
link from it to the method. A reader copying the method should be able
to identify every input they need to supply.

## Workflow

Read the governing document before changing behaviour. Update the contract
and its evidence in the same change. For a refactor, check that the existing
contract and evidence still apply. Keep the active text about the current
system. Leave experiments and superseded decisions in history.

## References

Cite a non-obvious invariant near its implementation with a sparse reference
such as `@ref LLP 0042#closing`. Move the reference when ownership moves.
Keep numbered documents self-contained or link to repository artifacts.
Route external material through the reference index. Attribute summaries,
date snapshots and mark claims that still need verification.

Check unique numbers, active status, file names, heading anchors, local
links and source references. Include these checks in the repository's
normal validation command. Before merging, follow the contributor entry
point to the owner and from the owner to a check that could fail.
