import { readdirSync } from 'node:fs';
import { configDefaults, defineConfig } from 'vitest/config';

const directories = readdirSync(new URL('./packages/', import.meta.url), { withFileTypes: true });
const packages = directories.filter(entry => entry.isDirectory()).map(entry => entry.name);

export default defineConfig({
  ssr: {
    resolve: { conditions: ['gqqql-source', 'module', 'node', 'development|production'] },
  },
  test: {
    projects: [
      ...[...packages.map(name => `packages/${name}`), 'bench', 'verification'].map(directory => ({
        extends: true as const,
        test: {
          name: directory.split('/').at(-1),
          include: [`${directory}/**/*.test.${directory === 'verification' ? 'mjs' : 'ts'}`],
          typecheck: {
            enabled: true,
            include: [`${directory}/**/*.test-d.ts`],
          },
          benchmark: { include: [`${directory}/**/*.bench.ts`] },
          exclude: directory === 'verification'
            ? [...configDefaults.exclude, 'verification/spec-examples/*.test.mjs']
            : configDefaults.exclude,
        },
      })),
      ...(process.env.GQQQL_SPEC_EXAMPLES === '1' ? [{
        extends: true as const,
        test: { name: 'spec-examples', include: ['verification/spec-examples/*.test.mjs'] },
      }] : []),
    ],
  },
});
