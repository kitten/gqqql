// @ref LLP 0004#typescript-inputs
import assert from 'node:assert/strict';

// NOTE(@kitten): Each field is active only under the enclosing record alternative.
export function combinations(axes, { exhaustive = 64, maxPairs = 50_000 } = {}) {
  assert.ok(Number.isSafeInteger(exhaustive) && exhaustive >= 0, 'Invalid exhaustive limit');
  assert.ok(Number.isSafeInteger(maxPairs) && maxPairs > 0, 'Invalid maxPairs');
  const required = new Map();
  const choices = axes.reduce((count, axis) => count + axis.options.length, 0);
  assert.ok(choices <= maxPairs, 'Input choices exceed maxPairs');
  const key = (a, b) => Math.min(a.id, b.id) * choices + Math.max(a.id, b.id);
  function select(row, option) {
    for (let current = option; current; current = current.axis.parent) {
      const other = row.get(current.axis);
      if (other) return other === current;
      row.set(current.axis, current);
    }
    return true;
  }
  function requirePair(a, b) {
    assert.ok(required.size < maxPairs, 'Input combinations exceed maxPairs');
    required.set(key(a, b), [a, b]);
  }
  for (const axis of axes) {
    for (const a of axis.options) {
      requirePair(a, a);
      for (let i = axis.index + 1; i < axes.length; i++) {
        for (const b of axes[i].options) {
          const row = new Map();
          select(row, a);
          if (select(row, b)) requirePair(a, b);
        }
      }
    }
  }

  function active(row, { parent }) {
    return !parent || row.get(parent.axis) === parent;
  }
  function cover(row, missing) {
    for (const a of row.values()) for (const b of row.values()) missing.delete(key(a, b));
  }
  function enumerate() {
    let rows = [new Map()];
    for (const axis of axes) {
      const count = rows.filter(row => active(row, axis)).length;
      if (rows.length + count * (axis.options.length - 1) > exhaustive) return;
      rows = rows.flatMap(row =>
        active(row, axis) ? axis.options.map(o => new Map(row).set(axis, o)) : [row],
      );
    }
    return rows;
  }

  function pairwise() {
    const rows = [];
    // NOTE(@kitten): Seed each row with a missing pair, then greedily cover other pairs.
    const missing = new Map(required);
    for (const [a, b] of missing.values()) {
      const row = new Map();
      select(row, a);
      select(row, b);
      for (const axis of axes) {
        if (row.has(axis) || !active(row, axis)) continue;
        let best,
          score = -1;
        for (const option of axis.options) {
          let count = 0;
          for (const other of row.values()) if (missing.has(key(option, other))) count++;
          if (count > score) {
            best = option;
            score = count;
          }
        }
        row.set(axis, best);
      }
      rows.push(row);
      cover(row, missing);
    }
    return rows;
  }

  const exhaustiveRows = enumerate();
  const full = exhaustiveRows !== undefined;
  const vectors = (exhaustiveRows ?? pairwise()).map(row =>
    axes.map(axis => row.get(axis)?.index ?? 0),
  );
  function verify(inputs) {
    const missing = new Set(required.keys());
    const seen = new Set();
    for (const indices of inputs) {
      const row = new Map();
      for (const [i, axis] of axes.entries()) {
        if (active(row, axis)) row.set(axis, axis.options[indices[i]]);
      }
      cover(row, missing);
      if (full) seen.add(Array.from(row.values(), choice => choice.id).join());
    }
    if (missing.size) {
      const pair = required.get(missing.values().next().value);
      assert.fail(
        'Missing input boundary: ' + pair.map(o => o.axis.path + '=' + o.index).join(', '),
      );
    }
    if (full) assert.equal(seen.size, vectors.length, 'Missing exhaustive input');
  }
  verify(vectors);
  return { vectors, verify, full, pairs: required.size - choices, choices };
}
