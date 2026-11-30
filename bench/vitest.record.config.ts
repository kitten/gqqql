import { defineConfig } from 'vitest/config';

export default defineConfig({
  ssr: { external: [
    '@gqqql/execution', '@gqqql/graphql-js', '@gqqql/printer', '@gqqql/query-parser', '@gqqql/runner/response',
    '@gqqql/runner', '@gqqql/schema', '@gqqql/schema-parser', '@gqqql/validation', '@gqqql/values',
  ] },
  test: {
    benchmark: { include: ['bench/**/*.bench.ts'] },
  },
});
