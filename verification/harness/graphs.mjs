// @ref LLP 0004#model-derived-schedules
import assert from 'node:assert/strict';
import { check, formatValue } from 'tla-ts';

export async function loadModel(name, definition) {
  const {
    load,
    admit,
    choices = node => node.out,
    translate,
    readState = state => state.getRecord(),
    traversal = 'paths',
    maxSteps = 100_000,
    minPaths = 1,
    minEdges = 1,
  } = definition;
  const spec = await load();
  const initial = [];
  const states = new Map();
  const edges = [];
  function node(state) {
    if (!states.has(state.fingerprint))
      states.set(state.fingerprint, { id: states.size, value: readState(state), out: [] });
    return states.get(state.fingerprint);
  }
  const result = await check({
    ...spec,
    workers: 1,
    stateGraph: {
      addInitialState(state) {
        initial.push(node(state));
      },
      addStep(before, after, action) {
        const from = node(before);
        const to = node(after);
        const edge = { id: edges.length, from, to, action: action.signature };
        edges.push(edge);
        from.out.push(edge);
      },
    },
  });
  assert.equal(result.status, 'success', name + ': ' + (result.failure?.message ?? result.status));
  assert.equal(states.size, result.distinctStates);
  assert.ok(initial.length && edges.length, name);
  const starts = initial.filter(node => !admit || admit(node.value));
  const { roots, next } = adjacency(name, starts, edges, choices, maxSteps);
  const projected = schedules(name, roots, next, traversal, maxSteps);
  // NOTE(@kitten): Saved fast-check inputs include property order, with path first.
  const plans = projected.map(path => ({
    path: [...path],
    ...translate(path.map(id => edges[id])),
  }));
  return {
    name,
    nodes: [...states.values()],
    edges,
    roots,
    next,
    projected,
    plans,
    minPaths,
    minEdges,
  };
}

// NOTE(@kitten): An incoming edge can affect which actions the driver can take next.
function adjacency(name, starts, edges, choices, maxSteps) {
  assert.ok(Number.isSafeInteger(maxSteps) && maxSteps > 0, name + ' invalid maxSteps');
  const roots = new Set();
  const reachable = new Set();
  const next = new Map();
  let count = 0;
  function follow(node, previous, ids) {
    for (const edge of choices(node, previous)) {
      assert.ok(edge?.from === node && edges[edge.id] === edge, name + ' illegal transition');
      assert.ok(!ids.has(edge.id), name + ' duplicate choice');
      count++;
      assert.ok(count <= maxSteps, name + ' projection exceeds maxSteps');
      ids.add(edge.id);
      reachable.add(edge);
    }
  }
  for (const start of starts) follow(start, undefined, roots);
  for (const edge of reachable) {
    const ids = new Set();
    next.set(edge.id, ids);
    follow(edge.to, edge, ids);
  }
  return { roots, next };
}

function schedules(name, roots, next, traversal, maxSteps) {
  const paths = [];
  let steps = 0;
  function emit(path) {
    steps += path.length;
    assert.ok(steps <= maxSteps, name + ' schedules exceed maxSteps');
    paths.push(path);
  }
  if (traversal === 'paths') {
    const prefix = new Set();
    function visit(id) {
      assert.ok(!prefix.has(id), name + ' cyclic projection requires pairs traversal');
      prefix.add(id);
      const successors = next.get(id);
      if (!successors.size) emit([...prefix]);
      for (const child of successors) visit(child);
      prefix.delete(id);
    }
    for (const id of roots) visit(id);
  } else {
    assert.equal(traversal, 'pairs', name + ' unknown traversal');
    // NOTE(@kitten): Breadth-first insertion gives each edge one shortest legal prefix.
    const parent = new Map();
    for (const id of roots) parent.set(id, undefined);
    for (const id of parent.keys()) {
      const successors = next.get(id);
      if (!successors.size) {
        if (roots.has(id)) emit([id]);
        continue;
      }
      const prefix = [];
      for (let at = id; at !== undefined; at = parent.get(at)) prefix.push(at);
      prefix.reverse();
      for (const child of successors) {
        emit([...prefix, child]);
        if (!parent.has(child)) parent.set(child, id);
      }
    }
  }
  return paths;
}

export function checkProjection(model) {
  const { name, plans, projected, minPaths, minEdges } = model;
  const required = new Set(projected.map(path => path.join()));
  assert.equal(required.size, projected.length, name + ' duplicate path');
  assert.ok(required.size >= minPaths, name + ' lost projected paths');
  for (const { path } of plans)
    assert.ok(required.delete(path.join()), name + ' unexpected or duplicate plan ' + path);
  assert.equal(required.size, 0, name + ' missing plans for ' + [...required].join(' / '));
  const counts = transitions(model, projected);
  assert.ok(counts.edges >= minEdges, name + ' lost projected edges');
  checkCoverage(name, counts);
}

export function checkCoverage(name, { edges, eligible, pairs, eligiblePairs }) {
  assert.ok(Number.isSafeInteger(eligible) && eligible > 0, name + ' invalid transition count');
  assert.ok(
    Number.isSafeInteger(eligiblePairs) && eligiblePairs >= 0,
    name + ' invalid pair count',
  );
  assert.equal(edges, eligible, name + ' missing transitions');
  assert.equal(pairs, eligiblePairs, name + ' missing transition pairs');
}

function endpoint(edge) {
  return { id: edge.id, from: edge.from.id, to: edge.to.id, action: edge.action };
}

function transitions({ name, roots, next, edges }, paths) {
  const visited = new Set();
  const pairs = new Set();
  for (const path of paths) {
    assert.ok(roots.has(path[0]), name + ' invalid initial transition');
    for (const [i, id] of path.entries()) {
      visited.add(id);
      if (!i) continue;
      const previous = path[i - 1];
      assert.ok(next.get(previous).has(id), name + ' invalid transition pair');
      pairs.add(previous + ',' + id);
    }
  }
  const missingPairs = [];
  let eligiblePairs = 0;
  for (const [id, successors] of next) {
    eligiblePairs += successors.size;
    for (const child of successors) {
      if (!pairs.has(id + ',' + child))
        missingPairs.push([endpoint(edges[id]), endpoint(edges[child])]);
    }
  }
  return {
    visited,
    edges: visited.size,
    eligible: next.size,
    pairs: pairs.size,
    eligiblePairs,
    missingPairs,
  };
}

export function coverage(model, paths) {
  const { visited, ...counts } = transitions(model, paths);
  const reached = new Set();
  for (const id of visited) {
    reached.add(model.edges[id].from);
    reached.add(model.edges[id].to);
  }
  const missing = model.edges
    .filter(e => !visited.has(e.id))
    .map(e => ({
      ...endpoint(e),
      reason: model.next.has(e.id) ? 'unvisited' : 'outside driver',
    }));
  return {
    paths: new Set(paths.map(path => path.join())).size,
    states: reached.size,
    totalStates: model.nodes.length,
    ...counts,
    totalEdges: model.edges.length,
    missing,
    nodes: model.nodes.map(node => ({
      id: node.id,
      reached: reached.has(node),
      state: Object.fromEntries(
        Object.entries(node.value).map(([key, v]) => [key, formatValue(v)]),
      ),
    })),
  };
}
