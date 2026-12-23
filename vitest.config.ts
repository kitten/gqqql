import { readdirSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

export const coverage = {
  include: ['packages/*/src/**/*.ts'],
  exclude: ['**/__tests__/**', '**/*.d.ts'],
};

function unitProjects() {
  const packages = readdirSync(new URL('./packages/', import.meta.url), { withFileTypes: true });
  const projects = packages.filter(entry => entry.isDirectory()).map(({ name }) => {
    const tests = `packages/${name}/src/**/__tests__`;
    return {
      extends: true as const,
      test: {
        name,
        include: [`${tests}/*.test.ts`],
        typecheck: { enabled: true, include: [`${tests}/*.test-d.ts`] },
      },
    };
  });
  return [
    ...projects,
    { extends: true as const, test: { name: 'bounds', include: ['verification/bounds/*.test.mjs'] } },
    { extends: true as const, test: { name: 'bench', include: ['bench/differential/__tests__/*.test.ts'] } },
    { extends: true as const, test: { name: 'verification', include: ['verification/__tests__/*.test.mjs'] } },
    ...(process.env.GQQQL_SPEC_EXAMPLES === '1' ? [
      { extends: true as const, test: { name: 'spec-examples', include: ['verification/spec-examples/*.test.mjs'] } },
    ] : []),
  ];
}

export default defineConfig(({ mode }) => ({
  ssr: {
    resolve: { conditions: ['gqqql-source', 'module', 'node', 'development|production'] },
  },
  test: mode === 'benchmark'
    ? { benchmark: { include: ['bench/*.bench.ts'] }, fileParallelism: false }
    : { projects: unitProjects(), coverage },
}));
