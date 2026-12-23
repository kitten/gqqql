import { deferredPromise } from '../../../../verification/helpers/deferred';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createLoader, execute } from '../index';
import { iterableDeadlineStride, operationDeadline } from '../deadline';

const wrappers = ['[T]', '[T!]', '[T]!', '[T!]!'] as const;
const forms = [
  ['object', 'array'],
  ['interface', 'array'],
  ['union', 'array'],
  ['object', 'iterable'],
  ['interface', 'iterable'],
  ['union', 'iterable'],
] as const;
const row = { __typename: 'Node', value: 1 };
for (const [kind, source] of forms) {
  it.each(wrappers)(`cuts off ${kind} ${source} children at expiring list %s`, wrapper => {
    const name = kind === 'object' ? 'Node' : kind === 'interface' ? 'Named' : 'Search';
    const listType = wrapper.replace('T', name);
    const schema = buildTestSchema(`type Query { nodes: ${listType} }
      interface Named { value: Int } type Node implements Named { value: Int }
      union Search = Node`);
    const document = parse('{ nodes { ... on Node { value } } }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const value = vi.fn((parent: unknown) => (parent as { value: number }).value);
    const closed = vi.fn();
    const extra = vi.fn();
    const input =
      source === 'array'
        ? [row, row]
        : {
            *[Symbol.iterator]() {
              try {
                for (let i = 0; i < iterableDeadlineStride - 1; i++) yield row;
                now = 101;
                yield row;
                extra();
              } finally {
                closed();
              }
            },
          };
    if (Array.isArray(input))
      Object.defineProperty(input, 1, {
        get: () => {
          now = 101;
          return row;
        },
      });
    try {
      const result = execute({
        schema,
        document,
        root: { nodes: input },
        ...{ [operationDeadline]: 100 },
        plainResolvers: { 'Node.value': value },
      });
      expect(result).not.toHaveProperty('then');
      if (source === 'array') {
        expect(result).toMatchObject({
          data: { nodes: [{ value: null }, { value: null }] },
          errors: [0, 1].map(index => ({
            path: ['nodes', index, 'value'],
            extensions: { code: 'OPERATION_TIMEOUT' },
          })),
        });
      } else {
        expect(result).toMatchObject({
          data: wrapper.endsWith('!') ? null : { nodes: null },
          errors: [{ path: ['nodes'], extensions: { code: 'OPERATION_TIMEOUT' } }],
        });
        expect(extra).not.toHaveBeenCalled();
        expect(closed).toHaveBeenCalledTimes(1);
      }
      expect(value).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });
}

it.each([0, 1])('stops abstract dispatch when the iterator aborts before row %i', at => {
  const schema = buildTestSchema(
    'type Query { rows: [Item] } interface Item { n: Int } type A implements Item { n: Int }',
  );
  const controller = new AbortController();
  const seen: string[] = [];
  const rows = [{ n: 1 }, { n: 2 }];
  rows[Symbol.iterator] = function* (): Generator<(typeof rows)[number], undefined> {
    try {
      if (at === 1) yield rows[0];
      controller.abort();
      yield rows[at];
      seen.push('resumed');
    } finally {
      seen.push('closed');
    }
  };
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const result = execute({
      schema,
      document: parse('{ rows { n } }'),
      root: { rows },
      signal: controller.signal,
      ...{ [operationDeadline]: 10 },
      abstractResolvers: {
        Item: () => {
          seen.push('resolve');
          return 'A';
        },
      },
    });
    expect(result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    expect(seen).toEqual(at === 0 ? ['closed'] : ['resolve', 'closed']);
  } finally {
    clock.mockRestore();
  }
});

for (const configured of [false, true]) {
  for (const entryMode of ['pending', 'lazy'] as const) {
    it.each(wrappers)(
      `excludes new ${entryMode} item timeouts with objectLoaders=${configured} for %s`,
      wrapper => {
        const schema = buildTestSchema(
          `type Query { outside: Int nodes: ${wrapper.replace('T', 'Node')} } type Node { value: Int }`,
        );
        const document = parse('{ outside nodes { value } }');
        const first = deferredPromise<typeof row>();
        const second = deferredPromise<typeof row>();
        const outside = deferredPromise<number>();
        const batch = vi.fn((keys: readonly unknown[]) => keys.map(() => row));
        const loader = createLoader({ batch });
        const value = vi.fn((parent: unknown) => (parent as { value: number }).value);
        const closed = vi.fn();
        const extra = vi.fn();
        let now = 0;
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        const input: unknown[] = [];
        input[Symbol.iterator] = function* (): Generator<unknown, undefined> {
          try {
            yield entryMode === 'pending' ? first.promise : loader.load('first');
            for (let i = 1; i < iterableDeadlineStride - 1; i++) yield row;
            now = 101;
            yield entryMode === 'pending' ? second.promise : loader.load('second');
            extra();
          } finally {
            closed();
          }
        };
        try {
          const result = execute({
            schema,
            document,
            root: { outside: outside.promise, nodes: input },
            ...{ [operationDeadline]: 100 },
            plainResolvers: { 'Node.value': value },
            ...(configured ? { objectLoaders: { Node: { loader, isKey: () => false } } } : {}),
          });
          expect(result).not.toHaveProperty('then');
          expect(result).toMatchObject({
            data: wrapper.endsWith('!') ? null : { outside: null, nodes: null },
            errors: [
              { path: ['outside'], extensions: { code: 'OPERATION_TIMEOUT' } },
              { path: ['nodes'], extensions: { code: 'OPERATION_TIMEOUT' } },
            ],
          });
          expect(batch).not.toHaveBeenCalled();
          expect(value).not.toHaveBeenCalled();
          expect(extra).not.toHaveBeenCalled();
          expect(closed).toHaveBeenCalledTimes(1);
          first.resolve(row);
          second.resolve(row);
          outside.resolve(1);
        } finally {
          clock.mockRestore();
        }
      },
    );
  }
}

it.each(wrappers)(
  'retains captured descendant and outside timeouts before null propagation for %s',
  wrapper => {
    const schema =
      buildTestSchema(`type Query { outside: Int nodes: ${wrapper.replace('T', 'Named')} }
    interface Named { value: Int } type Node implements Named { value: Int }`);
    const document = parse('{ outside nodes { value } }');
    const first = deferredPromise<typeof row>();
    const outside = deferredPromise<number>();
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const value = vi.fn(() => 1);
    try {
      const result = execute({
        schema,
        document,
        root: { outside: outside.promise, nodes: [first.promise, row, row] },
        ...{ [operationDeadline]: 100 },
        plainResolvers: { 'Node.value': value },
        abstractResolvers: {
          Named: () => {
            now = 101;
            return 'Node';
          },
        },
      });
      expect(result).not.toHaveProperty('then');
      expect(result).toMatchObject({
        data:
          wrapper === '[T!]!'
            ? null
            : wrapper === '[T!]'
              ? { outside: null, nodes: null }
              : { outside: null, nodes: [null, { value: null }, { value: null }] },
        errors: [
          { path: ['outside'], extensions: { code: 'OPERATION_TIMEOUT' } },
          { path: ['nodes', 0], extensions: { code: 'OPERATION_TIMEOUT' } },
          { path: ['nodes', 1, 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
          { path: ['nodes', 2, 'value'], extensions: { code: 'OPERATION_TIMEOUT' } },
        ],
      });
      expect(value).not.toHaveBeenCalled();
      first.resolve(row);
      outside.resolve(1);
    } finally {
      clock.mockRestore();
    }
  },
);

it.each([false, true])(
  'observes admitted and cutoff entry rejections with objectLoaders=%s',
  async configured => {
    const schema = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');
    const first = deferredPromise<typeof row>();
    const second = deferredPromise<typeof row>();
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const input: unknown[] = [];
    input[Symbol.iterator] = function* (): Generator<unknown, undefined> {
      yield first.promise;
      for (let i = 1; i < iterableDeadlineStride - 1; i++) yield row;
      now = 101;
      yield second.promise;
    };
    const loader = createLoader({ batch: (keys: readonly unknown[]) => keys.map(() => row) });
    try {
      const result = execute({
        schema,
        document: parse('{ nodes { value } }'),
        root: { nodes: input },
        ...{ [operationDeadline]: 100 },
        plainResolvers: { 'Node.value': () => 1 },
        ...(configured ? { objectLoaders: { Node: { loader, isKey: () => false } } } : {}),
      });
      expect(result).toMatchObject({
        data: { nodes: null },
        errors: [{ path: ['nodes'], extensions: { code: 'OPERATION_TIMEOUT' } }],
      });
      first.reject(new Error('late admitted row'));
      second.reject(new Error('late cutoff row'));
      await new Promise(resolve => setTimeout(resolve, 0));
    } finally {
      clock.mockRestore();
    }
  },
);

it.each(wrappers)(
  'cuts off incremental async-list admission before capturing descendants for %s',
  async wrapper => {
    const schema = withIncrementalDirectives(
      buildTestSchema(
        `type Query { outside: Int nodes: ${wrapper.replace('T', 'Node')} } type Node { value: Int }`,
      ),
    );
    const outside = deferredPromise<number>();
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const closed = vi.fn();
    const value = vi.fn(() => 1);
    const input = {
      async *[Symbol.asyncIterator]() {
        try {
          yield row;
          now = 101;
          yield row;
        } finally {
          closed();
        }
      },
    };
    try {
      const result = await execute({
        schema,
        document: parse('{ outside nodes { value } }'),
        root: { outside: outside.promise, nodes: input },
        ...{ [operationDeadline]: 100 },
        plainResolvers: { 'Node.value': value },
      });
      expect(result).toMatchObject({
        data: wrapper.endsWith('!') ? null : { outside: null, nodes: null },
        errors: [
          { path: ['outside'], extensions: { code: 'OPERATION_TIMEOUT' } },
          { path: ['nodes'], extensions: { code: 'OPERATION_TIMEOUT' } },
        ],
      });
      expect(value).not.toHaveBeenCalled();
      expect(closed).toHaveBeenCalledTimes(1);
      outside.resolve(1);
    } finally {
      clock.mockRestore();
    }
  },
);

for (const mode of ['sync', 'async'] as const) {
  for (const entryMode of ['pending', 'lazy'] as const) {
    it.each(wrappers)(
      `cuts off ${mode} iterator failures before capturing ${entryMode} descendants for %s`,
      async wrapper => {
        const base = buildTestSchema(
          `type Query { outside: Int nodes: ${wrapper.replace('T', 'Node')} } type Node { value: Int }`,
        );
        const schema = mode === 'async' ? withIncrementalDirectives(base) : base;
        const first = deferredPromise<typeof row>();
        const outside = deferredPromise<number>();
        const batch = vi.fn((keys: readonly unknown[]) => keys.map(() => row));
        const loader = createLoader({ batch });
        const entry = entryMode === 'pending' ? first.promise : loader.load('first');
        const failure = new Error('iterator failed after deadline');
        let now = 0;
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
        const next = () => {
          if (now === 0) {
            now = 1;
            return { done: false, value: entry };
          }
          now = 101;
          throw failure;
        };
        const nodes =
          mode === 'sync'
            ? { [Symbol.iterator]: () => ({ next }) }
            : { [Symbol.asyncIterator]: () => ({ next: async () => next() }) };
        try {
          const result = await execute({
            schema,
            document: parse('{ outside nodes { value } }'),
            root: { outside: outside.promise, nodes },
            ...{ [operationDeadline]: 100 },
          });
          expect(result).toMatchObject({
            data: wrapper.endsWith('!') ? null : { outside: null, nodes: null },
            errors: [
              { path: ['outside'], extensions: { code: 'OPERATION_TIMEOUT' } },
              { path: ['nodes'], extensions: { code: 'OPERATION_TIMEOUT' } },
            ],
          });
          expect(result.errors).toHaveLength(2);
          if (entryMode === 'pending') first.reject(new Error('late descendant'));
          else first.resolve(row);
          outside.resolve(1);
          if (mode === 'sync') expect(batch).not.toHaveBeenCalled();
        } finally {
          clock.mockRestore();
        }
      },
    );
  }

  it(`preserves untimed ${mode} iterator errors`, async () => {
    const base = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');
    const schema = mode === 'async' ? withIncrementalDirectives(base) : base;
    const failure = new Error('ordinary iterator failure');
    const next = () => {
      throw failure;
    };
    const nodes =
      mode === 'sync'
        ? { [Symbol.iterator]: () => ({ next }) }
        : { [Symbol.asyncIterator]: () => ({ next: async () => next() }) };
    expect(
      await execute({ schema, document: parse('{ nodes { value } }'), root: { nodes } }),
    ).toEqual({
      data: { nodes: null },
      errors: [
        { message: failure.message, path: ['nodes'], extensions: { coordinate: 'Query.nodes' } },
      ],
    });
  });
}

it('checks the next depth deadline after null propagation cancels a sibling', () => {
  const schema = buildTestSchema(
    'type Query { rows: [Row] } type Row { wait: Int value: Int! child: Child } type Child { leaf: Int }',
  );
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const leaf = vi.fn(() => 99);
  try {
    const result = execute({
      schema,
      document: parse('{ rows { wait value child { leaf } } }'),
      root: {
        rows: [
          { id: 1, child: {} },
          { id: 2, child: {} },
        ],
      },
      ...{ [operationDeadline]: 10 },
      resolvers: {
        'Row.wait': (parent, _args, _context, field) => {
          if ((parent as { id: number }).id === 2) return 2;
          field.signal.addEventListener('abort', () => clock.mockReturnValue(10));
          return new Promise<never>(() => {});
        },
        'Row.value': parent => {
          if ((parent as { id: number }).id === 1) throw new Error('failed');
          return 1;
        },
        'Child.leaf': leaf,
      },
    });
    expect(leaf).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      data: { rows: [null, { wait: 2, value: 1, child: { leaf: null } }] },
      errors: [
        { path: ['rows', 0, 'value'] },
        { path: ['rows', 1, 'child', 'leaf'], extensions: { code: 'OPERATION_TIMEOUT' } },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

it.each([false, true])('expires the list during leaf coercion (custom iterator=%s)', custom => {
  const schema = buildTestSchema('scalar Value type Query { values: [Value] }');
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const close = vi.fn();
  const extra = vi.fn();
  const values = [1, 2];
  if (custom)
    values[Symbol.iterator] = function* (): Generator<number, undefined> {
      try {
        for (let i = 0; i < iterableDeadlineStride; i++) yield i + 1;
        extra();
      } finally {
        close();
      }
    };
  const coerceResult = vi.fn(() => {
    clock.mockReturnValue(10);
    return 1;
  });
  try {
    const result = execute({
      schema,
      document: parse('{ values }'),
      root: { values },
      scalars: new Map([['Value', { coerceResult }]]),
      ...{ [operationDeadline]: 10 },
    });
    if (custom) {
      expect(result).toMatchObject({
        data: { values: null },
        errors: [{ path: ['values'], extensions: { code: 'OPERATION_TIMEOUT' } }],
      });
      expect(coerceResult).toHaveBeenCalledTimes(iterableDeadlineStride - 1);
      expect(extra).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledTimes(1);
    } else {
      expect(result).toMatchObject({
        data: { values: [1, 1] },
        errors: [{ extensions: { code: 'OPERATION_TIMEOUT' } }],
      });
      expect(coerceResult).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(0);
    }
  } finally {
    clock.mockRestore();
  }
});

it.each(['before-args', 'after-args'] as const)(
  'skips nulled list rows when batch field deadline expires %s',
  phase => {
    const schema = buildTestSchema(`scalar Tick
    type Query { rows: [Row] }
    type Row { child: Child first: Int! }
    type Child { second(arg: Tick): Int }`);
    const document = parse('{ rows { child { second(arg: "go") } first } }');
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const second = vi.fn(() => 99);
    const coerceLiteral = vi.fn(() => {
      if (phase === 'after-args') now = 10;
      return 'go';
    });
    try {
      const result = execute({
        schema,
        document,
        root: {
          rows: [
            { id: 1, child: {} },
            { id: 2, child: {} },
          ],
        },
        ...{ [operationDeadline]: 10 },
        scalars: new Map([['Tick', { coerceLiteral }]]),
        plainResolvers: {
          'Row.first': (parent: unknown) => {
            if ((parent as { id: number }).id === 1) throw new Error('row 0 failed');
            if (phase === 'before-args') now = 10;
            return 2;
          },
          'Child.second': second,
        },
      });
      expect(result).not.toHaveProperty('then');
      expect(result).toMatchObject({
        data: { rows: [null, { child: { second: null }, first: 2 }] },
        errors: [
          { message: 'row 0 failed', path: ['rows', 0, 'first'] },
          { path: ['rows', 1, 'child', 'second'], extensions: { code: 'OPERATION_TIMEOUT' } },
        ],
      });
      expect('errors' in result && result.errors).toHaveLength(2);
      expect(second).not.toHaveBeenCalled();
      expect(coerceLiteral).toHaveBeenCalledTimes(phase === 'after-args' ? 1 : 0);
    } finally {
      clock.mockRestore();
    }
  },
);

it('skips rows nulled by a child list timeout before a sibling batch field', () => {
  const schema = buildTestSchema(
    'type Query { rows: [Row] } type Row { items: [Item]! second: Int } type Item { value: Int }',
  );
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const expiringItems = {
    *[Symbol.iterator]() {
      for (let i = 0; i < iterableDeadlineStride - 1; i++) yield { value: 1 };
      now = 10;
      yield { value: 2 };
    },
  };
  const second = vi.fn(() => 99);
  try {
    const result = execute({
      schema,
      document: parse('{ rows { items { value } second } }'),
      root: { rows: [{ items: expiringItems }, { items: [{ value: 3 }] }] },
      ...{ [operationDeadline]: 10 },
      plainResolvers: { 'Row.second': second },
    });
    expect(result).not.toHaveProperty('then');
    expect(result).toMatchObject({
      data: { rows: [null, null] },
      errors: [
        { path: ['rows', 0, 'items'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['rows', 1, 'items'], extensions: { code: 'OPERATION_TIMEOUT' } },
        { path: ['rows', 1, 'second'], extensions: { code: 'OPERATION_TIMEOUT' } },
      ],
    });
    expect('errors' in result && result.errors).toHaveLength(3);
    expect(second).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it.each([
  [8, 1],
  [20, 2],
  [68, 1],
  [68, 2],
])(
  'preserves pending timeout order across %i rows and %i partial cancellations',
  async (size, cancelled) => {
    const schema = buildTestSchema(
      'type Query { rows: [Row] } type Row { x: Int y: Int ok: Boolean! }',
    );
    const rows = Array.from({ length: size }, (_, i) => i);
    const waiting = deferredPromise<number>();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const result = await execute({
        schema,
        document: parse('{ rows { x y ok } }'),
        root: { rows },
        ...{ [operationDeadline]: 10 },
        plainResolvers: {
          'Row.x': () => waiting.promise,
          'Row.y': () => waiting.promise,
          'Row.ok': i => {
            if (i === size - 1) clock.mockReturnValue(11);
            return Number(i) < cancelled ? null : true;
          },
        },
      });
      const paths = (indices: number[], key: string) => indices.map(i => ['rows', i, key]);
      const prefix = rows.slice(cancelled, 63);
      const tail = rows.slice(63);
      expect(result.errors?.map(error => error.path)).toEqual([
        ...paths(rows.slice(0, cancelled), 'ok'),
        ...paths(prefix, 'x'),
        ...paths(prefix, 'y'),
        ...paths(tail, 'x'),
        ...paths(tail, 'y'),
      ]);
    } finally {
      clock.mockRestore();
      waiting.reject(new Error('late'));
    }
  },
);

it('keeps a nested list item between pending field groups at timeout', async () => {
  const schema = buildTestSchema('type Query { rows: [Row] } type Row { values: [Int] end: Int }');
  const rows = Array.from({ length: 8 }, (_, i) => i);
  const waiting = deferredPromise<number[]>();
  const item = deferredPromise<number>();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const result = await execute({
      schema,
      document: parse('{ rows { values end } }'),
      root: { rows },
      ...{ [operationDeadline]: 10 },
      plainResolvers: {
        'Row.values': i => (i === 4 ? [item.promise] : waiting.promise),
        'Row.end': i => {
          if (i === 7) clock.mockReturnValue(11);
          return 1;
        },
      },
    });
    expect(result.errors?.map(error => error.path)).toEqual(
      rows.map(i => (i === 4 ? ['rows', i, 'values', 0] : ['rows', i, 'values'])),
    );
  } finally {
    clock.mockRestore();
    waiting.resolve([]);
    item.resolve(1);
  }
});
