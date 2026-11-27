# Graphcache coding style

Source: https://github.com/urql-graphql/urql/tree/main/exchanges/graphcache,
read at `urql-graphql/urql@70626db` (2026-11-20). Role for gqqql: performance
principles visible in the code. The principles below are what the files do;
the reasons attached are gqqql's reading, not documented by urql.

## Principles with evidence

1. **Module-level "current" state instead of passing context objects through
   hot paths.** [store/data.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/store/data.ts)
   keeps `currentData`, `currentOperation`, `currentDependencies`,
   `currentOptimisticKey` etc. as module `let`s set at the start of an
   operation and cleared after. graphql.web's parser does the same with
   `input`/`idx`. Use only for strictly synchronous, non-reentrant sections.
2. **Explicit iterators over recursion for selection traversal.**
   `SelectionIterator` in [operations/shared.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/operations/shared.ts)
   keeps its own stack of `{ selectionSet, index, defer, optional }` and
   yields one field at a time, flattening fragments and evaluating
   `@skip`/`@include` on the way.
3. **Indexed `for` loops, early returns, no intermediate arrays** in hot code
   (`getMainOperation`, `getFragments` in [ast/traversal.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/ast/traversal.ts)).
4. **Precompute per document, once.** `formatDocument` in
   [packages/core/src/utils/formatDocument.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/packages/core/src/utils/formatDocument.ts)
   adds a `_directives` name→node map to each node; [ast/node.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/ast/node.ts)
   reads it with a shared frozen `EMPTY_DIRECTIVES` fallback and a shared
   `emptySelectionSet`.
5. **Tiny accessor functions** (`getName`, `getFieldAlias`, `getSelectionSet`,
   `getTypeCondition`) that keep call sites monomorphic and readable.
6. **Flat string keys and `Map`/`Set` stores.** [store/keys.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/store/keys.ts)
   (`keyOfField`, `joinKeys`, `serializeKeys`); `InMemoryData` uses
   `Map<string, …>` and `Set<string>` for records, links, ref counts, GC sets.
7. **Dev-only diagnostics compiled out.** `invariant`/`warn` in
   [helpers/help.ts](https://github.com/urql-graphql/urql/blob/70626db68cd9bb04e7b3eced1fe7686b7df1f779/exchanges/graphcache/src/helpers/help.ts) append a debug
   stack only when `process.env.NODE_ENV !== 'production'`; errors carry numeric
   codes with a help URL; warnings are de-duplicated. 29 `NODE_ENV` sites in
   graphcache's `src`.
8. **Deferred and batched work** (`defer` flag, `gc` set, `persist` set,
   `storage` batch adapter in `InMemoryData`).

## How gqqql applies them

Executor, validator and coercion hot loops follow 1–5; error codes and
dev-only messages follow 7; schema and document caches follow 4 and 6.
Every such optimisation needs a benchmark that shows it (LLP 0005); the
style is not a licence for unmeasured micro-optimisation.
