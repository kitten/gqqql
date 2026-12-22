// @ref LLP 0004#mutation-gaps
import { inspect } from 'node:util';
import { pass, violation } from '@tanstack/oracles';
import { checkHistory, histories } from './property.mjs';

export function oracleCases(checks, { seeds, extraSeed, selected, trace: printTrace }) {
  const specs = selected
    ? checks.filter(spec => spec.name === selected.name || spec.id === selected.name)
    : checks;
  if (!specs.length)
    throw new Error(selected ? 'Unknown property ' + selected.name : 'No properties');
  if (!seeds.length) throw new Error('Missing history seeds');

  function inputs(spec) {
    if (!selected) {
      const seen = new Map();
      const all = extraSeed === undefined ? seeds : [...new Set([...seeds, extraSeed])];
      return all.flatMap(seed => histories(spec, seed, seen));
    }
    const inputs = histories(spec, Number(selected.seed ?? seeds[0]));
    const history = inputs[selected.index];
    if (!history)
      throw new Error(spec.name + ' expects an input index from 0 to ' + (inputs.length - 1));
    return [history];
  }

  return specs.map(spec => ({
    id: spec.id,
    name: spec.name,
    histories: {
      enumerated: inputs(spec),
      states: spec.states,
    },
    label: ({ seed, path }) => 'seed ' + seed + ' input ' + path,
    model: () => true,
    reached: (_history, trace) =>
      trace.map(item => item.checkpoint).filter(key => key !== 'assertions'),
    async driver(history, observe) {
      const failure = await checkHistory(spec, history, observe);
      if (failure && failure.error?.code !== 'ERR_ASSERTION') throw failure.error;
      observe(
        'assertions',
        failure
          ? { passed: false, witness: failure.witness, message: failure.error.message }
          : { passed: true },
      );
    },
    check(history, trace, expected) {
      if (selected || printTrace)
        process.stdout.write(inspect({ name: spec.name, history, trace }, { depth: null }) + '\n');
      const last = trace.at(-1);
      if (last?.checkpoint !== 'assertions') throw new Error('Missing property verdict');
      const result = last.value;
      return result.passed === expected
        ? pass
        : violation('assertions', JSON.stringify(result.witness) + ' ' + result.message);
    },
  }));
}
