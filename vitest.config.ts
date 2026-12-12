import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const directories = readdirSync(new URL('./packages/', import.meta.url), { withFileTypes: true });
const packages = directories.filter(entry => entry.isDirectory()).map(entry => entry.name);
const alias = Object.fromEntries(packages.map(name => [
  `@gqqql/${name}`,
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url)),
]));

export default defineConfig({
  resolve: {
    alias: {
      '@gqqql/runner/node': fileURLToPath(new URL('./packages/runner/src/node.ts', import.meta.url)),
      '@gqqql/runner/websocket': fileURLToPath(new URL('./packages/runner/src/websocket.ts', import.meta.url)),
      '@gqqql/runner/response': fileURLToPath(new URL('./packages/runner/src/response.ts', import.meta.url)),

      ...alias,
    },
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
