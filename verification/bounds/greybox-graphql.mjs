// @ref LLP 0004#generated-bounds
// @ref LLP 0021#generate-the-domain
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import fc from 'fast-check';
import { createLoader, lazy } from '@gqqql/execution';
import {
  ExecutionDeadline,
  inputDeadlineExceeded,
  operationDeadline,
  returnedErrors,
} from '@gqqql/execution/internal';
import * as shim from '@gqqql/graphql-js';
import { print } from '@gqqql/printer';
import { createGraphQL } from '@gqqql/runtime';
import { specifiedRules, validate } from '@gqqql/validation';

async function withoutUnhandledRejections(run) {
  const leaked = [];
  const listener = reason => leaked.push(reason);
  process.on('unhandledRejection', listener);
  try {
    const result = await run();
    await turn();
    assert.deepEqual(leaked, [], 'Unexpected unhandledRejection');
    return result;
  } finally {
    process.off('unhandledRejection', listener);
  }
}

function deepMerge(target, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return structuredClone(patch);
  const out = target && typeof target === 'object' && !Array.isArray(target) ? target : {};
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      out[key] &&
      typeof out[key] === 'object' &&
      !Array.isArray(out[key])
    ) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

function assembleIncremental(frames) {
  assert.ok(frames.length >= 1, 'Expected at least one incremental frame');
  const first = frames[0];
  let root = first.data ? structuredClone(first.data) : first.data;
  const active = new Map();
  const completedIds = new Set();
  const errors = [...(first.errors ?? [])];
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (i < frames.length - 1) assert.equal(frame.hasNext, true, 'Non-terminal frame hasNext');
    else assert.equal(frame.hasNext, false, 'Terminal frame hasNext');
  }
  for (const entry of first.pending ?? []) {
    assert.ok(!active.has(entry.id), 'Duplicate pending id ' + entry.id);
    active.set(entry.id, entry);
  }
  for (const frame of frames.slice(1)) {
    for (const entry of frame.pending ?? []) {
      assert.ok(!active.has(entry.id) && !completedIds.has(entry.id), 'Reused pending id ' + entry.id);
      active.set(entry.id, entry);
    }
    for (const patch of frame.incremental ?? []) {
      const target = active.get(patch.id);
      assert.ok(target, 'Patch for unknown pending id ' + patch.id);
      if (patch.errors) errors.push(...patch.errors);
      const fullPath = [...target.path, ...(patch.subPath ?? [])];
      if (patch.items) {
        let cursor = root;
        for (const seg of target.path) cursor = cursor?.[seg];
        if (Array.isArray(cursor)) {
          const start = typeof patch.subPath?.[0] === 'number' ? patch.subPath[0] : cursor.length;
          for (let i = 0; i < patch.items.length; i++) {
            cursor[start + i] = structuredClone(patch.items[i]);
          }
        }
      } else if ('data' in patch) {
        if (!fullPath.length) {
          root = deepMerge(root, patch.data);
        } else {
          let cursor = root;
          for (const seg of fullPath) cursor = cursor?.[seg];
          if (cursor && typeof cursor === 'object' && !Array.isArray(cursor)) {
            deepMerge(cursor, patch.data);
          }
        }
      }
    }
    for (const done of frame.completed ?? []) {
      assert.ok(active.delete(done.id), 'Completed unknown pending id ' + done.id);
      completedIds.add(done.id);
      if (done.errors) errors.push(...done.errors);
    }
  }
  return { data: root, errors, dangling: active.size, completed: completedIds.size };
}

export function greyboxGraphqlProperties({ property }) {
  greyboxExecutionAstProperty(property);
  greyboxValidationPolicyAstProperty(property);
  greyboxSchemaExtensionProperty(property);
}

const EXEC_SDL = `
  enum Flag { ONE TWO }
  interface Entity { id: Int! label: String }
  union Entry = Node | Leaf
  type Query {
    ping: String!
    node(n: Int = 1): Node
    nodes(n: Int = 3): [Node]
    strictNodes(n: Int = 2): [Node!]!
    entities: [Entity]
    entries: [Entry]
    matrix: [[Node]]
    nums: [Int]
    strictNums: [Int!]
    leaf: Leaf
  }
  type Mutation {
    write(n: Int = 1): Node
    writeList(n: Int = 3): [Node]
  }
  type Node implements Entity {
    id: Int!
    label: String
    strict: String!
    flag: Flag
    child: Node
    leaf: Leaf
    items: [Leaf]
    strictItems: [Leaf!]
    nums: [Int]
  }
  type Leaf implements Entity {
    id: Int!
    label: String
    strict: String!
    code: Int
  }
`;

const EXEC_FIELDS = {
  Query: [
    { name: 'ping', type: 'scalar' },
    { name: 'node', type: 'Node', hasN: true },
    { name: 'nodes', type: 'Node', list: true, hasN: true },
    { name: 'strictNodes', type: 'Node', list: true, hasN: true },
    { name: 'entities', type: 'Entity', list: true },
    { name: 'entries', type: 'Entry', list: true },
    { name: 'matrix', type: 'Node', list: true, nestedList: true },
    { name: 'nums', type: 'scalar', list: true },
    { name: 'strictNums', type: 'scalar', list: true },
    { name: 'leaf', type: 'Leaf' },
  ],
  Mutation: [
    { name: 'write', type: 'Node', hasN: true },
    { name: 'writeList', type: 'Node', list: true, hasN: true },
  ],
  Node: [
    { name: 'id', type: 'scalar' },
    { name: 'label', type: 'scalar' },
    { name: 'strict', type: 'scalar' },
    { name: 'flag', type: 'scalar' },
    { name: 'child', type: 'Node' },
    { name: 'leaf', type: 'Leaf' },
    { name: 'items', type: 'Leaf', list: true },
    { name: 'strictItems', type: 'Leaf', list: true },
    { name: 'nums', type: 'scalar', list: true },
  ],
  Leaf: [
    { name: 'id', type: 'scalar' },
    { name: 'label', type: 'scalar' },
    { name: 'strict', type: 'scalar' },
    { name: 'code', type: 'scalar' },
  ],
  Entity: [
    { name: 'id', type: 'scalar' },
    { name: 'label', type: 'scalar' },
  ],
  Entry: [{ name: '__typename', type: 'scalar' }],
};

const EXEC_TARGETS = {
  Query: ['Query'],
  Mutation: ['Mutation'],
  Node: ['Node', 'Entity'],
  Leaf: ['Leaf', 'Entity'],
  Entity: ['Entity', 'Node', 'Leaf'],
  Entry: ['Node', 'Leaf', 'Entity'],
};

function makeLeafNode(parent, rng) {
  const specs = EXEC_FIELDS[parent].filter(f => f.type === 'scalar');
  return { k: 'f', n: specs.length ? rng.pick(specs).name : '__typename' };
}

function makeExecSelection(parent, depth, rng) {
  if (depth >= 3) return makeLeafNode(parent, rng);
  const roll = rng.next();
  if (roll < 0.25) {
    const on = rng.pick(EXEC_TARGETS[parent]);
    const defer =
      rng.chance(0.55) ? { m: rng.pick(['on', 'off', 'var']), l: rng.pick(['', 'd1', 'd2']) } : null;
    return {
      k: 'i',
      on,
      d: defer,
      c: [makeLeafNode(on, rng)],
    };
  }
  const spec = rng.pick(EXEC_FIELDS[parent]);
  const node = { k: 'f', n: spec.name };
  if (rng.chance(0.25)) node.a = rng.pick(['a0', 'a1', 'a2']);
  if (spec.hasN && rng.chance(0.4)) node.arg = rng.int(0, 4);
  if (rng.chance(0.18)) node.inc = rng.pick(['t', 'f', 'v']);
  if (rng.chance(0.18)) node.skp = rng.pick(['t', 'f', 'v']);
  if (spec.list && rng.chance(0.55)) {
    node.st = { i: rng.int(0, 2), m: rng.pick(['on', 'off', 'var']), l: rng.pick(['', 's1']) };
  }
  if (spec.type !== 'scalar') {
    node.c = [makeLeafNode(spec.type, rng)];
    if (depth < 2 && rng.chance(0.45)) node.c.push(makeExecSelection(spec.type, depth + 1, rng));
  }
  return node;
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function collectExecContainers(parent, list, depth, out) {
  out.push({ parent, list, depth });
  for (const node of list) {
    if (node.k === 'i' && Array.isArray(node.c)) {
      collectExecContainers(node.on || parent, node.c, depth + 1, out);
    } else if (node.k === 'f' && Array.isArray(node.c)) {
      const spec = EXEC_FIELDS[parent]?.find(f => f.name === node.n);
      if (spec && spec.type !== 'scalar') collectExecContainers(spec.type, node.c, depth + 1, out);
    }
  }
}

function renderExecDir(node) {
  let out = '';
  if (node.inc) out += ` @include(if: ${node.inc === 't' ? 'true' : node.inc === 'f' ? 'false' : '$inc'})`;
  if (node.skp) out += ` @skip(if: ${node.skp === 't' ? 'true' : node.skp === 'f' ? 'false' : '$skp'})`;
  if (node.st) {
    const cond = node.st.m === 'on' ? 'true' : node.st.m === 'off' ? 'false' : '$strOn';
    const label = node.st.l ? `, label: "${node.st.l}"` : '';
    out += ` @stream(initialCount: ${node.st.i}, if: ${cond}${label})`;
  }
  if (node.d) {
    const cond = node.d.m === 'on' ? 'true' : node.d.m === 'off' ? 'false' : '$defOn';
    const label = node.d.l ? `, label: "${node.d.l}"` : '';
    out += ` @defer(if: ${cond}${label})`;
  }
  return out;
}

function renderExecSelections(list) {
  return list
    .map(node => {
      if (node.k === 'i') {
        const cond = node.on ? ` on ${node.on}` : '';
        return `...${cond}${renderExecDir(node)} { ${renderExecSelections(node.c)} }`;
      }
      if (node.k === 's') {
        return `...${node.n}${renderExecDir(node)}`;
      }
      const alias = node.a ? `${node.a}: ` : '';
      const arg = typeof node.arg === 'number' ? `(n: ${node.arg})` : '';
      const sub = node.c ? ` { ${renderExecSelections(node.c)} }` : '';
      return `${alias}${node.n}${arg}${renderExecDir(node)}${sub}`;
    })
    .join(' ');
}

function renderExecDocument(genome) {
  const selBody = renderExecSelections(genome.sels);
  const usedFrags = genome.frags.filter(f => selBody.includes('...' + f.n));
  const frags = usedFrags
    .map(f => `fragment ${f.n} on ${f.on} { ${renderExecSelections(f.c)} }`)
    .join('\n');
  const fullBody = selBody + '\n' + frags;
  const varDefs = [];
  if (fullBody.includes('$inc')) varDefs.push('$inc: Boolean = true');
  if (fullBody.includes('$skp')) varDefs.push('$skp: Boolean = false');
  if (fullBody.includes('$defOn')) varDefs.push('$defOn: Boolean! = true');
  if (fullBody.includes('$strOn')) varDefs.push('$strOn: Boolean! = true');
  const vars = varDefs.length ? `(${varDefs.join(', ')})` : '';
  const op = `${genome.op} Op${vars} { ${selBody} }`;
  return frags ? op + '\n' + frags : op;
}

function mutateExecGenome(original, rng) {
  const g = cloneJson(original);
  const rootType = g.op === 'mutation' ? 'Mutation' : 'Query';
  const containers = [];
  collectExecContainers(rootType, g.sels, 0, containers);
  for (const frag of g.frags) collectExecContainers(frag.on, frag.c, 1, containers);

  const action = rng.int(0, 9);
  if (action === 0) {
    const target = rng.pick(containers);
    if (target.list.length < 6) {
      target.list.push(makeExecSelection(target.parent, target.depth, rng));
    }
  } else if (action === 1) {
    const target = rng.pick(containers);
    if (target.list.length > 1) {
      target.list.splice(rng.int(0, target.list.length - 1), 1);
    }
  } else if (action === 2) {
    const target = rng.pick(containers);
    const idx = rng.int(0, target.list.length - 1);
    const wrapped = target.list[idx];
    if (target.depth < 3) {
      target.list[idx] = {
        k: 'i',
        on: target.parent,
        d: { m: rng.pick(['on', 'off', 'var']), l: rng.pick(['', 'w1', 'w2']) },
        c: [wrapped],
      };
    }
  } else if (action === 3) {
    const target = rng.pick(containers);
    const node = rng.pick(target.list);
    if (node.k === 'f') {
      const spec = EXEC_FIELDS[target.parent]?.find(f => f.name === node.n);
      if (spec?.list) {
        node.st = node.st
          ? rng.chance(0.35)
            ? null
            : { i: rng.int(0, 2), m: rng.pick(['on', 'off', 'var']), l: rng.pick(['', 's1', 's2']) }
          : { i: rng.int(0, 2), m: rng.pick(['on', 'off', 'var']), l: rng.pick(['', 's1']) };
      } else {
        node.a = node.a ? null : rng.pick(['a0', 'a1', 'a2']);
      }
    } else if (node.k === 'i') {
      node.d = node.d
        ? rng.chance(0.3)
          ? null
          : { m: rng.pick(['on', 'off', 'var']), l: rng.pick(['', 'd1', 'd2']) }
        : { m: 'on', l: 'd1' };
    }
  } else if (action === 4) {
    const target = rng.pick(containers);
    const node = rng.pick(target.list);
    if (rng.chance(0.5)) node.inc = node.inc ? null : rng.pick(['t', 'f', 'v']);
    else node.skp = node.skp ? null : rng.pick(['t', 'f', 'v']);
  } else if (action === 5) {
    if (g.frags.length === 0) {
      g.frags.push({ n: 'FNode', on: 'Node', c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'strict' }] });
    }
    const nodeContainers = containers.filter(c => c.parent === 'Node' || c.parent === 'Entity');
    if (nodeContainers.length) {
      const target = rng.pick(nodeContainers);
      if (target.list.length < 6) {
        target.list.push({
          k: 's',
          n: 'FNode',
          d: rng.chance(0.6) ? { m: rng.pick(['on', 'off', 'var']), l: 'fn' } : null,
        });
      }
    }
  } else if (action === 6) {
    const key = rng.pick(['inc', 'skp', 'defOn', 'strOn']);
    g.vars[key] = !g.vars[key];
  } else if (action === 7) {
    g.op = g.op === 'query' ? 'mutation' : 'query';
    g.sels =
      g.op === 'mutation'
        ? [
            { k: 'f', n: 'write', arg: rng.int(1, 3), c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'strict' }] },
            {
              k: 'f',
              n: 'writeList',
              arg: rng.int(1, 3),
              st: rng.chance(0.6) ? { i: rng.int(0, 1), m: 'on', l: 'ms' } : null,
              c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'label' }],
            },
          ]
        : [
            {
              k: 'f',
              n: 'nodes',
              arg: rng.int(1, 3),
              st: rng.chance(0.6) ? { i: rng.int(0, 1), m: 'on', l: 'qs' } : null,
              c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'strict' }],
            },
          ];
  } else if (action === 8) {
    g.host.style = rng.pick(['plain', 'rich', 'default', 'mixed']);
    g.host.list = rng.pick(['array', 'syncIter', 'asyncIter']);
    g.host.fault = rng.pick(['none', 'null', 'throw', 'reject', 'lazy', 'errorValue', 'iterThrow', 'signal']);
    g.host.faultAt = rng.int(0, 2);
  } else {
    g.host.delay = rng.pick(['none', 'micro', 'stagger']);
    g.host.flush = rng.pick([0, 2]);
    g.host.maxPending = rng.pick([null, 1, 2, 4]);
    g.host.deadline = rng.pick(['none', 'tight']);
    g.host.returnedErrors = !g.host.returnedErrors;
    g.host.loader = !g.host.loader;
  }
  return g;
}

function shrinkExecGenome(genome) {
  const candidates = [];
  if (genome.sels.length > 1) {
    for (let i = 0; i < genome.sels.length; i++) {
      const next = cloneJson(genome);
      next.sels.splice(i, 1);
      candidates.push(next);
    }
  }
  if (genome.frags.length > 0) {
    const next = cloneJson(genome);
    next.frags = [];
    const stripSpreads = list =>
      list
        .filter(n => n.k !== 's')
        .map(n => (n.c ? { ...n, c: stripSpreads(n.c) } : n));
    next.sels = stripSpreads(next.sels);
    if (next.sels.length) candidates.push(next);
  }
  if (genome.host.deadline !== 'none') {
    candidates.push({ ...cloneJson(genome), host: { ...genome.host, deadline: 'none' } });
  }
  if (genome.host.fault !== 'none') {
    candidates.push({ ...cloneJson(genome), host: { ...genome.host, fault: 'none' } });
  }
  if (genome.host.maxPending !== null) {
    candidates.push({ ...cloneJson(genome), host: { ...genome.host, maxPending: null } });
  }
  if (genome.host.flush !== 0) {
    candidates.push({ ...cloneJson(genome), host: { ...genome.host, flush: 0 } });
  }
  if (genome.host.delay !== 'none') {
    candidates.push({ ...cloneJson(genome), host: { ...genome.host, delay: 'none' } });
  }
  return candidates;
}

function greyboxExecutionAstProperty(property) {
  const api = createGraphQL({ features: { incrementalDelivery: true } });
  const schema = api.schemaFromSDL(EXEC_SDL);

  const seedExamples = [
    {
      op: 'query',
      vars: { inc: true, skp: false, defOn: true, strOn: true },
      frags: [{ n: 'FNode', on: 'Node', c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'strict' }] }],
      sels: [
        { k: 'f', n: 'ping' },
        {
          k: 'f',
          n: 'nodes',
          arg: 3,
          st: { i: 1, m: 'on', l: 's0' },
          c: [
            { k: 'f', n: 'id' },
            { k: 'i', on: 'Node', d: { m: 'on', l: 'd0' }, c: [{ k: 'f', n: 'strict' }, { k: 's', n: 'FNode' }] },
          ],
        },
        {
          k: 'i',
          on: 'Query',
          d: { m: 'on', l: 'd1' },
          c: [
            {
              k: 'f',
              n: 'strictNodes',
              arg: 2,
              c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'strict' }],
            },
          ],
        },
      ],
      host: {
        style: 'mixed',
        list: 'asyncIter',
        fault: 'none',
        faultAt: 1,
        delay: 'stagger',
        flush: 2,
        maxPending: null,
        deadline: 'none',
        returnedErrors: false,
        loader: true,
      },
    },
    {
      op: 'query',
      vars: { inc: true, skp: false, defOn: true, strOn: true },
      frags: [],
      sels: [
        {
          k: 'f',
          n: 'nodes',
          arg: 3,
          c: [
            { k: 'f', n: 'id' },
            { k: 'f', n: 'strict' },
            { k: 'f', n: 'child', c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'label' }] },
          ],
        },
        {
          k: 'f',
          n: 'entries',
          c: [
            { k: 'f', n: '__typename' },
            { k: 'i', on: 'Node', d: { m: 'on', l: 'dn' }, c: [{ k: 'f', n: 'id' }] },
            { k: 'i', on: 'Leaf', c: [{ k: 'f', n: 'code' }] },
          ],
        },
      ],
      host: {
        style: 'rich',
        list: 'array',
        fault: 'signal',
        faultAt: 1,
        delay: 'micro',
        flush: 0,
        maxPending: 2,
        deadline: 'none',
        returnedErrors: true,
        loader: false,
      },
    },
    {
      op: 'mutation',
      vars: { inc: true, skp: false, defOn: true, strOn: true },
      frags: [],
      sels: [
        {
          k: 'f',
          n: 'write',
          arg: 2,
          c: [
            { k: 'f', n: 'id' },
            {
              k: 'f',
              n: 'items',
              st: { i: 0, m: 'on', l: 'mi' },
              c: [{ k: 'f', n: 'id' }, { k: 'f', n: 'strict' }],
            },
          ],
        },
        {
          k: 'i',
          on: 'Mutation',
          d: { m: 'on', l: 'md' },
          c: [{ k: 'f', n: 'writeList', arg: 2, c: [{ k: 'f', n: 'id' }] }],
        },
      ],
      host: {
        style: 'plain',
        list: 'syncIter',
        fault: 'throw',
        faultAt: 0,
        delay: 'none',
        flush: 0,
        maxPending: null,
        deadline: 'none',
        returnedErrors: false,
        loader: false,
      },
    },
  ];

  const arbitrary = fc
    .record({
      base: fc.integer({ min: 0, max: seedExamples.length - 1 }),
      steps: fc.integer({ min: 1, max: 4 }),
      salt: fc.integer({ min: 0, max: 0x7fffffff }),
    })
    .map(({ base, steps, salt }) => {
      let state = (salt ^ 0x9e3779b9) >>> 0;
      const rng = {
        next() {
          state = (state + 0x6d2b79f5) >>> 0;
          let t = Math.imul(state ^ (state >>> 15), 1 | state);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        },
        int(min, max) {
          return min + Math.floor(this.next() * (max - min + 1));
        },
        pick(items) {
          return items[Math.floor(this.next() * items.length)];
        },
        chance(p) {
          return this.next() < p;
        },
      };
      let genome = seedExamples[base];
      for (let i = 0; i < steps; i++) genome = mutateExecGenome(genome, rng);
      return genome;
    });

  property({
    name: 'greybox incremental and execution ast',
    states: ['invalid', 'assembled', 'inlineMatch', 'errorPath', 'limitOrTimeout'],
    examples: seedExamples,
    arbitrary,
    draws: 72,
    greybox: {
      mutate: mutateExecGenome,
      shrink: shrinkExecGenome,
      render: genome => JSON.stringify(genome),
    },
    outcome(genome, events) {
      return [
        genome.op,
        genome.host.style,
        genome.host.list,
        genome.host.fault,
        genome.host.deadline,
        genome.host.maxPending,
        ...events.map(e => e.checkpoint + ':' + e.value),
      ];
    },
    async predicate(genome, observe) {
      const source = renderExecDocument(genome);
      const document = api.parse(source, { maxTokens: 4096, maxSyntaxNesting: 64 });
      const validationErrors = api.validate(schema, document);
      if (validationErrors.length) {
        observe('invalid', validationErrors.length);
        return;
      }

      const openIterators = [];
      const host = genome.host;

      let activeDeadline;

      function tripTightDeadline() {
        if (activeDeadline && !activeDeadline.expired()) activeDeadline.expire();
      }

      function maybeDelay(index, value) {
        if (activeDeadline) tripTightDeadline();
        if (host.delay === 'none') return value;
        if (host.delay === 'micro') return Promise.resolve(value);
        return index % 2 === 0 ? Promise.resolve(value) : turn(value);
      }

      function makeLeaf(id) {
        return {
          __typename: 'Leaf',
          id,
          label: 'leaf-' + id,
          strict: host.fault === 'null' && id === host.faultAt ? null : 'sleaf-' + id,
          code: id * 10,
        };
      }

      function makeNode(id) {
        return {
          __typename: 'Node',
          id,
          label: 'node-' + id,
          strict: 'snode-' + id,
          flag: id % 2 === 0 ? 'ONE' : 'TWO',
          child: id < 2 ? { __typename: 'Node', id: id + 10, label: 'c-' + id, strict: 'sc-' + id, flag: 'ONE', child: null, leaf: makeLeaf(id + 10), items: [makeLeaf(id + 10)], strictItems: [makeLeaf(id + 10)], nums: [id] } : null,
          leaf: makeLeaf(id),
          items: [makeLeaf(id), makeLeaf(id + 1)],
          strictItems: [makeLeaf(id), makeLeaf(id + 1)],
          nums: [id, id + 1],
        };
      }

      function wrapList(items) {
        if (host.list === 'array') return items;
        if (host.list === 'syncIter') {
          return {
            [Symbol.iterator]() {
              let i = 0;
              let closed = false;
              const tracker = { closed: false };
              openIterators.push(tracker);
              return {
                next() {
                  if (closed || i >= items.length) {
                    tracker.closed = true;
                    return { done: true, value: undefined };
                  }
                  if (activeDeadline) tripTightDeadline();
                  if (host.fault === 'iterThrow' && i === host.faultAt) {
                    tracker.closed = true;
                    throw new Error('sync iter boom');
                  }
                  return { done: false, value: items[i++] };
                },
                return() {
                  closed = true;
                  tracker.closed = true;
                  return { done: true, value: undefined };
                },
              };
            },
          };
        }
        return {
          [Symbol.asyncIterator]() {
            let i = 0;
            let closed = false;
            const tracker = { closed: false };
            openIterators.push(tracker);
            return {
              async next() {
                if (closed || i >= items.length) {
                  tracker.closed = true;
                  return { done: true, value: undefined };
                }
                if (host.delay !== 'none') await turn();
                if (host.fault === 'iterThrow' && i === host.faultAt) {
                  tracker.closed = true;
                  throw new Error('async iter boom');
                }
                return { done: false, value: items[i++] };
              },
              async return() {
                closed = true;
                tracker.closed = true;
                return { done: true, value: undefined };
              },
            };
          },
        };
      }

      const lazyFaultLoader = createLoader({
        cache: false,
        batch: keys => keys.map(entry => maybeDelay(entry.index, entry.value)),
      });

      function applyEntryFault(index, value, view) {
        if (host.fault === 'signal' && view?.signal) {
          void view.signal.aborted;
        }
        if (index !== host.faultAt) return maybeDelay(index, value);
        if (host.fault === 'null') return maybeDelay(index, null);
        if (host.fault === 'throw') throw new Error('field throw ' + index);
        if (host.fault === 'reject') return Promise.reject(new Error('field reject ' + index));
        if (host.fault === 'lazy') return lazy(lazyFaultLoader, { index, value });
        if (host.fault === 'errorValue') return new Error('returned error ' + index);
        return maybeDelay(index, value);
      }

      const loader = host.loader
        ? createLoader({
            cache: true,
            batch: keys => Promise.resolve(keys.map(k => 'loaded-' + k)),
          })
        : undefined;

      function buildRequestAndOptions({ omitDeadline = false } = {}) {
        const rootValue = {
          ping: 'ok',
          node: makeNode(0),
          nodes: wrapList([makeNode(0), makeNode(1), makeNode(2)]),
          strictNodes: wrapList([makeNode(0), makeNode(1)]),
          entities: wrapList([makeNode(0), makeLeaf(1), makeNode(2)]),
          entries: wrapList([makeNode(0), makeLeaf(1)]),
          matrix: [[makeNode(0)], [makeNode(1)]],
          nums: [1, 2, 3],
          strictNums: [1, 2],
          leaf: makeLeaf(0),
          write: makeNode(0),
          writeList: wrapList([makeNode(0), makeNode(1), makeNode(2)]),
        };
        const plainResolvers = {
          'Query.nodes': (_s, args) => {
            const count = Math.max(0, Math.min(4, args.n ?? 3));
            return wrapList(Array.from({ length: count }, (_, i) => makeNode(i)));
          },
          'Query.strictNodes': (_s, args) => {
            const count = Math.max(0, Math.min(3, args.n ?? 2));
            return wrapList(Array.from({ length: count }, (_, i) => makeNode(i)));
          },
          'Mutation.write': (_s, args) => maybeDelay(0, makeNode(args.n ?? 1)),
          'Mutation.writeList': (_s, args) =>
            wrapList(Array.from({ length: Math.max(0, Math.min(4, args.n ?? 3)) }, (_, i) => makeNode(i))),
          'Node.strict': (src, _a, ctx) => {
            if (loader && ctx) return loader.load(src.id);
            return applyEntryFault(src.id, src.strict);
          },
          'Node.child': src => applyEntryFault(src.id, src.child),
        };
        const richResolvers = {
          'Query.nodes': (_s, args, _c, view) => {
            void view.signal;
            const count = Math.max(0, Math.min(4, args.n ?? 3));
            return wrapList(Array.from({ length: count }, (_, i) => makeNode(i)));
          },
          'Node.strict': (src, _a, _c, view) => applyEntryFault(src.id, src.strict, view),
          'Node.child': (src, _a, _c, view) => applyEntryFault(src.id, src.child, view),
          'Leaf.strict': (src, _a, _c, view) => applyEntryFault(src.id, src.strict, view),
        };
        const deadline =
          !omitDeadline && host.deadline === 'tight'
            ? new ExecutionDeadline(undefined, performance.now() + 50)
            : undefined;
        activeDeadline = deadline;
        if (deadline && host.style === 'default' && host.list === 'array') {
          deadline.expire();
        }
        const request = {
          schema,
          document,
          variables: genome.vars,
          root: rootValue,
          context: {},
          [returnedErrors]: host.returnedErrors,
          ...(deadline ? { [operationDeadline]: deadline } : {}),
        };
        if (host.style === 'plain') request.plainResolvers = plainResolvers;
        else if (host.style === 'rich') request.resolvers = richResolvers;
        else if (host.style === 'mixed') {
          request.plainResolvers = { 'Query.nodes': plainResolvers['Query.nodes'] };
          request.resolvers = {
            'Node.strict': richResolvers['Node.strict'],
            'Node.child': richResolvers['Node.child'],
          };
        }
        const incOptions = {
          flushWindowMs: host.flush,
          ...(host.maxPending !== null ? { maxPending: host.maxPending } : {}),
        };
        return { request, incOptions, deadline };
      }

      await withoutUnhandledRejections(async () => {
        const frames = [];
        const { request, incOptions, deadline } = buildRequestAndOptions();
        let inputTimedOut = false;
        try {
          const stream = await api.executeIncrementally(request, incOptions);
          if (Symbol.asyncIterator in stream) {
            for await (const frame of stream) frames.push(frame);
          } else {
            frames.push({ ...stream, hasNext: false });
          }
        } catch (error) {
          if (error === inputDeadlineExceeded) {
            inputTimedOut = true;
          } else {
            throw error;
          }
        } finally {
          deadline?.stop();
          activeDeadline = undefined;
        }
        if (inputTimedOut) {
          observe('limitOrTimeout', true);
          for (const it of openIterators) {
            assert.equal(it.closed, true, 'Leaked open iterator after input deadline');
          }
          return;
        }
        const assembled = assembleIncremental(frames);
        const hasLimitOrTimeout = assembled.errors.some(
          e =>
            e.extensions?.code === 'OPERATION_TIMEOUT' ||
            e.extensions?.code === 'OPERATION_LIMIT_EXCEEDED' ||
            e.extensions?.code === 'INCREMENTAL_DELIVERY_LIMIT',
        );
        if (hasLimitOrTimeout) {
          observe('limitOrTimeout', true);
        } else {
          assert.equal(assembled.dangling, 0, 'Dangling pending incremental deliveries');
          if (assembled.errors.length) observe('errorPath', assembled.errors.length > 0);
          else observe('assembled', assembled.completed > 0);
        }
        for (const it of openIterators) {
          assert.equal(it.closed, true, 'Leaked open iterator after incremental completion');
        }

        if (!hasLimitOrTimeout && assembled.errors.length === 0) {
          const inlined = await api.executeIncrementally(
            buildRequestAndOptions({ omitDeadline: true }).request,
            { inline: true },
          );
          assert.deepEqual(
            structuredClone(assembled.data),
            structuredClone(inlined.data),
            'Assembled incremental data diverged from inline',
          );
          assert.equal(
            assembled.errors.length,
            inlined.errors?.length ?? 0,
            'Assembled incremental error count diverged from inline',
          );
          const warm = await api.executeIncrementally(
            buildRequestAndOptions({ omitDeadline: true }).request,
            { inline: true },
          );
          assert.deepEqual(
            structuredClone(warm.data),
            structuredClone(inlined.data),
            'Warm execution diverged from cold',
          );
          observe('inlineMatch', true);
        }
      });
    },
  });
}

const POLICY_SDL = `
  scalar Tag
  enum KindEnum { A B C }
  input FilterInput {
    limit: Int = 5
    tag: Tag = "init"
    kind: KindEnum = A
    nested: FilterInput
    flags: [Boolean!]
  }
  input OneOfFilter @oneOf {
    byId: Int
    byTag: Tag
  }
  interface Base {
    id: Int!
    shared(limit: Int = 5): [Int]
    rel(filter: FilterInput): Base
  }
  interface Sub implements Base {
    id: Int!
    shared(limit: Int = 5): [Int]
    rel(filter: FilterInput): Base
    extra: String
  }
  type Alpha implements Base & Sub {
    id: Int!
    shared(limit: Int = 5): [Int]
    rel(filter: FilterInput): Beta
    extra: String
    alphaOnly(first: Int = 2, after: String, tag: Tag): [Beta]
    narrow: Alpha
  }
  type Beta implements Base {
    id: Int!
    shared(limit: Int = 5): [Int]
    rel(filter: FilterInput): Gamma
    betaOnly(first: Int = 3, filter: FilterInput, one: OneOfFilter): [Gamma]
    narrow: Beta
  }
  type Gamma implements Base {
    id: Int!
    shared(limit: Int = 5): [Int]
    rel(filter: FilterInput): Alpha
    gammaOnly(deep: [[Int]]): [[Int]]
    narrow: Gamma
  }
  union Choice = Alpha | Beta | Gamma
  type Query {
    choices(first: Int = 3, filter: FilterInput): [Choice]
    bases(first: Int = 3): [Base]
    alpha(filter: FilterInput, one: OneOfFilter): Alpha
    beta: Beta
    gamma: Gamma
    tag(v: Tag): Tag
  }
  type Mutation {
    touch(first: Int = 2): Alpha
  }
`;

const POLICY_PARENT_FIELDS = {
  Query: [
    { name: 'choices', type: 'Choice', args: ['first', 'filter'] },
    { name: 'bases', type: 'Base', args: ['first'] },
    { name: 'alpha', type: 'Alpha', args: ['filter', 'one'] },
    { name: 'beta', type: 'Beta', args: [] },
    { name: 'gamma', type: 'Gamma', args: [] },
    { name: 'tag', type: 'scalar', args: ['v'] },
  ],
  Mutation: [{ name: 'touch', type: 'Alpha', args: ['first'] }],
  Alpha: [
    { name: 'id', type: 'scalar', args: [] },
    { name: 'shared', type: 'scalar', args: ['limit'] },
    { name: 'extra', type: 'scalar', args: [] },
    { name: 'rel', type: 'Beta', args: ['filter'] },
    { name: 'alphaOnly', type: 'Beta', args: ['first', 'tag'] },
    { name: 'narrow', type: 'Alpha', args: [] },
  ],
  Beta: [
    { name: 'id', type: 'scalar', args: [] },
    { name: 'shared', type: 'scalar', args: ['limit'] },
    { name: 'rel', type: 'Gamma', args: ['filter'] },
    { name: 'betaOnly', type: 'Gamma', args: ['first', 'filter', 'one'] },
    { name: 'narrow', type: 'Beta', args: [] },
  ],
  Gamma: [
    { name: 'id', type: 'scalar', args: [] },
    { name: 'shared', type: 'scalar', args: ['limit'] },
    { name: 'rel', type: 'Alpha', args: ['filter'] },
    { name: 'gammaOnly', type: 'scalar', args: ['deep'] },
    { name: 'narrow', type: 'Gamma', args: [] },
  ],
  Base: [
    { name: 'id', type: 'scalar', args: [] },
    { name: 'shared', type: 'scalar', args: ['limit'] },
    { name: 'rel', type: 'Base', args: ['filter'] },
  ],
  Sub: [
    { name: 'id', type: 'scalar', args: [] },
    { name: 'shared', type: 'scalar', args: ['limit'] },
    { name: 'rel', type: 'Base', args: ['filter'] },
    { name: 'extra', type: 'scalar', args: [] },
  ],
  Choice: [{ name: '__typename', type: 'scalar', args: [] }],
};

const POLICY_TARGETS = {
  Query: ['Query'],
  Mutation: ['Mutation'],
  Alpha: ['Alpha', 'Sub', 'Base'],
  Beta: ['Beta', 'Base'],
  Gamma: ['Gamma', 'Base'],
  Base: ['Base', 'Sub', 'Alpha', 'Beta', 'Gamma'],
  Choice: ['Alpha', 'Beta', 'Gamma', 'Base', 'Sub'],
};

function renderArgValue(argName, mode, useFragVar) {
  if (argName === 'first' || argName === 'limit') {
    if (mode === 'var') return '$n';
    if (mode === 'fvar' && useFragVar) return '$fn';
    if (mode === 'null') return 'null';
    if (mode === 'bad') return '"nope"';
    return String(mode === 'big' ? 12 : 2);
  }
  if (argName === 'tag' || argName === 'v') {
    if (mode === 'var') return '$t';
    if (mode === 'null') return 'null';
    return '"ok"';
  }
  if (argName === 'filter') {
    if (mode === 'var') return '$f';
    if (mode === 'null') return 'null';
    if (mode === 'big') {
      return '{ limit: 8, tag: "deep", kind: B, flags: [true, false], nested: { limit: 3, kind: C } }';
    }
    return '{ limit: 2, tag: "a", kind: A }';
  }
  if (argName === 'one') {
    if (mode === 'bad') return '{ byId: 1, byTag: "x" }';
    return mode === 'big' ? '{ byTag: "z" }' : '{ byId: 1 }';
  }
  if (argName === 'deep') {
    return mode === 'bad' ? '[[1, "x"]]' : '[[1, 2], [3]]';
  }
  return '1';
}

function makePolicyNode(parent, depth, rng, useFragVar) {
  const fields = POLICY_PARENT_FIELDS[parent];
  if (depth >= 2) {
    const scalar = fields.find(f => f.type === 'scalar') ?? fields[0];
    return { k: 'f', n: scalar.name, a: null, am: 'small', c: null };
  }
  if (rng.chance(0.32)) {
    const on = rng.pick(POLICY_TARGETS[parent]);
    const subFields = POLICY_PARENT_FIELDS[on];
    const leaf = subFields.find(f => f.type === 'scalar') ?? subFields[0];
    return { k: 'i', on, c: [{ k: 'f', n: leaf.name, a: null, am: 'small', c: null }] };
  }
  const spec = rng.pick(fields);
  const node = {
    k: 'f',
    n: spec.name,
    a: rng.chance(0.35) ? rng.pick(['x', 'y', 'k']) : null,
    am: rng.pick(useFragVar ? ['small', 'big', 'var', 'fvar', 'null', 'bad'] : ['small', 'big', 'var', 'null', 'bad']),
    c: null,
  };
  if (spec.type !== 'scalar') {
    const sub = POLICY_PARENT_FIELDS[spec.type];
    const leaf = sub.find(f => f.type === 'scalar') ?? sub[0];
    node.c = [{ k: 'f', n: leaf.name, a: null, am: 'small', c: null }];
    if (depth < 1 && rng.chance(0.5)) node.c.push(makePolicyNode(spec.type, depth + 1, rng, useFragVar));
  }
  return node;
}

function collectPolicyContainers(parent, list, depth, out) {
  out.push({ parent, list, depth });
  for (const node of list) {
    if (node.k === 'i' && Array.isArray(node.c)) {
      collectPolicyContainers(node.on, node.c, depth + 1, out);
    } else if (node.k === 'f' && Array.isArray(node.c)) {
      const spec = POLICY_PARENT_FIELDS[parent]?.find(f => f.name === node.n);
      if (spec && spec.type !== 'scalar') collectPolicyContainers(spec.type, node.c, depth + 1, out);
    }
  }
}

function renderPolicyNodes(parent, list, useFragVar) {
  return list
    .map(node => {
      if (node.k === 'i') {
        return `... on ${node.on} { ${renderPolicyNodes(node.on, node.c, useFragVar)} }`;
      }
      if (node.k === 's') {
        const arg = node.fa ? `(fn: ${node.fa})` : '';
        return `...${node.n}${arg}`;
      }
      const spec = POLICY_PARENT_FIELDS[parent]?.find(f => f.name === node.n);
      const alias = node.a ? `${node.a}: ` : '';
      let argText = '';
      if (spec?.args?.length && node.am !== 'none') {
        const picked = spec.args.slice(0, node.am === 'big' ? spec.args.length : 1);
        argText =
          '(' + picked.map(a => `${a}: ${renderArgValue(a, node.am, useFragVar)}`).join(', ') + ')';
      }
      const sub = node.c ? ` { ${renderPolicyNodes(spec?.type ?? parent, node.c, useFragVar)} }` : '';
      return `${alias}${node.n}${argText}${sub}`;
    })
    .join(' ');
}

function renderPolicyDocument(genome) {
  const rootType = genome.op === 'mutation' ? 'Mutation' : 'Query';
  const selBody = renderPolicyNodes(rootType, genome.sels, false);
  const usedFrags = genome.frags.filter(f => selBody.includes('...' + f.n));
  const frags = usedFrags
    .map(f => {
      const fBody = renderPolicyNodes(f.on, f.c, f.hasArg);
      const defs = f.hasArg && fBody.includes('$fn') ? '($fn: Int = 2)' : '';
      return `fragment ${f.n}${defs} on ${f.on} { ${fBody} }`;
    })
    .join('\n');
  const fullBody = selBody + '\n' + frags;
  const varDefs = [];
  if (fullBody.includes('$n')) varDefs.push('$n: Int = 2');
  if (fullBody.includes('$t')) varDefs.push('$t: Tag = "v"');
  if (fullBody.includes('$f')) varDefs.push('$f: FilterInput = { limit: 2 }');
  const vars = varDefs.length ? `(${varDefs.join(', ')})` : '';
  const op = `${genome.op} Q${vars} { ${selBody} }`;
  return frags ? op + '\n' + frags : op;
}

function mutatePolicyGenome(original, rng) {
  const g = cloneJson(original);
  const rootType = g.op === 'mutation' ? 'Mutation' : 'Query';
  const containers = [];
  collectPolicyContainers(rootType, g.sels, 0, containers);
  for (const f of g.frags) collectPolicyContainers(f.on, f.c, 1, containers);

  const action = rng.int(0, 7);
  if (action === 0) {
    const target = rng.pick(containers);
    if (target.list.length < 7) {
      target.list.push(makePolicyNode(target.parent, target.depth, rng, g.fragArgs));
    }
  } else if (action === 1) {
    const target = rng.pick(containers);
    if (target.list.length > 1) target.list.splice(rng.int(0, target.list.length - 1), 1);
  } else if (action === 2) {
    const target = rng.pick(containers);
    const node = rng.pick(target.list);
    if (node.k === 'f') {
      node.a = rng.pick([null, 'x', 'y', 'k']);
      node.am = rng.pick(['none', 'small', 'big', 'var', 'null', 'bad']);
    }
  } else if (action === 3) {
    const target = rng.pick(containers);
    const first = target.list[0];
    if (first && target.list.length < 7) {
      const dup = cloneJson(first);
      if (dup.k === 'f') dup.am = rng.pick(['small', 'big', 'var', 'null']);
      target.list.push(dup);
    }
  } else if (action === 4) {
    g.fragArgs = !g.fragArgs;
    if (g.frags.length === 0) {
      g.frags.push({
        n: 'FBase',
        on: 'Base',
        hasArg: g.fragArgs,
        c: [
          { k: 'f', n: 'id', a: null, am: 'none', c: null },
          { k: 'f', n: 'shared', a: 'x', am: g.fragArgs ? 'fvar' : 'small', c: null },
        ],
      });
    } else {
      g.frags[0].hasArg = g.fragArgs;
      if (!g.fragArgs) {
        const clearFa = list => {
          for (const n of list) {
            if (n.k === 's') n.fa = null;
            if (n.am === 'fvar') n.am = 'small';
            if (n.c) clearFa(n.c);
          }
        };
        clearFa(g.sels);
        for (const f of g.frags) clearFa(f.c);
      }
    }
    const baseTargets = containers.filter(c =>
      ['Base', 'Sub', 'Alpha', 'Beta', 'Gamma', 'Choice'].includes(c.parent),
    );
    if (baseTargets.length) {
      const target = rng.pick(baseTargets);
      if (target.list.length < 7) {
        target.list.push({
          k: 's',
          n: g.frags[0].n,
          fa: g.fragArgs ? rng.pick(['2', '5', '$n']) : null,
        });
      }
    }
  } else if (action === 5) {
    g.op = g.op === 'query' ? 'mutation' : 'query';
    g.sels =
      g.op === 'mutation'
        ? [
            {
              k: 'f',
              n: 'touch',
              a: null,
              am: rng.pick(['small', 'big', 'var']),
              c: [
                { k: 'f', n: 'id', a: null, am: 'none', c: null },
                { k: 'f', n: 'alphaOnly', a: null, am: 'big', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
              ],
            },
          ]
        : [
            {
              k: 'f',
              n: 'choices',
              a: null,
              am: 'big',
              c: [
                { k: 'f', n: '__typename', a: null, am: 'none', c: null },
                { k: 'i', on: 'Alpha', c: [{ k: 'f', n: 'narrow', a: 'n', am: 'none', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] }] },
                { k: 'i', on: 'Beta', c: [{ k: 'f', n: 'narrow', a: 'n', am: 'none', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] }] },
              ],
            },
          ];
  } else if (action === 6) {
    g.limits.maxCost = rng.pick([4, 16, 64, 512]);
    g.limits.maxDepth = rng.pick([3, 8, 16]);
    g.limits.maxAliases = rng.pick([2, 8, 32]);
  } else {
    g.limits.mergeBudget = rng.pick([8, 64, 512]);
    g.limits.varsN = rng.pick([1, 4, 10]);
  }
  return g;
}

function shrinkPolicyGenome(genome) {
  const out = [];
  if (genome.sels.length > 1) {
    for (let i = 0; i < genome.sels.length; i++) {
      const next = cloneJson(genome);
      next.sels.splice(i, 1);
      out.push(next);
    }
  }
  if (genome.fragArgs) {
    const next = cloneJson(genome);
    next.fragArgs = false;
    next.frags = [];
    const strip = list => list.filter(n => n.k !== 's').map(n => (n.c ? { ...n, c: strip(n.c) } : n));
    next.sels = strip(next.sels);
    if (next.sels.length) out.push(next);
  }
  if (genome.limits.maxCost < 512) {
    out.push({ ...cloneJson(genome), limits: { ...genome.limits, maxCost: 512 } });
  }
  return out;
}

function greyboxValidationPolicyAstProperty(property) {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const schema = api.schemaFromSDL(POLICY_SDL, {
    fieldPolicies: {
      'Query.choices': { costWeight: 2, pagination: { sizeArgument: 'first', defaultSize: 3, maxSize: 10 } },
      'Query.bases': { costWeight: 2, pagination: { sizeArgument: 'first', defaultSize: 3, maxSize: 10 } },
      'Mutation.touch': { costWeight: 5, costMultiplier: ['first'] },
      'Alpha.alphaOnly': { costWeight: 3, pagination: { sizeArgument: 'first', defaultSize: 2, maxSize: 8 } },
      'Beta.betaOnly': { costWeight: 4, pagination: { sizeArgument: 'first', defaultSize: 3, maxSize: 8 } },
      'Alpha.rel': { costWeight: 2 },
      'Beta.rel': { costWeight: 3 },
      'Gamma.rel': { costWeight: 5 },
      'Alpha.narrow': { costWeight: 1 },
      'Beta.narrow': { costWeight: 2 },
      'Gamma.narrow': { costWeight: 4 },
    },
  });
  const shimSchema = shim.buildSchema(POLICY_SDL);

  const seedExamples = [
    {
      op: 'query',
      fragArgs: false,
      frags: [],
      sels: [
        {
          k: 'f',
          n: 'alpha',
          a: null,
          am: 'none',
          c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }],
        },
      ],
      limits: { maxCost: 512, maxDepth: 16, maxAliases: 32, mergeBudget: 512, varsN: 2 },
    },
    {
      op: 'query',
      fragArgs: false,
      frags: [
        {
          n: 'FBase',
          on: 'Base',
          hasArg: false,
          c: [
            { k: 'f', n: 'id', a: null, am: 'none', c: null },
            { k: 'f', n: 'shared', a: 'x', am: 'small', c: null },
          ],
        },
      ],
      sels: [
        {
          k: 'f',
          n: 'choices',
          a: null,
          am: 'big',
          c: [
            { k: 'f', n: '__typename', a: null, am: 'none', c: null },
            { k: 's', n: 'FBase', fa: null },
            {
              k: 'i',
              on: 'Alpha',
              c: [
                { k: 'f', n: 'rel', a: 'r', am: 'big', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
                { k: 'f', n: 'narrow', a: 'n', am: 'none', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
              ],
            },
            {
              k: 'i',
              on: 'Beta',
              c: [
                { k: 'f', n: 'rel', a: 'r', am: 'small', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
                { k: 'f', n: 'narrow', a: 'n', am: 'none', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
              ],
            },
            {
              k: 'i',
              on: 'Gamma',
              c: [
                { k: 'f', n: 'narrow', a: 'n', am: 'none', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
              ],
            },
          ],
        },
      ],
      limits: { maxCost: 512, maxDepth: 16, maxAliases: 32, mergeBudget: 512, varsN: 2 },
    },
    {
      op: 'mutation',
      fragArgs: false,
      frags: [],
      sels: [
        {
          k: 'f',
          n: 'touch',
          a: null,
          am: 'big',
          c: [
            { k: 'f', n: 'id', a: null, am: 'none', c: null },
            { k: 'f', n: 'alphaOnly', a: null, am: 'big', c: [{ k: 'f', n: 'id', a: null, am: 'none', c: null }] },
          ],
        },
      ],
      limits: { maxCost: 4, maxDepth: 16, maxAliases: 32, mergeBudget: 512, varsN: 4 },
    },
  ];

  const arbitrary = fc
    .record({
      base: fc.integer({ min: 0, max: seedExamples.length - 1 }),
      steps: fc.integer({ min: 1, max: 4 }),
      salt: fc.integer({ min: 0, max: 0x7fffffff }),
    })
    .map(({ base, steps, salt }) => {
      let state = (salt ^ 0x517cc1b7) >>> 0;
      const rng = {
        next() {
          state = (state + 0x6d2b79f5) >>> 0;
          let t = Math.imul(state ^ (state >>> 15), 1 | state);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        },
        int(min, max) {
          return min + Math.floor(this.next() * (max - min + 1));
        },
        pick(items) {
          return items[Math.floor(this.next() * items.length)];
        },
        chance(p) {
          return this.next() < p;
        },
      };
      let genome = seedExamples[base];
      for (let i = 0; i < steps; i++) genome = mutatePolicyGenome(genome, rng);
      return genome;
    });

  property({
    name: 'greybox validation and field policy ast',
    states: ['invalid', 'shimAgreed', 'admitted', 'rejectedPreWrite'],
    examples: seedExamples,
    arbitrary,
    draws: 72,
    greybox: {
      mutate: mutatePolicyGenome,
      shrink: shrinkPolicyGenome,
      render: genome => JSON.stringify(genome),
    },
    outcome(genome, events) {
      return [
        genome.op,
        genome.fragArgs,
        genome.limits.maxCost,
        ...events.map(e => e.checkpoint + ':' + e.value),
      ];
    },
    async predicate(genome, observe) {
      const source = renderPolicyDocument(genome);
      const doc = api.parse(source, { maxTokens: 4096, maxSyntaxNesting: 64 });
      const printed = print(doc);
      assert.equal(print(api.parse(printed, { maxTokens: 4096, maxSyntaxNesting: 64 })), printed);

      const nativeErrors = validate(schema, doc, specifiedRules, {
        fragmentArguments: genome.fragArgs,
      });

      if (!genome.fragArgs) {
        const shimDoc = shim.parse(source);
        const shimErrors = shim.validate(shimSchema, shimDoc);
        assert.equal(
          nativeErrors.length === 0,
          shimErrors.length === 0,
          'Native vs shim validation validity diverged:\n' +
            source +
            '\nnative=' +
            JSON.stringify(nativeErrors.map(e => e.message)) +
            '\nshim=' +
            JSON.stringify(shimErrors.map(e => e.message)),
        );
        observe('shimAgreed', nativeErrors.length === 0);
      }

      if (nativeErrors.length) {
        observe('invalid', nativeErrors.length);
        return;
      }

      let writes = 0;
      const runner = api.createRunner({
        schema,
        security: {
          limits: {
            maxOperationCost: genome.limits.maxCost,
            maxDepth: genome.limits.maxDepth,
            maxAliasesPerOperation: genome.limits.maxAliases,
            maxFieldMergeComparisons: genome.limits.mergeBudget,
          },
        },
        plainResolvers: {
          'Query.choices': () => [],
          'Query.bases': () => [],
          'Query.alpha': () => null,
          'Query.beta': () => null,
          'Query.gamma': () => null,
          'Query.tag': (_s, args) => args.v ?? 'ok',
          'Mutation.touch': () => {
            writes++;
            return { id: 1, alphaOnly: [] };
          },
        },
      });
      const request = {
        query: source,
        variables: { n: genome.limits.varsN, t: 'tag', f: { limit: genome.limits.varsN } },
      };
      const cold = await runner.run(request);
      const coldAdmitted = cold.phase === 'execution';
      const writesAfterCold = writes;
      const warm = await runner.run(request);
      const warmAdmitted = warm.phase === 'execution';
      assert.equal(warmAdmitted, coldAdmitted, 'Cold vs warm admission decision diverged');
      if (!coldAdmitted) {
        assert.equal(writesAfterCold, 0, 'Pre-write admission violated on rejected mutation');
        observe('rejectedPreWrite', cold.result?.errors?.[0]?.extensions?.code ?? cold.phase);
      } else {
        observe('admitted', genome.op);
      }
    },
  });
}

function renderDefaultVal(type, kind) {
  if (kind === 'null') return 'null';
  if (type === 'Int') return kind === 'bad' ? '"oops"' : '7';
  if (type === 'Float') return kind === 'bad' ? 'true' : '1.5';
  if (type === 'Boolean') return kind === 'bad' ? '42' : 'true';
  if (type === 'String') return kind === 'unicode' ? '"hi\\n\\u2603"' : '"ok"';
  if (type === 'Mode') return kind === 'bad' ? 'UNKNOWN' : 'FAST';
  if (type === '[Int!]') return kind === 'bad' ? '[1, null]' : '[1, 2]';
  return 'null';
}

function renderSchemaParts(genome) {
  const baseLines = [
    `directive @tag(label: String = "v")${genome.repeatable ? ' repeatable' : ''} on OBJECT | FIELD_DEFINITION | INTERFACE`,
    'scalar Custom',
    `enum Mode { ${genome.enumVals.join(' ')} }`,
    `interface I0 { id: ID!${genome.i0Extra ? ' extra: String' : ''} }`,
    `interface I1 implements I0 { id: ID!${genome.i0Extra ? ' extra: String' : ''} rank: Int }`,
  ];
  for (const obj of genome.objects) {
    const impl = obj.impl.length ? ' implements ' + obj.impl.join(' & ') : '';
    const dirs = obj.dirs.map(d => `@tag(label: "${d}")`).join(' ');
    const fields = obj.fields
      .map(f => {
        const arg = f.arg ? `(a: ${f.arg.t} = ${renderDefaultVal(f.arg.t, f.arg.d)})` : '';
        return `  ${f.n}${arg}: ${f.t}`;
      })
      .join('\n');
    baseLines.push(`type ${obj.n}${impl} ${dirs} {\n${fields}\n}`);
  }
  if (genome.unionMembers.length) {
    baseLines.push(`union U = ${genome.unionMembers.join(' | ')}`);
  }
  const oneOf = genome.oneOf ? ' @oneOf' : '';
  const inputFields = genome.inputFields
    .map(f => `  ${f.n}: ${f.t}${f.d ? ' = ' + renderDefaultVal(f.t, f.d) : ''}`)
    .join('\n');
  baseLines.push(`input Inp${oneOf} {\n${inputFields}\n}`);
  if (genome.badRoot === 'queryScalar') {
    baseLines.push('schema { query: Custom }');
  } else if (genome.badRoot === 'mutationScalar') {
    baseLines.push('schema { query: Query mutation: Custom }');
  }
  baseLines.push(
    `type Query {\n  a: ${genome.objects[0].n}\n  u: ${genome.unionMembers.length ? 'U' : 'String'}\n  take(inp: Inp): Custom\n}`,
  );

  const extParts = genome.exts.map(ext => {
    if (ext.k === 'obj') {
      const impl = ext.impl ? ` implements ${ext.impl}` : '';
      const dir = ext.dir ? ` @tag(label: "${ext.dir}")` : '';
      return `extend type ${ext.target}${impl}${dir} { ${ext.field}: ${ext.type} }`;
    }
    if (ext.k === 'enum') {
      return `extend enum Mode { ${ext.val} }`;
    }
    if (ext.k === 'union') {
      return `extend union U = ${ext.member}`;
    }
    return `extend input Inp { ${ext.field}: ${ext.type} }`;
  });
  return { base: baseLines.join('\n'), exts: extParts, combined: [baseLines.join('\n'), ...extParts].join('\n') };
}

function mutateSchemaGenome(original, rng) {
  const g = cloneJson(original);
  const action = rng.int(0, 7);
  if (action === 0) {
    const obj = rng.pick(g.objects);
    if (obj.fields.length < 6) {
      obj.fields.push({
        n: rng.pick(['f0', 'f1', 'f2', 'extra', 'rank']),
        t: rng.pick(['String', 'Int!', 'Custom', '[Int!]', 'Mode']),
        arg: rng.chance(0.5)
          ? { t: rng.pick(['Int', 'String', 'Boolean', 'Mode', '[Int!]']), d: rng.pick(['ok', 'unicode', 'null', 'bad']) }
          : null,
      });
    }
  } else if (action === 1) {
    const obj = rng.pick(g.objects);
    if (obj.fields.length > 1) obj.fields.splice(rng.int(1, obj.fields.length - 1), 1);
  } else if (action === 2) {
    const obj = rng.pick(g.objects);
    obj.impl = rng.pick([[], ['I0'], ['I0', 'I1'], ['I1']]);
  } else if (action === 3) {
    g.repeatable = !g.repeatable;
    g.objects[0].dirs = rng.pick([[], ['a'], ['a', 'b']]);
  } else if (action === 4) {
    g.oneOf = !g.oneOf;
    g.inputFields = g.oneOf
      ? [
          { n: 'k0', t: rng.pick(['Int', 'Int!']), d: rng.pick([null, 'ok']) },
          { n: 'k1', t: 'String', d: null },
        ]
      : [
          { n: 'k0', t: rng.pick(['Int', 'String', '[Int!]']), d: rng.pick([null, 'ok', 'unicode', 'bad']) },
          { n: 'k1', t: rng.pick(['Mode', 'Inp', 'Inp!']), d: null },
        ];
  } else if (action === 5) {
    g.i0Extra = !g.i0Extra;
    g.unionMembers = rng.pick([['A'], ['A', 'B'], ['A', 'B', 'A']]);
  } else if (action === 6) {
    if (g.exts.length < 3) {
      const kind = rng.pick(['obj', 'enum', 'union', 'input']);
      if (kind === 'obj') {
        g.exts.push({
          k: 'obj',
          target: rng.pick(['A', 'B', 'Query']),
          impl: rng.pick([null, 'I0', 'I1']),
          dir: rng.pick([null, 'e1']),
          field: rng.pick(['extA', 'extB', 'id']),
          type: rng.pick(['String', 'Int!', 'Mode']),
        });
      } else if (kind === 'enum') {
        g.exts.push({ k: 'enum', val: rng.pick(['SLOW', 'FAST', 'TURBO']) });
      } else if (kind === 'union') {
        g.exts.push({ k: 'union', member: rng.pick(['B', 'A']) });
      } else {
        g.exts.push({ k: 'input', field: rng.pick(['extIn', 'k0']), type: rng.pick(['String', 'Int!']) });
      }
    }
  } else if (g.exts.length > 0) {
    g.exts.splice(rng.int(0, g.exts.length - 1), 1);
  }
  return g;
}

function shrinkSchemaGenome(genome) {
  const out = [];
  if (genome.exts.length > 0) {
    for (let i = 0; i < genome.exts.length; i++) {
      const next = cloneJson(genome);
      next.exts.splice(i, 1);
      out.push(next);
    }
  }
  for (let o = 0; o < genome.objects.length; o++) {
    if (genome.objects[o].fields.length > 1) {
      const next = cloneJson(genome);
      next.objects[o].fields.pop();
      out.push(next);
    }
  }
  if (genome.oneOf) out.push({ ...cloneJson(genome), oneOf: false });
  return out;
}

function schemaSummary(schema) {
  const types = [];
  for (const [name, type] of schema.types) {
    if (name.startsWith('__')) continue;
    const fields = type.fields ? type.fields.map(f => f.name).sort() : [];
    const ifaces = type.interfaces ? [...type.interfaces].sort() : [];
    const members = type.types ? [...type.types].sort() : [];
    const values = type.values ? type.values.map(v => v.name).sort() : [];
    types.push({ name, kind: type.kind, fields, ifaces, members, values });
  }
  return types.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function greyboxSchemaExtensionProperty(property) {
  const api = createGraphQL();

  const seedExamples = [
    {
      repeatable: true,
      i0Extra: false,
      enumVals: ['FAST', 'SAFE'],
      unionMembers: ['A'],
      oneOf: false,
      objects: [
        {
          n: 'A',
          impl: ['I0', 'I1'],
          dirs: ['a'],
          fields: [
            { n: 'id', t: 'ID!', arg: null },
            { n: 'rank', t: 'Int', arg: { t: 'String', d: 'unicode' } },
          ],
        },
        {
          n: 'B',
          impl: ['I0'],
          dirs: [],
          fields: [{ n: 'id', t: 'ID!', arg: null }],
        },
      ],
      inputFields: [
        { n: 'k0', t: 'Int', d: 'ok' },
        { n: 'k1', t: 'Mode', d: null },
      ],
      exts: [
        { k: 'obj', target: 'B', impl: null, dir: 'e1', field: 'extB', type: 'String' },
        { k: 'union', member: 'B' },
        { k: 'enum', val: 'TURBO' },
      ],
    },
    {
      repeatable: false,
      i0Extra: true,
      enumVals: ['FAST'],
      unionMembers: ['A', 'B'],
      oneOf: true,
      objects: [
        {
          n: 'A',
          impl: ['I0'],
          dirs: ['a'],
          fields: [
            { n: 'id', t: 'ID!', arg: null },
            { n: 'extra', t: 'String', arg: null },
          ],
        },
        {
          n: 'B',
          impl: [],
          dirs: [],
          fields: [{ n: 'id', t: 'ID!', arg: null }],
        },
      ],
      inputFields: [
        { n: 'k0', t: 'Int', d: null },
        { n: 'k1', t: 'String', d: null },
      ],
      exts: [],
    },
    {
      repeatable: false,
      badRoot: 'queryScalar',
      i0Extra: true,
      enumVals: ['FAST'],
      unionMembers: ['A'],
      oneOf: false,
      objects: [
        {
          n: 'A',
          impl: ['I0'],
          dirs: [],
          fields: [
            { n: 'id', t: 'ID!', arg: null },
            { n: 'extra', t: 'String', arg: null },
          ],
        },
      ],
      inputFields: [{ n: 'k0', t: 'Int', d: null }],
      exts: [],
    },
    {
      repeatable: false,
      badRoot: 'mutationScalar',
      i0Extra: true,
      enumVals: ['FAST'],
      unionMembers: ['A'],
      oneOf: false,
      objects: [
        {
          n: 'A',
          impl: ['I0'],
          dirs: [],
          fields: [
            { n: 'id', t: 'ID!', arg: null },
            { n: 'extra', t: 'String', arg: null },
          ],
        },
      ],
      inputFields: [{ n: 'k0', t: 'Int', d: null }],
      exts: [],
    },
  ];

  const arbitrary = fc
    .record({
      base: fc.integer({ min: 0, max: seedExamples.length - 1 }),
      steps: fc.integer({ min: 1, max: 4 }),
      salt: fc.integer({ min: 0, max: 0x7fffffff }),
    })
    .map(({ base, steps, salt }) => {
      let state = (salt ^ 0x27d4eb2d) >>> 0;
      const rng = {
        next() {
          state = (state + 0x6d2b79f5) >>> 0;
          let t = Math.imul(state ^ (state >>> 15), 1 | state);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        },
        int(min, max) {
          return min + Math.floor(this.next() * (max - min + 1));
        },
        pick(items) {
          return items[Math.floor(this.next() * items.length)];
        },
        chance(p) {
          return this.next() < p;
        },
      };
      let genome = seedExamples[base];
      for (let i = 0; i < steps; i++) genome = mutateSchemaGenome(genome, rng);
      return genome;
    });

  property({
    name: 'greybox schema and extension sdl',
    states: ['invalidBase', 'invalidExt', 'validParity', 'extendedMatch'],
    examples: seedExamples,
    arbitrary,
    draws: 64,
    greybox: {
      mutate: mutateSchemaGenome,
      shrink: shrinkSchemaGenome,
      render: genome => JSON.stringify(genome),
    },
    outcome(genome, events) {
      return [
        genome.repeatable,
        genome.oneOf,
        genome.exts.length,
        ...events.map(e => e.checkpoint + ':' + e.value),
      ];
    },
    predicate(genome, observe) {
      const { base, exts, combined } = renderSchemaParts(genome);

      let nativeBase;
      let nativeBaseErr = false;
      try {
        nativeBase = api.schemaFromSDL(base);
        nativeBaseErr = api.validateSchema(nativeBase).length > 0;
      } catch {
        nativeBaseErr = true;
      }

      let shimBase;
      let shimBaseErr = false;
      try {
        shimBase = shim.buildSchema(base);
        shimBaseErr = shim.validateSchema(shimBase).length > 0;
      } catch {
        shimBaseErr = true;
      }

      assert.equal(nativeBaseErr, shimBaseErr, 'Base schema validity diverged from shim:\n' + base);
      if (genome.badRoot) {
        assert.equal(nativeBaseErr, true, 'Non-object root operation type must fail schema validation');
      }
      if (nativeBaseErr) {
        observe('invalidBase', true);
        return;
      }

      let nativeExt = nativeBase;
      let nativeExtErr = false;
      try {
        for (const ext of exts) nativeExt = api.extendSchema(nativeExt, ext);
        nativeExtErr = api.validateSchema(nativeExt).length > 0;
      } catch {
        nativeExtErr = true;
      }

      let shimExt = shimBase;
      let shimExtErr = false;
      try {
        for (const ext of exts) shimExt = shim.extendSchema(shimExt, shim.parse(ext));
        shimExtErr = shim.validateSchema(shimExt).length > 0;
      } catch {
        shimExtErr = true;
      }

      assert.equal(nativeExtErr, shimExtErr, 'Extended schema validity diverged from shim:\n' + combined);
      if (nativeExtErr) {
        observe('invalidExt', exts.length);
        return;
      }

      observe('validParity', exts.length);
      if (exts.length) {
        const batched = api.extendSchema(nativeBase, exts.join('\n'));
        assert.equal(api.validateSchema(batched).length, 0);
        assert.deepEqual(schemaSummary(nativeExt), schemaSummary(batched));
      }
      const roundTripped = api.schemaFromIntrospection(shim.introspectionFromSchema(shimExt));
      assert.equal(api.validateSchema(roundTripped).length, 0);
      assert.deepEqual(schemaSummary(nativeExt), schemaSummary(roundTripped));
      observe('extendedMatch', exts.length);
    },
  });
}
