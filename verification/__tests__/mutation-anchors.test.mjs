// @ref LLP 0004#differential-mutation-coverage
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { deliveryProtocolMutants, mutants, surfaceMutants } from '../../bench/differential/mutants.mjs';

test('every differential mutation identifies exactly one current source site', () => {
  for (const mutation of [...mutants, ...surfaceMutants, ...deliveryProtocolMutants]) {
    const source = readFileSync(new URL('../../' + mutation.file, import.meta.url), 'utf8');
    assert.equal(source.split(mutation.find).length, 2, mutation.id);
  }
});
