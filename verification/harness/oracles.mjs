// @ref LLP 0004#mutation-gaps
import { inspect } from 'node:util';
import { pass, violation } from '@tanstack/oracles';
import { checkHistory, histories } from './property.mjs';

function label({ seed, path }) {
  return 'seed ' + seed + ' input ' + path;
}

function enumerate(spec, seeds, selected, groupSize) {
  if (selected) {
    const inputs = histories(spec, Number(selected.seed ?? seeds[0]));
    const history = inputs[selected.index];
    if (!history)
      throw new Error(spec.name + ' expects an input index from 0 to ' + (inputs.length - 1));
    return [history];
  }
  const seen = new Map();
  const rows = seeds.flatMap(seed => histories(spec, seed, seen));
  if (groupSize === 1) return rows;
  const groups = [];
  for (let i = 0; i < rows.length; i += groupSize) groups.push(rows.slice(i, i + groupSize));
  return groups;
}

export function oracleCases(
  checks,
  { seeds, extraSeed, selected, groupSize = 1, trace: printTrace },
) {
  const specs = selected
    ? checks.filter(spec => spec.name === selected.name || spec.id === selected.name)
    : checks;
  if (!specs.length)
    throw new Error(selected ? 'Unknown property ' + selected.name : 'No properties');
  if (!seeds.length) throw new Error('Missing history seeds');
  if (!Number.isSafeInteger(groupSize) || groupSize < 1)
    throw new Error('Invalid history group size');
  const all = extraSeed === undefined ? seeds : [...new Set([...seeds, extraSeed])];
  return specs.map(spec => ({
    id: spec.id,
    name: spec.name,
    histories: {
      enumerated: enumerate(spec, all, selected, groupSize),
      states: spec.states,
    },
    label: history => (Array.isArray(history) ? 'group from ' + label(history[0]) : label(history)),
    model: () => true,
    reached: (_history, trace) =>
      trace.map(item => item.checkpoint).filter(key => key !== 'assertions'),
    async driver(history, observe) {
      const grouped = Array.isArray(history);
      for (const item of grouped ? history : [history]) {
        const { seed, path } = item;
        const record = grouped ? (name, value) => observe(name, { seed, path, value }) : observe;
        const failure = await checkHistory(spec, item, record);
        if (failure) {
          if (failure.error?.code !== 'ERR_ASSERTION') throw failure.error;
          observe('assertions', {
            passed: false,
            witness: failure.witness,
            message: failure.error.message,
          });
          return;
        }
        observe('assertions', grouped ? { passed: true, seed, path } : { passed: true });
      }
    },
    check(history, trace, expected) {
      if (selected || printTrace)
        process.stdout.write(inspect({ name: spec.name, history, trace }, { depth: null }) + '\n');
      const last = trace.at(-1);
      if (last?.checkpoint !== 'assertions') throw new Error('Missing property verdict');
      const result = last.value;
      if (result.passed === expected) return pass;
      // NOTE(@kitten): A group's Vitest name identifies its first input. Carry the failing one in the law.
      const law = Array.isArray(history)
        ? 'assertions: ' + spec.id + ' > ' + label(result.witness)
        : undefined;
      return violation('assertions', JSON.stringify(result.witness) + ' ' + result.message, law);
    },
  }));
}
