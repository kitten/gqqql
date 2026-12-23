# Contributing to gqqql

Use Node 22 or newer and the pnpm version in the root manifest. Run
`pnpm install --frozen-lockfile`. Find the governing document in the
[LLP map](packages/README.md) and update it alongside any contract change.

## Place tests beside the module

- For `src/foo.ts`, write `src/__tests__/foo.test.ts` for behavior and
  `src/__tests__/foo.test-d.ts` for types. Use the same rule in nested directories.
- Give additional suites a topic, for example `src/__tests__/foo.errors.test.ts`.
- Keep local fixtures with their tests. Share common helpers through
  [verification/helpers](verification/helpers/).
- Keep Vitest benchmarks in `bench/<area>.bench.ts`. See the
  [layout rules and integration exceptions](llp/0001-project-setup.guide.md#tests-type-tests-and-benchmarks).

## Run checks from the repository root

| Command | Scope |
| --- | --- |
| `pnpm run check` | TypeScript, lint, LLP references and package boundaries |
| `pnpm test` | Unit, type, differential and verification suites |
| `pnpm exec vitest run --project runtime` | One package, selected by directory name |
| `pnpm run test:types` | Type tests only |
| `pnpm run bench` | Serial Vitest benchmarks |
| `pnpm run bench validation.merge` | One benchmark suite |

Generate the [published-example fixture](verification/spec-examples/README.md)
before `pnpm run verify`. That gate includes builds, consumer checks, the pack
audit and conformance. Follow the [verification guide](verification/README.md)
for model checks and the [benchmark guide](llp/0013-benchmark-harness.guide.md)
for built-package comparisons.
