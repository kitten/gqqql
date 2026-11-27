import { defineConfig } from 'vitest/config';

export default defineConfig({
  ssr: { external: ['@gqqql/query-parser', '@gqqql/printer'] },
  test: {
    benchmark: { include: ['bench/**/*.bench.ts'] },
  },
});
