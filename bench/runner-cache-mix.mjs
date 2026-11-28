import assert from 'node:assert/strict';

export const sdl = `
  type Query { viewer: User!, product(id: ID!): Product! }
  type User { id: ID!, name: String!, saved: [Product!]! }
  type Product { id: ID!, name: String!, price: Int!, stock: Int! }
`;

const product = { id: 'p1', name: 'Keyboard', price: 80, stock: 5 };
const viewer = { id: 'u1', name: 'Alice', saved: [product] };
export const root = { viewer, product };
const projections = [
  ['{ viewer { id name } }', { viewer: { id: 'u1', name: 'Alice' } }],
  ['{ product(id: $id) { name price stock } }', { product: { name: 'Keyboard', price: 80, stock: 5 } }],
  ['{ viewer { name saved { ...Card } } product(id: $id) { ...Card stock } }', {
    viewer: { name: 'Alice', saved: [{ id: 'p1', name: 'Keyboard', price: 80 }] },
    product: { id: 'p1', name: 'Keyboard', price: 80, stock: 5 },
  }, 'fragment Card on Product { id name price }'],
];

function operation(id) {
  const [selection, data, fragment = ''] = projections[id % projections.length];
  const variables = id % projections.length === 0 ? undefined : { id: 'p1' };
  const query = `query Client${id}${variables ? '($id: ID!)' : ''} ${selection} ${fragment}`;
  return { query, body: JSON.stringify({ query, variables }), expected: JSON.stringify({ data }) };
}

export const mixes = ['stable', 'rollout', 'long-tail'];

export function makeMix(name, pass = 0) {
  assert(mixes.includes(name), 'Unknown cache mix');
  const operations = new Map();
  const trace = [];
  let seed = 0x52d7e383;
  function random() {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2 ** 32;
  }
  function pick(size) {
    return Math.floor(random() * size);
  }
  for (let i = 0; i < 4096; i++) {
    const release = Math.floor(i / 1024);
    const draw = random();
    const id = name === 'stable' ? pick(96) :
      name === 'rollout' ? (draw < 0.55 ? pick(96) : draw < 0.94 ? 96 + 192 * release + pick(192) : 4096 * (pass + 1) + i) :
      draw < 0.55 ? pick(64) : draw < 0.90 ? 96 + pick(1400) : 4096 * (pass + 1) + i;
    if (!operations.has(id)) operations.set(id, operation(id));
    trace.push(operations.get(id));
  }
  return trace;
}

export class Fifo extends Map {
  constructor(capacity) {
    super();
    this.capacity = capacity;
  }

  set(key, value) {
    if (this.size >= this.capacity) this.delete(this.keys().next().value);
    return super.set(key, value);
  }
}

export class Lru extends Fifo {
  get(key) {
    const value = super.get(key);
    if (value !== undefined) {
      this.delete(key);
      super.set(key, value);
    }
    return value;
  }
}

export const capacities = {
  'fifo-256': () => new Fifo(256),
  'fifo-1024': () => new Fifo(1024),
  'lru-256': () => new Lru(256),
  'lru-1024': () => new Lru(1024),
};

export function replay(cache, trace) {
  let hits = 0;
  for (const { query } of trace) {
    if (cache.get(query) === undefined) cache.set(query, true);
    else hits++;
  }
  return hits;
}
