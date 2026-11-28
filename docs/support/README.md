# docs/support

Supporting material that does not belong in an LLP.

LLPs (`llp/`) hold durable intent and decisions, and may only cite other LLPs
and files in this repository. Use `docs/support/` for:

- reference notes on external projects, with links to files and functions;
- spec section indexes and RFC status snapshots;
- research findings, measurements and comparisons that inform a decision but
  are not the decision;
- open questions that are not yet decided.

An LLP may link to a file here when it needs the evidence behind a decision.
If something here becomes a durable decision, record the decision in the
governing LLP in the same change and leave the evidence here.

Notes here are dated snapshots. Each states when and from what it was taken,
and marks anything not verified as `UNVERIFIED`. Do not put credentials,
tokens or machine-local paths in these files.

## Contents

- [requirements.md](requirements.md): requirements and guidance for gqqql, with every reference link.
- [brief.md](brief.md): the original brief, verbatim.
- [spec-sections.md](spec-sections.md): September 2026 spec section index (`Spec §N` to URL).
- [http-spec-sections.md](http-spec-sections.md): GraphQL over HTTP draft index (`HTTP §N` to URL) and the rules gqqql relies on.
- [rfcs.md](rfcs.md): GraphQL RFC snapshot and how gqqql accommodates each relevant one.
- [compat-surface.md](compat-surface.md): graphql-js exports that server wrappers import, for the shim only.
- [open-questions.md](open-questions.md): decisions waiting on the maintainer.
- [references/](references/): one note per reference project, plus [trusted-documents.md](references/trusted-documents.md) (persisted documents, document identity; later goal).
- [performance-audit.md](performance-audit.md) records the core performance lessons, their decisions, and the CPU, allocation and benchmark evidence.
- [compliance-baseline.md](compliance-baseline.md) records the strict kit, model and published example checks.
- [shim-performance.md](shim-performance.md) records packed Yoga comparisons, shim boundary profiles, and the Fetch and Node transport trials.
- [core-shape-trials.md](core-shape-trials.md) records the schema cursor, printer and ordered HTTP JSON experiments.
- [node-direct.md](node-direct.md) records the direct Node transport, compatibility checks and loopback measurements.
- [llp-0014-projection-completion.md](llp-0014-projection-completion.md) records the optional JIT experiment and its comparison with the interpreter and closures.
- [interpreter-final-trials.md](interpreter-final-trials.md) records the completion-closure and singleton scheduling trials.
