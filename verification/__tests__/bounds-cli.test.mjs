// @ref LLP 0004#generated-bounds
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { parseSeed, readReplay } from '../harness/replay.mjs';
import { root } from '../bounds/workspace.mjs';

function cli(...args) {
  return spawnSync(process.execPath, ['verification/bounds/cli.mjs', ...args], {
    cwd: root,
    encoding: 'utf8',
  });
}

test('bounds help and invalid arguments never start Vitest', () => {
  const help = cli('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /pnpm bounds trace/);
  assert.match(help.stdout, /discover \[--seed N\]/);
  for (const args of [
    ['fuz'],
    ['discover', '--seed', '2147483648'],
    ['discover', '-t', 'batch'],
    ['trace', 'case', '-1'],
    ['trace', 'case'],
    ['replay'],
    ['--seed', 'NaN'],
    ['coverage', '--sample'],
    ['coverage', '--seed=NaN'],
    ['fuzz', '--guide', 'missing.json'],
    ['fuzz', '--feedback', '--uniform'],
    ['coverage', '--feedback', '--uniform'],
    ['oracles', '--guide', 'missing.json'],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /pnpm bounds --help/);
  }
});

test('accept signed seeds and fail closed on invalid replay data', () => {
  assert.equal(parseSeed('-2147483648'), -2147483648);
  assert.equal(parseSeed('0'), 0);
  for (const value of ['', '2147483648', '0x37', '1.5']) assert.throws(() => parseSeed(value));
  const dir = mkdtempSync(join(tmpdir(), 'bounds-'));
  try {
    const file = join(dir, 'witness.json');
    const witness = { name: 'property', input: '42', path: '1:0', seed: 0 };
    writeFileSync(file, JSON.stringify(witness));
    assert.deepEqual(readReplay(file), witness);
    const greyboxWitness = { name: 'property', input: '{"a":1}', path: 'greybox:3', seed: 0, value: { a: 1 } };
    writeFileSync(file, JSON.stringify(greyboxWitness));
    assert.deepEqual(readReplay(file), greyboxWitness);
    for (const bad of [
      null,
      false,
      {},
      { ...witness, path: '1:' },
      { ...witness, path: 'greybox:3' },
      { ...witness, seed: null },
    ]) {
      writeFileSync(file, JSON.stringify(bad));
      assert.throws(() => readReplay(file), /Invalid bounds replay/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
