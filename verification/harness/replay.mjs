// @ref LLP 0004#generated-bounds
import { readFileSync } from 'node:fs';

export function parseSeed(value) {
  const seed = Number(value);
  if (!/^-?\d+$/.test(String(value)) || seed !== (seed | 0))
    throw new Error('Expected a signed 32-bit seed');
  return seed;
}

export function readReplay(file) {
  const replay = JSON.parse(readFileSync(file, 'utf8'));
  if (
    typeof replay?.name !== 'string' ||
    !replay.name ||
    typeof replay.input !== 'string' ||
    typeof replay.seed !== 'number' ||
    typeof replay.path !== 'string' ||
    !/^\d+(:\d+)*$/.test(replay.path)
  )
    throw new Error('Invalid bounds replay file ' + file);
  parseSeed(replay.seed);
  return replay;
}
