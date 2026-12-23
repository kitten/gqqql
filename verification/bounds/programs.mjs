// @ref LLP 0022#checking-runtime-helpers
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, compile } from 'tla-ts';
import ts from 'typescript';
import { reportDirectory, root } from './workspace.mjs';

function declarations(file, names) {
  const path = join(root, 'packages/runtime/src', file);
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
  return names
    .map(name => {
      const statements = source.statements.filter(node =>
        ts.isVariableStatement(node)
          ? node.declarationList.declarations.some(d => d.name.getText(source) === name)
          : node.name?.getText(source) === name,
      );
      assert.equal(statements.length, 1, file + ' declaration ' + name);
      return statements[0].getText(source).replace(/^export /, '');
    })
    .join('\n');
}

function mutant(source, before, after) {
  assert.equal(source.split(before).length, 2, 'Expected one control site for ' + before);
  return source.replace(before, after);
}

// @ref LLP 0016#http-batching
async function batching(source, control) {
  const spec = await compile({
    fileName: 'batching.ts',
    source:
      source +
      `
let tested = 9;
let correct = true;
export const attempt = (n: -1 | 0 | 1 | 2) => {
  tested = n;
  try {
    const options = resolveBatching({ maxOperations: n });
    correct = n > 0 && options.maxOperations === n && options.maxConcurrency === 1;
  } catch (error) {
    correct = n <= 0 && error instanceof RangeError;
  }
};
export const acceptsOnlyPositive = () => correct;
`,
  });
  const seen = new Set();
  const result = await check({
    ...spec,
    workers: 1,
    maxStoredValues: 3000000,
    stateGraph: {
      addInitialState() {},
      addStep(_from, _to, action) {
        seen.add(action.signature);
      },
    },
  });
  const trace = result.violation?.trace.map(step => step.label).join('\n');
  assert.equal(
    result.status,
    control ? 'invariant-violation' : 'success',
    result.failure?.message ?? trace,
  );
  if (control) {
    assert.equal(result.violation.name, 'acceptsOnlyPositive');
    assert.match(trace, /attempt\(0\)/);
  } else {
    assert.deepEqual(seen, new Set(['attempt(-1)', 'attempt(0)', 'attempt(1)', 'attempt(2)']));
    assert.equal(result.distinctStates, 5);
  }
}

// @ref LLP 0016#scope
function closeService(source, control) {
  const dir = reportDirectory('service');
  const cli = fileURLToPath(new URL('dist/cli.js', import.meta.resolve('tla-ts/package.json')));
  try {
    writeFileSync(
      join(dir, 'stream.ts'),
      `
import { request } from 'tla-ts:io';
${source}
let calls = 0;
const stream = prepend(1, {
  async return() {
    calls = Math.min(2, calls + 1);
    await request('close', () => true);
    return done;
  },
});
export async function close() {
  await stream.return();
  return calls;
}
`,
    );
    const result = spawnSync(process.execPath, [cli, dir], { encoding: 'utf8', timeout: 60000 });
    if (result.error) throw result.error;
    const output = result.stdout + result.stderr;
    assert.equal(result.signal, null, output);
    if (control) {
      assert.notEqual(result.status, 0, output);
      assert.match(output, /Error: Invariant Linearizable is violated\./);
      assert.match(output, /stream\.close\(\) returns 2/);
    } else {
      assert.equal(result.status, 0, output);
      assert.match(output, /No error has been found/);
      assert.ok(Number(/(\d+) distinct states found/.exec(output)?.[1]) > 1, output);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkPrograms() {
  const options = declarations('batching.ts', ['Batching', 'resolveBatching']);
  await batching(options, false);
  await batching(mutant(options, 'maxOperations < 1', 'maxOperations < 0'), true);
  const stream = declarations('stream.ts', ['done', 'prepend']);
  closeService(stream, false);
  closeService(
    mutant(
      stream,
      'closed = true;\n        await source?.return?.();',
      'await source?.return?.();\n        closed = true;',
    ),
    true,
  );
}
