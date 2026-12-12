import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const responseBytes = data => JSON.stringify({ data });
export const responseHash = bytes => createHash('sha256').update(bytes).digest('hex');

export function checkResponse(bytes, expected, context) {
  assert.equal(bytes, expected, context);
  return responseHash(bytes);
}
