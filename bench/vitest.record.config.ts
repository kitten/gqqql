import { defineConfig } from 'vitest/config';

export default defineConfig({
  ssr: { external: [
    '@gqqql/execution', '@gqqql/printer', '@gqqql/query-parser', '@gqqql/response',
    '@gqqql/schema', '@gqqql/schema-parser', '@gqqql/values',
  ] },
  test: {
    benchmark: { include: ['bench/**/*.bench.ts'] },
  },
});
