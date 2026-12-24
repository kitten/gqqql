// @ref LLP 0010#execution-and-validation-decisions
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { ExecutionDeadline, operationDeadline } from '../deadline';
import { IncrementalDelivery } from '../incremental';
import { findOperationRecipe } from '../operation-recipe';
import {
  executeIncrementally,
  fieldFailure,
  type IncrementalExecutionResult,
  type IncrementalPayload,
} from '../index';

const schema = withIncrementalDirectives(
  buildTestSchema(`
  type Query { book: Book books: [Book] grid: [[Book]] a: Int b: Int! c: Int stream: [Int] }
  type Book { id: Int title: String author: Person publisher: Person }
  type Person { id: Int name: String bio: String address: String required: String! }
`),
);

function stream(result: IncrementalExecutionResult): AsyncIterableIterator<IncrementalPayload> {
  if (!('next' in result)) throw new Error(JSON.stringify(result));
  return result;
}

it('resolves an object once across two labels and lets either owner finish first', async () => {
  const document = parse(`{ book { author { id }
    ... @defer(label:"A") { author { name } }
    ... @defer(label:"B") { author { bio } }
  }}`);
  for (const first of ['A', 'B']) {
    const a = deferredPromise<string>();
    const b = deferredPromise<string>();
    const name = vi.fn(() => a.promise);
    const bio = vi.fn(() => b.promise);
    const author = vi.fn(() => ({ id: 1, name, bio }));
    const result = stream(
      await executeIncrementally(
        { schema, document, root: { book: { author } } },
        { maxPending: 2 },
      ),
    );
    expect((await result.next()).value).toEqual({
      data: { book: { author: { id: 1 } } },
      pending: [
        { id: '0', label: 'A', path: ['book'] },
        { id: '1', label: 'B', path: ['book'] },
      ],
      hasNext: true,
    });
    expect(author).toHaveBeenCalledTimes(1);
    expect(name).not.toHaveBeenCalled();
    expect(bio).not.toHaveBeenCalled();
    for (const label of first === 'A' ? ['A', 'B'] : ['B', 'A']) {
      const read = result.next();
      const id = label === 'A' ? '0' : '1';
      (label === 'A' ? a : b).resolve(label);
      expect((await read).value).toEqual({
        incremental: [
          { id, subPath: ['author'], data: label === 'A' ? { name: 'A' } : { bio: 'B' } },
        ],
        completed: [{ id }],
        hasNext: label === first,
      });
    }
    expect(name).toHaveBeenCalledTimes(1);
    expect(bio).toHaveBeenCalledTimes(1);
  }
});

it('retains a single pending ID through multiple positions, including hidden child stages', async () => {
  const document = parse(`{book {author {id} publisher {id}
    ... @defer(label:"D"){author {bio ... @defer(label:"N"){name}} publisher {address}}
  }}`);
  const slow = deferredPromise<string>();
  const name = vi.fn(() => 'Ada');
  const root = {
    book: {
      author: { id: 1, bio: 'text', name },
      publisher: { id: 2, address: () => slow.promise },
    },
  };
  const result = stream(await executeIncrementally({ schema, document, root }, { maxPending: 3 }));
  expect((await result.next()).value.pending).toEqual([{ id: '0', label: 'D', path: ['book'] }]);
  expect(name).not.toHaveBeenCalled();
  expect((await result.next()).value).toEqual({
    incremental: [{ id: '0', subPath: ['author'], data: { bio: 'text' } }],
    pending: [{ id: '1', label: 'N', path: ['book', 'author'] }],
    hasNext: true,
  });
  expect((await result.next()).value).toEqual({
    incremental: [{ id: '1', data: { name: 'Ada' } }],
    completed: [{ id: '1' }],
    hasNext: true,
  });
  slow.resolve('here');
  expect((await result.next()).value).toEqual({
    incremental: [{ id: '0', subPath: ['publisher'], data: { address: 'here' } }],
    completed: [{ id: '0' }],
    hasNext: false,
  });
});

it('keeps a shared patch alive after an exclusive branch fails below its own boundary', async () => {
  const document = parse(`{book {author {id} publisher {id}
    ... @defer(label:"A"){author {required} publisher {address}}
    ... @defer(label:"B"){publisher {address bio}}
  }}`);
  const address = vi.fn(() => 'shared');
  const result = stream(
    await executeIncrementally({
      schema,
      document,
      root: {
        book: { author: { id: 1, required: null }, publisher: { id: 2, address, bio: 'bio' } },
      },
    }),
  );
  const initial = (await result.next()).value;
  const ids = Object.fromEntries(
    initial.pending.map((p: { label: string; id: string }) => [p.label, p.id]),
  );
  expect(Object.keys(ids).sort()).toEqual(['A', 'B']);
  const frame = (await result.next()).value;
  expect(frame.incremental).toEqual(
    expect.arrayContaining([
      { id: ids.A, subPath: ['publisher'], data: { address: 'shared' } },
      { id: ids.B, subPath: ['publisher'], data: { bio: 'bio' } },
    ]),
  );
  expect(frame.completed).toHaveLength(2);
  expect(frame.completed).toContainEqual(
    expect.objectContaining({
      id: ids.A,
      errors: [expect.objectContaining({ path: ['book', 'author', 'required'] })],
    }),
  );
  expect(frame.hasNext).toBe(false);
  expect(address).toHaveBeenCalledTimes(1);
});

it('finishes shared owners exactly once on timeout and limit exhaustion', async () => {
  for (const limit of [false, true]) {
    const deadline = new ExecutionDeadline(undefined, Infinity);
    const result = stream(
      await executeIncrementally({
        schema,
        document: parse('{... @defer(label:"A"){a b} ... @defer(label:"B"){b c}}'),
        root: { a: fieldFailure('a'), b: 2, c: fieldFailure('c') },
        ...{ [operationDeadline]: deadline },
        maxFieldErrors: limit ? 1 : Infinity,
      }),
    );
    expect((await result.next()).value.pending).toHaveLength(2);
    if (!limit) deadline.expire();
    const frame = (await result.next()).value;
    expect(frame.hasNext).toBe(false);
    expect(frame.completed).toHaveLength(2);
    for (const id of ['0', '1']) {
      expect(frame.completed).toContainEqual(
        expect.objectContaining({
          id,
          errors: [
            expect.objectContaining({
              extensions: expect.objectContaining({
                code: limit ? 'OPERATION_LIMIT_EXCEEDED' : 'OPERATION_TIMEOUT',
              }),
            }),
          ],
        }),
      );
    }
  }
});

it('charges streams against the same budget and closes an overflowing iterator', async () => {
  for (const bounded of [true, false]) {
    const close = vi.fn(() => ({ done: true, value: undefined }));
    const pull = vi.fn(() => ({ done: false, value: 1 }));
    const values = bounded ? [1, 2] : { [Symbol.iterator]: () => ({ next: pull, return: close }) };
    const result = stream(
      await executeIncrementally(
        {
          schema,
          document: parse('{a ... @defer {a c} stream @stream(initialCount:0)}'),
          root: { a: 1, c: 3, stream: values },
        },
        { maxPending: 1 },
      ),
    );
    const first = (await result.next()).value;
    expect(first.data).toEqual({ a: 1, stream: bounded ? [1, 2] : null });
    expect(first.pending).toHaveLength(1);
    if (!bounded) {
      expect(first.errors).toMatchObject([
        { path: ['stream'], extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } },
      ]);
      expect(close).toHaveBeenCalledTimes(1);
      expect(pull).not.toHaveBeenCalled();
    }
    expect((await result.next()).value.incremental).toEqual([{ id: '0', data: { c: 3 } }]);
  }
});

interface Ledger {
  reservedPending: number;
  inFlightCount: number;
  settledCount(): number;
  work: Map<string, unknown>;
  fragmentsByWork?: Map<string, unknown[]>;
}

it('bounds retained list rows independently of fragment IDs, patches and wire batches', async () => {
  const count = 2048;
  const books = Array.from({ length: count }, (_, id) => ({ id, title: String(id) }));
  for (const nested of [false, true]) {
    const key = nested ? 'grid' : 'books';
    const document = parse(
      '{' + key + ' {id} ... @defer(label:"titles") {' + key + ' {id title title}}}',
    );
    const root = {
      [key]: nested
        ? Array.from({ length: 32 }, (_, i) => books.slice(i * 64, i * 64 + 64))
        : books,
    };
    for (const cap of [0, 1, 2, 256, Infinity]) {
      const expected = Math.min(count, cap);
      const result = await executeIncrementally({ schema, document, root }, { maxPending: cap });
      if (!expected) {
        expect(result).toEqual({ data: root });
        continue;
      }

      const iterator = stream(result);
      const ledger = (iterator as unknown as { delivery: Ledger }).delivery;
      const initial = (await iterator.next()).value;
      expect(initial.pending).toEqual([{ id: '0', label: 'titles', path: [] }]);
      const rows = initial.data[key].flat();
      expect(rows.filter((row: object) => !('title' in row))).toHaveLength(expected);
      const peak = {
        reservations: ledger.reservedPending,
        ids: new Set([...ledger.fragmentsByWork!.values()].flat()).size,
        retained: ledger.work.size,
        queued: ledger.work.size - ledger.inFlightCount - ledger.settledCount(),
        running: ledger.inFlightCount,
        buffered: 0,
      };
      const proto = IncrementalDelivery.prototype as unknown as { publish(): unknown };
      const publish = proto.publish;
      const spy = vi.spyOn(proto, 'publish').mockImplementation(function (this: unknown) {
        peak.buffered = Math.max(peak.buffered, ledger.settledCount());
        return publish.call(this);
      });
      let payloads = 0,
        patches = 0,
        completions = 0;
      try {
        for await (const frame of iterator) {
          payloads++;
          for (const patch of frame.incremental ?? []) {
            const i = patches++;
            expect(patch.id).toBe('0');
            expect(patch.subPath).toEqual(nested ? [key, Math.floor(i / 64), i % 64] : [key, i]);
            expect(patch.data).toEqual({ title: String(i) });
          }
          if (expected > 1024 && payloads === 1) {
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(frame.completed).toBeUndefined();
            expect(ledger.work.size).toBe(expected - patches);
            expect(ledger.settledCount()).toBe(expected - patches);
          }
          completions += frame.completed?.length ?? 0;
        }
      } finally {
        spy.mockRestore();
      }
      expect(peak).toEqual({
        reservations: cap === Infinity ? 0 : expected,
        ids: 1,
        retained: expected,
        queued: expected,
        running: 0,
        buffered: expected === 1 ? 0 : expected,
      });
      expect({ payloads, patches, completions }).toEqual({
        payloads: Math.ceil(expected / 1024),
        patches: expected,
        completions: 1,
      });
      expect(ledger.reservedPending).toBe(0);
      expect(ledger.fragmentsByWork?.size).toBe(0);
    }
  }
});

it('releases running, buffered and queued work when a shared-list consumer returns', async () => {
  const gate = deferredPromise<string>();
  const started = deferredPromise<void>();
  let calls = 0;
  const books = Array.from({ length: 256 }, (_, id) => ({
    id,
    title: () => {
      calls++;
      if (calls === 65) started.resolve();
      return id === 0 ? 'first' : gate.promise;
    },
  }));
  const iterator = stream(
    await executeIncrementally(
      {
        schema,
        document: parse('{books {id} ... @defer {books {title}}}'),
        root: { books },
      },
      { maxPending: 256, flushWindowMs: 60000 },
    ),
  );
  const ledger = (iterator as unknown as { delivery: Ledger }).delivery;
  await iterator.next();
  expect(calls).toBe(0);
  const read = iterator.next();
  await started.promise;
  expect([
    ledger.reservedPending,
    ledger.work.size,
    ledger.inFlightCount,
    ledger.settledCount(),
  ]).toEqual([256, 256, 64, 1]);
  await iterator.return!();
  expect((await read).done).toBe(true);
  gate.resolve('late');
  expect(calls).toBe(65);
  expect([
    ledger.reservedPending,
    ledger.work.size,
    ledger.inFlightCount,
    ledger.settledCount(),
  ]).toEqual([0, 0, 0, 0]);
});

it('bounds nested defers under a shared list and announces children with their parent data', async () => {
  const document = parse(`{ books {id} ... @defer(label:"titles") {
    books {title author {name ... @defer(label:"details"){bio}}}
  }}`);
  const books = Array.from({ length: 512 }, (_, id) => ({
    id,
    title: String(id),
    author: { name: String(id), bio: 'bio' + id },
  }));
  for (const cap of [0, 1, 2, 256, Infinity]) {
    const result = await executeIncrementally(
      { schema, document, root: { books } },
      { maxPending: cap },
    );
    if (!('next' in result)) {
      expect(cap).toBe(0);
      expect(result.data).toEqual({ books });
      continue;
    }
    const ledger = (result as unknown as { delivery: Ledger }).delivery;
    const initial = (await result.next()).value;
    expect(initial.pending).toEqual([{ id: '0', label: 'titles', path: [] }]);
    const rows = initial.data.books;
    const live = new Map<string, number>([['0', -1]]);
    let titles = 0;
    let details = 0;
    for await (const frame of result) {
      for (const patch of frame.incremental ?? []) {
        const owner = live.get(patch.id);
        if (owner === -1) {
          const index = patch.subPath![1] as number;
          expect(patch.subPath).toEqual(['books', index]);
          expect(rows[index].title).toBeUndefined();
          Object.assign(rows[index], patch.data);
          titles++;
        } else {
          expect(owner).toBeDefined();
          expect(rows[owner!].author.bio).toBeUndefined();
          Object.assign(rows[owner!].author, patch.data);
          details++;
        }
      }
      for (const child of frame.pending ?? []) {
        const index = child.path[1] as number;
        expect(child.path).toEqual(['books', index, 'author']);
        expect(rows[index].author).toEqual({ name: String(index) });
        expect(live.has(child.id)).toBe(false);
        live.set(child.id, index);
      }
      for (const entry of frame.completed ?? []) expect(live.delete(entry.id)).toBe(true);
      expect(live.size).toBeLessThanOrEqual(cap);
      expect(ledger.work.size).toBeLessThanOrEqual(cap);
      expect(ledger.reservedPending).toBeLessThanOrEqual(cap);
    }
    expect(live.size).toBe(0);
    expect(ledger.reservedPending).toBe(0);
    expect(titles).toBe(Math.min(cap, books.length));
    if (cap === Infinity) expect(details).toBe(books.length);
    expect(rows).toEqual(books);
  }
});

it('keeps interleaved fragment notices in order through immediate descendants', async () => {
  for (const nested of [false, true]) {
    const selections = nested ? 'book {title}' : 'a';
    const document = parse(`{ ${nested ? 'book {id}' : ''}
      ...F @defer(label:"A") ...G @defer(label:"B") ...F @defer(label:"C")
    } fragment F on Query { ${selections} } fragment G on Query { ${selections} }`);
    const value = vi.fn(() => (nested ? '1' : 1));
    const root = { a: value, book: { id: 2, title: value } };
    const iterator = stream(
      await executeIncrementally({ schema, document, root }, { maxPending: 3 }),
    );
    const pending = ['A', 'B', 'C'].map((label, index) => ({ id: String(index), path: [], label }));
    expect((await iterator.next()).value.pending).toEqual(pending);
    expect(value).not.toHaveBeenCalled();
    expect((await iterator.next()).value).toEqual({
      incremental: [
        nested ? { id: '0', subPath: ['book'], data: { title: '1' } } : { id: '0', data: { a: 1 } },
      ],
      completed: pending.map(({ id }) => ({ id })),
      hasNext: false,
    });
    expect(value).toHaveBeenCalledTimes(1);
  }
});

it('charges a hidden child while its parent runs and releases both on return', async () => {
  const gate = deferredPromise<string>();
  const started = deferredPromise<void>();
  const name = vi.fn(() => 'Ada');
  const result = stream(
    await executeIncrementally(
      {
        schema,
        document: parse(
          '{ book { id } ... @defer(label:"A") { book { title ... @defer(label:"N") { author { name } } } } }',
        ),
        root: {
          book: {
            id: 0,
            title() {
              started.resolve();
              return gate.promise;
            },
            author: { name },
          },
        },
      },
      { maxPending: 2 },
    ),
  );
  const ledger = (result as unknown as { delivery: Ledger }).delivery;
  expect((await result.next()).value.pending).toEqual([{ id: '0', label: 'A', path: [] }]);
  expect(ledger.reservedPending).toBe(1);
  const read = result.next();
  await started.promise;
  expect([ledger.reservedPending, ledger.inFlightCount, ledger.work.size]).toEqual([2, 1, 1]);
  await result.return!();
  expect((await read).done).toBe(true);
  expect([ledger.reservedPending, ledger.inFlightCount, ledger.work.size]).toEqual([0, 0, 0]);
  gate.resolve('late');
  await Promise.resolve();
  expect(name).not.toHaveBeenCalled();
  expect(ledger.reservedPending).toBe(0);
});

it('keeps merged and staged recipes separate when the same document alternates caps', async () => {
  const root = {
    books: [
      { id: 1, title: 'one' },
      { id: 2, title: 'two' },
    ],
  };
  for (const first of [0, 2]) {
    const document = parse('{ books { id } ... @defer(label:"T") { books { title } } }');
    for (const maxPending of [first, first, 2 - first, first, 2 - first, 1, 0, 2]) {
      const result = await executeIncrementally({ schema, document, root }, { maxPending });
      if (!maxPending) {
        expect(result).toEqual({ data: root });
        continue;
      }
      const iterator = stream(result);
      expect((await iterator.next()).value).toEqual({
        data: { books: root.books.map((book, i) => (i < maxPending ? { id: book.id } : book)) },
        pending: [{ id: '0', path: [], label: 'T' }],
        hasNext: true,
      });
      expect((await iterator.next()).value).toEqual({
        incremental: root.books
          .slice(0, maxPending)
          .map(({ title }, i) => ({ id: '0', subPath: ['books', i], data: { title } })),
        completed: [{ id: '0' }],
        hasNext: false,
      });
    }
  }
});

it('preserves original row paths and dead positions across the inline suffix of a batch', async () => {
  const document = parse('{ books { author { ... @defer {required} name } } }');
  for (let run = 0; run < 4; run++) {
    const names: number[] = [];
    const paths: unknown[] = [];
    const result = stream(
      await executeIncrementally(
        {
          schema,
          document,
          root: { books: [{ author: {} }, { author: null }, { author: {} }, { author: {} }] },
          resolvers: {
            'Person.required': (_parent, _args, _ctx, field) => {
              const path = field.path();
              paths.push(path);
              return path[1] === 2 ? null : 'present';
            },
            'Person.name': (_parent, _args, _ctx, field) => {
              names.push(field.path()[1] as number);
              return 'name';
            },
          },
        },
        { maxPending: 1 },
      ),
    );
    const initial = (await result.next()).value;
    expect(initial.data.books).toEqual([
      { author: { name: 'name' } },
      { author: null },
      { author: null },
      { author: { required: 'present', name: 'name' } },
    ]);
    expect(initial.errors).toMatchObject([{ path: ['books', 2, 'author', 'required'] }]);
    expect(names).toEqual([0, 3]);
    expect(initial.pending).toEqual([{ id: '0', path: ['books', 0, 'author'] }]);
    expect((await result.next()).value.incremental).toEqual([
      { id: '0', data: { required: 'present' } },
    ]);
    expect(paths).toEqual([2, 3, 0].map(i => ['books', i, 'author', 'required']));
  }
});

it('reuses an announcement only for rows with the same owner path', async () => {
  const s = withIncrementalDirectives(
    buildTestSchema(
      'type Query { shelves: [Shelf] } type Shelf { books: [Book] } type Book {id:Int title:String}',
    ),
  );
  const document = parse('{shelves{books{id} ... @defer(label:"T"){books{title}}}}');
  const root = {
    shelves: [0, 1, 2].map(i => ({ books: [0, 1].map(j => ({ id: j, title: String(i) + j })) })),
  };
  for (let run = 0; run < 3; run++) {
    const result = stream(await executeIncrementally({ schema: s, document, root }));
    expect((await result.next()).value.pending).toEqual(
      root.shelves.map((_, i) => ({ id: String(i), path: ['shelves', i], label: 'T' })),
    );
    expect((await result.next()).value).toEqual({
      incremental: root.shelves.flatMap(({ books }, i) =>
        books.map(({ title }, j) => ({ id: String(i), subPath: ['books', j], data: { title } })),
      ),
      completed: root.shelves.map((_, i) => ({ id: String(i) })),
      hasNext: false,
    });
  }
});

it('shares the document budget across prepared modes and remembers an alternate that cannot fit', async () => {
  for (const exhaust of [false, true]) {
    const document = parse(
      '{ a ... @defer(label:"B") { b } ... on Query { a } ... on Query { a } }',
    );
    const request = { schema, document, root: { a: 1, b: 2 } };
    for (let i = 0; i < 3; i++)
      expect(await executeIncrementally(request, { maxPending: 0 })).toEqual({
        data: request.root,
      });
    const recipe = findOperationRecipe(document, schema, null)!;
    expect(recipe.merged).toBe(true);
    if (exhaust) recipe.budget.remaining = 0;
    const before = recipe.budget.remaining;
    for (let i = 0; i < 3; i++) {
      const iterator = stream(await executeIncrementally(request));
      expect((await iterator.next()).value.pending).toEqual([{ id: '0', path: [], label: 'B' }]);
      expect((await iterator.next()).value.incremental).toEqual([{ id: '0', data: { b: 2 } }]);
      expect(await executeIncrementally(request, { maxPending: 0 })).toEqual({
        data: request.root,
      });
    }
    if (exhaust) expect(recipe.alternative).toBeNull();
    else {
      expect(recipe.alternative?.budget).toBe(recipe.budget);
      expect(recipe.budget.remaining).toBeLessThan(before);
    }
    expect(recipe.budget.remaining).toBeGreaterThanOrEqual(0);
  }
});
