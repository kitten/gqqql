// @ref LLP 0004#seeded-differential-corpus
import assert from 'node:assert/strict';

export function differentialSeeds(defaultCount: number): number[] {
  const start = Number(process.env.GQQQL_DIFF_SEED ?? 0x918a5e);
  const count = Number(process.env.GQQQL_DIFF_CASES ?? defaultCount);
  assert.ok(Number.isSafeInteger(start) && start >= 0 && start <= 0xffff_ffff, 'Invalid GQQQL_DIFF_SEED');
  assert.ok(Number.isSafeInteger(count) && count > 0, 'Invalid GQQQL_DIFF_CASES');
  return Array.from({ length: count }, (_, i) => (start + Math.imul(i, 0x9e3779b9)) >>> 0);
}
