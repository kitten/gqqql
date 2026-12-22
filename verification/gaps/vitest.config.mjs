// @ref LLP 0004#mutation-gaps
import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.config.ts';

export default defineConfig({
  ssr: { resolve: { conditions: ['gqqql-source', 'module', 'node', 'development|production'] } },
  test: { coverage, include: ['verification/gaps/*.test.mjs'] },
});
