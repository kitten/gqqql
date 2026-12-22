// @ref LLP 0021#generate-the-domain
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { checkDraw } from './property.mjs';

export const candidates = 24;
const maxFrontier = 16;

function isAxisValue(value) {
  return (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    Number.isSafeInteger(value)
  );
}

function encode(value) {
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

function interactions(axes) {
  const entries = Object.entries(axes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  assert.ok(entries.length >= 1 && entries.length <= 16, 'Expected 1–16 exploration axes');
  const singles = [];
  const pairs = [];
  const triples = [];
  for (const [i, [key, value]] of entries.entries()) {
    assert.ok(isAxisValue(value), 'Expected a discrete exploration axis: ' + key);
    const single = key + '=' + encode(value);
    singles.push(single);
    for (let j = 0; j < i; j++) {
      pairs.push(singles[j] + '|' + single);
      if (entries.length <= 12) {
        for (let k = 0; k < j; k++) {
          triples.push(singles[k] + '|' + singles[j] + '|' + single);
        }
      }
    }
  }
  return { singles, pairs, triples, tuple: singles.join('|') };
}

// NOTE(@kitten): Keep the clean run's draw indices independent of assertion outcomes in mutants.
export async function explore(spec, seed, guided = true, onPass, feedback) {
  const { examples, draws, axes, outcome, arbitrary } = spec;
  const start = examples.length;
  const pool = fc.sample(arbitrary, { seed, examples, numRuns: start + draws * candidates });
  const singles = new Map();
  const pairs = new Map();
  const triples = new Map();
  const tuples = new Map();
  const traces = new Map();
  const frontier = [];
  const selected = [];
  const mandatory = [];
  let totalRanges = 0;

  if (feedback) await feedback.reset();

  function rarity(outcomes) {
    let best = 0;
    let sum = 0;
    for (const key of outcomes) {
      const weight = 1 / traces.get(key);
      sum += weight;
      if (weight > best) best = weight;
    }
    return (best + sum / outcomes.size) / 2;
  }

  function neighborBonus(candidateSingles) {
    if (!frontier.length || candidateSingles.length < 2) return 0;
    let best = 0;
    for (const seedSingles of frontier) {
      if (seedSingles.length !== candidateSingles.length) continue;
      let diff = 0;
      for (let i = 0; i < seedSingles.length; i++) {
        if (seedSingles[i] !== candidateSingles[i] && ++diff > 2) break;
      }
      if (diff === 1) return 0.35;
      if (diff === 2 && best < 0.15) best = 0.15;
    }
    return best;
  }

  function score(features) {
    let singleScore = 0;
    for (const key of features.singles) {
      const hit = singles.get(key);
      singleScore += hit
        ? 0.5 / hit.count + rarity(hit.outcomes) + 0.25 * (hit.gain / hit.count)
        : 4;
    }
    let total = singleScore / features.singles.length;
    if (features.pairs.length) {
      let pairScore = 0;
      for (const key of features.pairs) {
        const hit = pairs.get(key);
        pairScore += hit
          ? 1 / hit.count + 1.5 * rarity(hit.outcomes) + 0.35 * (hit.gain / hit.count)
          : 3;
      }
      total += pairScore / features.pairs.length;
    }
    if (features.triples.length) {
      let tripleScore = 0;
      for (const key of features.triples) {
        const count = triples.get(key);
        tripleScore += count ? 0.25 / count : 1.5;
      }
      total += tripleScore / features.triples.length;
    }
    const repeats = tuples.get(features.tuple) ?? 0;
    if (repeats === 0) total += neighborBonus(features.singles);
    return total / (1 + 2 * repeats);
  }

  function recordHit(table, key, trace, credit) {
    const entry = table.get(key);
    if (entry) {
      entry.count++;
      entry.gain += credit;
      entry.outcomes.add(trace);
    } else {
      table.set(key, { count: 1, gain: credit, outcomes: new Set([trace]) });
    }
  }

  for (let slot = 0; slot < start + draws; slot++) {
    let index = slot;
    let features = interactions(axes(pool[index]));
    // NOTE(@kitten): The first lane reproduces ordinary fast-check draws. Reserve one in four.
    if (guided && slot >= start && (slot - start) % 4 !== 0) {
      let best = score(features);
      for (let lane = 1; lane < candidates; lane++) {
        const candidate = slot + lane * draws;
        const next = interactions(axes(pool[candidate]));
        const rank = score(next);
        if (rank > best) {
          index = candidate;
          features = next;
          best = rank;
        }
      }
    }
    const checkpoints = [];
    const events = outcome ? [] : undefined;
    const observe = outcome
      ? (name, value) => {
          checkpoints.push(name);
          events.push({ checkpoint: name, value });
        }
      : name => checkpoints.push(name);
    const input = fc.stringify(pool[index]);
    const failure = await checkDraw(spec, seed, index, input, observe, value => {
      if (slot < start) mandatory.push(value);
      onPass?.(value);
    });
    if (failure) return { failure };
    const trace = outcome
      ? JSON.stringify([checkpoints, outcome(pool[index], events)])
      : JSON.stringify(checkpoints);
    const isNewOutcome = !traces.has(trace);
    traces.set(trace, (traces.get(trace) ?? 0) + 1);
    let newRanges = 0;
    if (feedback) {
      const delta = await feedback.delta();
      newRanges = delta.added;
      totalRanges = delta.total;
    }
    const credit = (isNewOutcome ? 1 : 0) + (newRanges > 0 ? Math.min(2, Math.log2(newRanges + 1)) : 0);
    if (credit > 0 && !tuples.has(features.tuple)) {
      frontier.push(features.singles);
      if (frontier.length > maxFrontier) frontier.shift();
    }
    tuples.set(features.tuple, (tuples.get(features.tuple) ?? 0) + 1);
    for (const key of features.singles) recordHit(singles, key, trace, credit);
    for (const key of features.pairs) recordHit(pairs, key, trace, credit);
    for (const key of features.triples) triples.set(key, (triples.get(key) ?? 0) + 1);
    if (slot >= start) selected.push({ path: String(index), input });
  }
  spec.verifyInputs?.(mandatory);
  return {
    report: {
      name: spec.name,
      tuples: tuples.size,
      pairs: pairs.size,
      triples: triples.size,
      traces: traces.size,
      ...(feedback ? { ranges: totalRanges } : {}),
      selected,
    },
  };
}

export function plannedIndices(spec, selected) {
  const { draws, examples } = spec;
  assert.equal(selected.length, draws, 'Incomplete exploration plan for ' + spec.name);
  return selected.map(({ path, input }, slot) => {
    const index = Number(path);
    const offset = index - examples.length - slot;
    assert.ok(
      String(index) === path &&
        Number.isSafeInteger(index) &&
        offset >= 0 &&
        offset % draws === 0 &&
        offset < draws * candidates,
      'Invalid draw index for ' + spec.name,
    );
    return { index, input };
  });
}

export async function replayGuided(spec, seed, selected, onPass) {
  const planned = plannedIndices(spec, selected);
  const mandatory = [];
  for (let slot = 0; slot < spec.examples.length; slot++) {
    const input = fc.stringify(spec.examples[slot]);
    const failure = await checkDraw(spec, seed, slot, input, undefined, value => {
      mandatory.push(value);
      onPass?.(value);
    });
    if (failure) return { failure };
  }
  for (const { index, input } of planned) {
    const failure = await checkDraw(spec, seed, index, input, undefined, onPass);
    if (failure) return { failure };
  }
  spec.verifyInputs?.(mandatory);
  return {};
}
