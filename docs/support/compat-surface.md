# Shim compatibility evidence

The [shim README](../../packages/graphql-js/README.md) lists all supported exports,
import paths and observable differences. [LLP 0011](../../llp/0011-graphql-js-shim.guide.md)
governs compatibility. This index records source inputs and maintained consumer probes.

The November 2026 import scan used these source pins:

| Consumer | Source pin |
|---|---|
| Yoga + Envelop | `graphql-hive/graphql-yoga@d450b6e` |
| GraphQL Tools | `ardatan/graphql-tools@feb5c4b` |
| Apollo Server | `apollographql/apollo-server@89486b2` |
| graphql-ws | `enisdenjo/graphql-ws@98b3e23` |
| graphql-http | `graphql/graphql-http@2c70d95` |
| Mercurius | `mercurius-js/mercurius@757b24d` |
| urql | `urql-graphql/urql@70626db` |
| graphql-jit | `zalando-incubator/graphql-jit@87963a6` |
| graphql-breadth | `gmac/graphql-breadth-js@5e6dd02` |

That scan counted named imports and destructured requires in non-test source;
namespace access, dynamic imports and re-exports were not complete. Import-site
counts were not compatibility verdicts. graphql-jit and Mercurius JIT remain
outside the supported shim surface.

Maintained end-to-end probes live in [bench/compat](../../bench/compat/), with
host-level coverage for Yoga/Envelop, Apollo, GraphQL Tools, graphql-http,
graphql-ws, Mercurius and urql. Native Fetch/Node/SSE/WebSocket contract tests
live in [packages/runner/test](../../packages/runner/test/). Repository URLs and
roles are in [the source index](requirements.md#repository-references).
