// @ref LLP 0021#generate-the-domain
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkDraw, checkValue, formatInput } from './property.mjs';

const defaultMaxCorpus = 48;
const maxShrinkSteps = 64;

function hashLabel(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function createRng(seed, label = '') {
  let state = ((seed | 0) ^ hashLabel(label)) >>> 0;
  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    int(min, max) {
      assert.ok(Number.isSafeInteger(min) && Number.isSafeInteger(max) && max >= min);
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(items) {
      assert.ok(items.length > 0, 'Cannot pick from empty list');
      return items[Math.floor(next() * items.length)];
    },
    chance(probability) {
      return next() < probability;
    },
  };
}

async function evaluateGreybox(spec, genome, observe) {
  let checkpoint;
  const record = (name, value) => {
    checkpoint = name;
    observe?.(name, value);
  };
  try {
    const result = await spec.predicate(genome, record);
    if (result === false) {
      return {
        failed: true,
        assertion: true,
        checkpoint,
        error: new assert.AssertionError({ message: 'Greybox property returned false' }),
      };
    }
    return { failed: false, checkpoint };
  } catch (error) {
    return {
      failed: true,
      assertion: error?.code === 'ERR_ASSERTION',
      checkpoint,
      error,
    };
  }
}

async function shrinkGreybox(spec, initial, original, seed, path) {
  const shrink = spec.greybox?.shrink;
  let best = initial;
  let bestError = original.error;
  if (shrink) {
    let steps = 0;
    let improved = true;
    while (improved && steps < maxShrinkSteps) {
      improved = false;
      for (const candidate of shrink(best)) {
        if (steps >= maxShrinkSteps) break;
        steps++;
        const verdict = await evaluateGreybox(spec, candidate);
        if (
          verdict.failed &&
          verdict.assertion === original.assertion &&
          verdict.checkpoint === original.checkpoint
        ) {
          best = candidate;
          bestError = verdict.error;
          improved = true;
          break;
        }
      }
    }
  }
  return {
    witness: {
      name: spec.name,
      seed,
      path,
      input: formatInput(spec, best),
      value: best,
    },
    error: bestError,
  };
}

export async function exploreGreybox(spec, seed, guided = true, onPass, feedback) {
  const { examples, draws, arbitrary, outcome, greybox } = spec;
  assert.ok(greybox && typeof greybox.mutate === 'function', 'Missing greybox mutator');
  const maxCorpus = greybox.maxCorpus ?? defaultMaxCorpus;
  const rng = createRng(seed, spec.name);
  const reserve = fc.sample(arbitrary, { seed, numRuns: Math.max(draws + 16, 32) });
  const seen = new Set();
  const traces = new Map();
  const corpus = [];
  const selected = [];
  const mandatory = [];
  let reserveCursor = 0;
  let mutations = 0;
  let totalRanges = 0;

  if (feedback) await feedback.reset();

  function addCorpus(genome, rendered, gain, pinned) {
    if (corpus.length < maxCorpus) {
      corpus.push({ genome, rendered, gain, picks: 0, pinned });
      return;
    }
    let victim = -1;
    let lowest = Infinity;
    for (let i = 0; i < corpus.length; i++) {
      const entry = corpus[i];
      if (entry.pinned) continue;
      const energy = (1 + 2 * entry.gain) / (1 + entry.picks);
      if (energy < lowest) {
        lowest = energy;
        victim = i;
      }
    }
    if (victim >= 0 && gain > 0) {
      corpus[victim] = { genome, rendered, gain, picks: 0, pinned };
    }
  }

  function nextReserve() {
    while (reserveCursor < reserve.length) {
      const candidate = reserve[reserveCursor++];
      const rendered = formatInput(spec, candidate);
      if (!seen.has(rendered)) return { genome: candidate, rendered };
    }
    return undefined;
  }

  function pickParent() {
    let best = corpus[0];
    let bestScore = -1;
    for (const entry of corpus) {
      const energy = ((1 + 2 * entry.gain) / (1 + entry.picks)) * (0.85 + 0.3 * rng.next());
      if (energy > bestScore) {
        bestScore = energy;
        best = entry;
      }
    }
    best.picks++;
    return best;
  }

  function nextCandidate(slot) {
    if (!guided || slot % 4 === 0 || !corpus.length) {
      const fresh = nextReserve();
      if (fresh) return fresh;
    }
    if (corpus.length) {
      for (let attempt = 0; attempt < 16; attempt++) {
        const parent = pickParent();
        const steps = 1 + rng.int(0, 2);
        let genome = parent.genome;
        for (let step = 0; step < steps; step++) {
          genome = greybox.mutate(genome, rng);
          mutations++;
        }
        const rendered = formatInput(spec, genome);
        if (!seen.has(rendered)) return { genome, rendered };
      }
    }
    const fallback = nextReserve();
    if (fallback) return fallback;
    const parent = pickParent();
    const genome = greybox.mutate(parent.genome, rng);
    mutations++;
    return { genome, rendered: formatInput(spec, genome) };
  }

  for (let slot = 0; slot < examples.length; slot++) {
    const example = examples[slot];
    const checkpoints = [];
    const events = outcome ? [] : undefined;
    const observe = outcome
      ? (name, value) => {
          checkpoints.push(name);
          events.push({ checkpoint: name, value });
        }
      : name => checkpoints.push(name);
    const input = fc.stringify(example);
    const failure = await checkDraw(spec, seed, slot, input, observe, value => {
      mandatory.push(value);
      onPass?.(value);
    });
    if (failure) return { failure };
    const rendered = formatInput(spec, example);
    seen.add(rendered);
    const trace = outcome
      ? JSON.stringify([checkpoints, outcome(example, events)])
      : JSON.stringify(checkpoints);
    const isNewOutcome = !traces.has(trace);
    traces.set(trace, (traces.get(trace) ?? 0) + 1);
    let newRanges = 0;
    if (feedback) {
      const delta = await feedback.delta();
      newRanges = delta.added;
      totalRanges = delta.total;
    }
    const gain = (isNewOutcome ? 1 : 0) + (newRanges > 0 ? Math.min(3, Math.log2(newRanges + 1)) : 0);
    addCorpus(example, rendered, gain, true);
  }

  for (let slot = 0; slot < draws; slot++) {
    const { genome, rendered } = nextCandidate(slot);
    const checkpoints = [];
    const events = outcome ? [] : undefined;
    const observe = outcome
      ? (name, value) => {
          checkpoints.push(name);
          events.push({ checkpoint: name, value });
        }
      : name => checkpoints.push(name);
    const path = 'greybox:' + slot;
    const verdict = await evaluateGreybox(spec, genome, observe);
    if (verdict.failed) {
      return { failure: await shrinkGreybox(spec, genome, verdict, seed, path) };
    }
    onPass?.(genome);
    seen.add(rendered);
    const trace = outcome
      ? JSON.stringify([checkpoints, outcome(genome, events)])
      : JSON.stringify(checkpoints);
    const isNewOutcome = !traces.has(trace);
    traces.set(trace, (traces.get(trace) ?? 0) + 1);
    let newRanges = 0;
    if (feedback) {
      const delta = await feedback.delta();
      newRanges = delta.added;
      totalRanges = delta.total;
    }
    const gain = (isNewOutcome ? 1 : 0) + (newRanges > 0 ? Math.min(3, Math.log2(newRanges + 1)) : 0);
    if (gain > 0 || corpus.length < maxCorpus) addCorpus(genome, rendered, gain, false);
    selected.push({ path, input: rendered, value: genome });
  }

  spec.verifyInputs?.(mandatory);
  return {
    report: {
      name: spec.name,
      mode: 'greybox',
      tuples: seen.size,
      pairs: mutations,
      triples: corpus.length,
      traces: traces.size,
      ...(feedback ? { ranges: totalRanges } : {}),
      selected,
    },
  };
}

export async function replayGreybox(spec, seed, selected, onPass) {
  assert.equal(selected.length, spec.draws, 'Incomplete greybox plan for ' + spec.name);
  const mandatory = [];
  for (let slot = 0; slot < spec.examples.length; slot++) {
    const input = fc.stringify(spec.examples[slot]);
    const failure = await checkDraw(spec, seed, slot, input, undefined, value => {
      mandatory.push(value);
      onPass?.(value);
    });
    if (failure) return { failure };
  }
  for (let slot = 0; slot < selected.length; slot++) {
    const entry = selected[slot];
    assert.equal(entry.path, 'greybox:' + slot, 'Invalid greybox path for ' + spec.name);
    assert.ok('value' in entry, 'Missing greybox value for ' + spec.name);
    const failure = await checkValue(
      spec,
      seed,
      entry.path,
      entry.value,
      entry.input,
      undefined,
      onPass,
    );
    if (failure) return { failure };
  }
  spec.verifyInputs?.(mandatory);
  return {};
}
