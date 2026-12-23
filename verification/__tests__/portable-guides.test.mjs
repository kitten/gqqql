// @ref LLP 0001#documentation-checks
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, formatValue } from 'tla-ts';
import { test } from 'vitest';

function example(guide, language) {
  const source = readFileSync(new URL('../../llp/' + guide + '.guide.md', import.meta.url), 'utf8');
  const blocks = source.split('```' + language + '\n');
  assert.equal(blocks.length, 2, guide);
  return blocks[1].split('```')[0];
}

// @ref LLP 0012#specify-the-protocol
test('the close model permits overlap and detects ownership claimed too late', async () => {
  const source = example('0012-tla-verification', 'tla');
  const probe = source.replace('====', 'NoOverlap == requested = Callers => closed\n====');
  const duplicate = source.replace('IF requested = {}', 'IF ~closed');
  const early = source.replace('closed /\\ i', 'i');
  function run(model, ...names) {
    const config = ['INIT Init', 'NEXT Next', ...names.map(name => 'INVARIANT ' + name)].join('\n');
    return check({ source: model, config, workers: 1 });
  }
  for (const [model, ...names] of [
    [source, 'OneStart', 'AfterCleanup'],
    [duplicate, 'AfterCleanup'],
    [early, 'OneStart'],
  ]) {
    const result = await run(model, ...names);
    assert.equal(result.status, 'success', result.failure?.message);
    assert.ok(result.distinctStates > 1);
    assert.equal(result.queuedStates, 0);
  }
  for (const [model, name, last, starts] of [
    [probe, 'NoOverlap', 'Request', '1'],
    [duplicate, 'OneStart', 'Request', '2'],
    [early, 'AfterCleanup', 'Finish', '1'],
  ]) {
    const result = await run(model, name);
    assert.equal(result.status, 'invariant-violation', result.failure?.message);
    const { trace, name: violated } = result.violation;
    assert.equal(violated, name);
    assert.deepEqual(trace.slice(1).map(step => step.action), ['Request', last]);
    const { state } = trace.at(-1);
    if (last === 'Request') assert.equal(formatValue(state.requested), '{1, 2}');
    else assert.equal(formatValue(state.finished), formatValue(state.requested));
    assert.equal(formatValue(state.closed), 'FALSE');
    assert.equal(formatValue(state.starts), starts);
  }
});

function consumer(files, program) {
  const cwd = mkdtempSync(join(tmpdir(), 'guide-consumer-'));
  try {
    mkdirSync(join(cwd, 'node_modules'));
    const dependency = fileURLToPath(new URL('../node_modules/fast-check', import.meta.url));
    symlinkSync(dependency, join(cwd, 'node_modules/fast-check'), 'dir');
    for (const [name, source] of Object.entries(files)) {
      if (source instanceof URL) copyFileSync(source, join(cwd, name));
      else writeFileSync(join(cwd, name), source);
    }
    writeFileSync(join(cwd, 'consumer.mjs'), program);
    execFileSync(process.execPath, ['consumer.mjs'], { cwd, timeout: 5000 });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// @ref LLP 0021#exercise-the-real-boundary
test('the standalone property rejects duplicate cleanup and early settlement', () => {
  consumer({ 'close.mjs': example('0021-property-based-fuzzing', 'js') }, `
    import assert from 'node:assert/strict';
    import { checkClose } from './close.mjs';
    await checkClose(cleanup => {
      let pending;
      return { close: () => pending ??= cleanup() };
    }, 20604);
    function failure(message, actual, expected) {
      return ({ cause }) => cause?.code === 'ERR_ASSERTION' && cause.message.startsWith(message)
        && cause.actual === actual && cause.expected === expected;
    }
    await assert.rejects(checkClose(cleanup => ({ close: cleanup }), 20604),
      failure('cleanup starts before release', 2, 1));
    await assert.rejects(checkClose(cleanup => ({
      close() { cleanup(); return Promise.reject(new Error('early')); }
    }), 20604), failure('pending until release', 1, 0));
  `);
});

// @ref LLP 0004#generated-bounds
test('a standalone queue consumer can shrink, save and replay with just fast-check', () => {
  consumer({
    'property.mjs': new URL('../harness/property.mjs', import.meta.url),
    'replay.mjs': new URL('../harness/replay.mjs', import.meta.url),
  }, `
    import assert from 'node:assert/strict';
    import { writeFileSync } from 'node:fs';
    import fc from 'fast-check';
    import { checkProperty, properties } from './property.mjs';
    import { readReplay } from './replay.mjs';

    function queue(evict) {
      const suite = properties();
      suite.property({
        name: 'keep three newest',
        examples: [1, 8],
        arbitrary: fc.integer({ min: 1, max: 8 }),
        predicate(count, observe) {
          const values = Array.from({ length: count }, (_, i) => i);
          const stored = [];
          for (const value of values) {
            stored.push(value);
            if (stored.length > 3) evict(stored);
          }
          observe('read', stored);
          assert.deepEqual(stored, values.slice(-3));
        },
      });
      return suite.checks[0];
    }

    const clean = queue(items => items.shift());
    const faulty = queue(items => items.pop());
    const seed = 20604;
    assert.equal(await checkProperty(clean, seed), undefined);
    const { witness, error } = await checkProperty(faulty, seed);
    assert.equal(error.code, 'ERR_ASSERTION');
    assert.equal(witness.input, '4');
    assert.match(witness.path, /^1:/);
    writeFileSync('failure.json', JSON.stringify(witness));
    const replay = readReplay('failure.json');
    assert.deepEqual((await checkProperty(faulty, replay.seed, replay)).witness, witness);
    assert.equal(await checkProperty(clean, replay.seed, replay), undefined);
  `);
});
