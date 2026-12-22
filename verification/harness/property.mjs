// @ref LLP 0004#generated-bounds
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import fc from 'fast-check';
import { isGreyboxPath } from './replay.mjs';

export function formatInput(spec, value) {
  return spec.greybox?.render ? spec.greybox.render(value) : fc.stringify(value);
}

export function matrix(domains) {
  let examples = [{}];
  const fields = {};
  for (const [name, values] of Object.entries(domains)) {
    fields[name] = fc.constantFrom(...values);
    examples = examples.flatMap(row => values.map(value => ({ ...row, [name]: value })));
  }
  return { arbitrary: fc.record(fields), examples };
}

export function factors(domains) {
  const entries = Object.entries(domains);
  const count = Math.max(...entries.map(([, values]) => values.length));
  return {
    examples: Array.from({ length: count }, (_, i) =>
      Object.fromEntries(entries.map(([key, values]) => [key, values[i % values.length]])),
    ),
    arbitrary: fc.record(
      Object.fromEntries(entries.map(([key, values]) => [key, fc.constantFrom(...values)])),
    ),
    axes: input => input,
  };
}

function withInputs(spec) {
  const { inputs, predicate, arbitrary = fc.constant(null), examples = [null] } = spec;
  assert.ok(examples.length, spec.name + ' requires a mandatory fixture');
  const cases = examples.flatMap(sample => inputs.examples.map(args => ({ args, sample })));
  return {
    ...spec,
    examples: cases,
    arbitrary: fc.record({ args: inputs.arbitrary, sample: arbitrary }),
    verifyInputs(rows) {
      assert.equal(
        rows.length,
        examples.length * inputs.examples.length,
        spec.name + ' lost mandatory inputs',
      );
      for (const [index, sample] of examples.entries()) {
        const start = index * inputs.examples.length;
        const group = rows.slice(start, start + inputs.examples.length);
        for (const row of group)
          assert.deepEqual(row.sample, sample, spec.name + ' missing fixture');
        inputs.verify(group.map(row => row.args));
      }
    },
    async predicate({ args, sample }, observe) {
      let invoked = false;
      function invoke(target, ...prefix) {
        const values = inputs.arguments(args);
        invoked = true;
        return target(...prefix, ...values);
      }
      const result = await predicate(sample, observe, invoke, args);
      if (!invoked) throw new Error(spec.name + ' did not consume the generated arguments');
      return result;
    },
  };
}

export function properties() {
  const checks = [];
  function property(spec) {
    const id = 'bounds-' + spec.name.replaceAll(' ', '-');
    assert.ok(!checks.some(check => check.id === id), 'Duplicate property ' + id);
    const check = { draws: 64, ...spec, id };
    checks.push(spec.inputs ? withInputs(check) : check);
  }
  return { checks, property };
}

export function histories({ arbitrary, examples, draws, verifyInputs }, seed, seen, selection) {
  verifyInputs?.(examples);
  if (selection && !selection.length) return [];
  const numRuns = selection
    ? Math.max(...selection.map(row => row.index)) + 1
    : examples.length + draws;
  const inputs = fc.sample(arbitrary, { seed, examples, numRuns });
  const rows = [];
  for (let i = 0; i < (selection ?? inputs).length; i++) {
    const index = selection ? selection[i].index : i;
    const value = inputs[index];
    const input = fc.stringify(value);
    if (selection) assert.equal(input, selection[i].input, 'Exploration input changed');
    if (seen) {
      // NOTE(@kitten): Different values can share a printable label. Keep their original paths.
      const matches = seen.get(input) ?? [];
      if (matches.some(previous => isDeepStrictEqual(previous, value))) continue;
      matches.push(value);
      seen.set(input, matches);
    }
    rows.push({ seed, path: String(index), input });
  }
  return rows;
}

export async function checkProperty(spec, seed, replay, onPass) {
  if (replay && isGreyboxPath(replay.path)) {
    return checkValue(spec, seed, replay.path, replay.value, replay.input, undefined, onPass);
  }
  if (replay || !spec.inputs) return run(spec, { seed, selection: replay, onPass });
  const passed = [];
  const failure = await run(spec, {
    seed,
    onPass(input) {
      if (passed.length < spec.examples.length) passed.push(input);
      onPass?.(input);
    },
  });
  if (!failure) spec.verifyInputs(passed);
  return failure;
}

export function checkDraw(spec, seed, index, input, observe, onPass) {
  return run(spec, { seed, draw: { index, input }, observe, onPass });
}

export async function checkValue(spec, seed, path, value, input, observe, onPass) {
  assert.equal(formatInput(spec, value), input, 'Replay input changed');
  const record = (name, detail) => observe?.(name, detail);
  try {
    const result = await spec.predicate(value, record);
    if (result === false) {
      return {
        witness: { name: spec.name, seed, path, input, value },
        error: new assert.AssertionError({ message: 'Property returned false' }),
      };
    }
    onPass?.(value);
  } catch (error) {
    return {
      witness: { name: spec.name, seed, path, input, value },
      error,
    };
  }
}

export function checkHistory(spec, history, observe) {
  if (isGreyboxPath(history.path)) {
    return checkValue(spec, history.seed, history.path, history.value, history.input, observe);
  }
  return run(spec, { seed: history.seed, selection: history, observe });
}

async function run(
  { name, arbitrary, examples, predicate, draws },
  { seed, selection, draw, observe, onPass },
) {
  let original;
  let first = true;
  const check = async input => {
    if (draw && first) {
      assert.equal(fc.stringify(input), draw.input, 'Draw input changed');
      first = false;
    }
    let checkpoint;
    const record = (name, value) => {
      checkpoint = name;
      observe?.(name, value);
    };
    try {
      const result = await predicate(input, record);
      if (result !== false) onPass?.(input);
      return result;
    } catch (error) {
      const assertion = error?.code === 'ERR_ASSERTION';
      original ??= { assertion, checkpoint };
      if (original.assertion === assertion && original.checkpoint === checkpoint) throw error;
      // NOTE(@kitten): A smaller input failing at a different checkpoint loses the witness.
      return true;
    }
  };
  const property = fc.asyncProperty(arbitrary, check);
  let options;
  if (selection) {
    // NOTE(@kitten): fc.check continues through shrink siblings after a passing path.
    const inputs = fc.sample(arbitrary, { seed, examples, path: selection.path, numRuns: 1 });
    assert.equal(inputs.length, 1, 'Replay path has no input');
    assert.equal(fc.stringify(inputs[0]), selection.input, 'Replay input changed');
    options = { seed, examples: [inputs], numRuns: 1, maxSkipsPerRun: 0, endOnFailure: true };
  } else if (draw) {
    options = { seed, examples: examples.map(x => [x]), path: String(draw.index), numRuns: 1, maxSkipsPerRun: 0 };
  } else {
    options = { seed, examples: examples.map(x => [x]), numRuns: examples.length + draws };
  }
  const result = await fc.check(property, options);
  if (!result.failed) return;
  const witness = {
    name,
    seed,
    path: selection?.path ?? result.counterexamplePath,
    input: selection?.input ?? fc.stringify(result.counterexample[0]),
  };
  return { witness, error: result.errorInstance };
}
