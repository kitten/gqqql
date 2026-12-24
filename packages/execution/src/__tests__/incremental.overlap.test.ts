// @ref LLP 0010#execution-and-validation-decisions
import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, it, vi } from 'vitest';
import { ExecutionDeadline, operationDeadline } from '../deadline';
import {
  executeIncrementally,
  fieldFailure,
  getSelection,
  type IncrementalExecutionResult,
  type IncrementalPayload,
} from '../index';

function stream(result: IncrementalExecutionResult): AsyncIterableIterator<IncrementalPayload> {
  if (!('next' in result))
    throw new Error('Expected more than one payload: ' + JSON.stringify(result));
  return result;
}

async function payloads(result: IncrementalExecutionResult): Promise<IncrementalPayload[]> {
  const values: IncrementalPayload[] = [];
  for await (const value of stream(result)) values.push(value);
  return values;
}

it('keeps disjoint groups pending across unsupported nested bridges', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { a:Int b:Int c:Int d:Int }'),
  );
  for (const source of [
    'a ... @defer {a ... @defer(if:false) {b}} ... @defer {b c}',
    'a ... @defer {a b} ... @defer {a} ... @defer {b} ... @defer {a ... @defer {c}}',
    '... @defer {b c} ... @defer {a ... @defer {b}} a',
    '... @defer {a} ... @defer {c} ... @defer {a ... @defer {b c}}',
    '... @defer {a b} ... @defer {b ... @defer {c}}',
    'a ... @defer {a ... @defer {b}} ... @defer {b c}',
  ]) {
    const b = vi.fn(() => 2);
    const d = vi.fn(() => 4);
    const result = stream(
      await executeIncrementally({
        schema,
        document: parse('{ ... @defer(label:"D") {d} ' + source + ' }'),
        root: { a: 1, b, c: 3, d },
      }),
    );
    expect((await result.next()).value).toEqual({
      data: { a: 1, b: 2, c: 3 },
      pending: [{ id: '0', path: [], label: 'D' }],
      hasNext: true,
    });
    expect(b).toHaveBeenCalledTimes(1);
    expect(d).not.toHaveBeenCalled();
    expect((await result.next()).value).toEqual({
      incremental: [{ id: '0', data: { d: 4 } }],
      completed: [{ id: '0' }],
      hasNext: false,
    });
  }
});

const bookSchema = withIncrementalDirectives(
  buildTestSchema(`
    type Query { book: Book books: [Book] }
    type Book { author: Author id: Int }
    type Author { id: Int name: String bio: String required: String! }
  `),
);

it('retains a full resolver view and delays only the unique child of a shared object', async () => {
  const document = parse(`
    query { book { ...Header ...Bio @defer(label:"Bio") id } }
    fragment Header on Book { title: id writer:author { name id } }
    fragment Bio on Book { writer:author { name bio id } }
  `);
  for (let i = 0; i < 4; i++) {
    const gate = deferredPromise<string>();
    const bio = vi.fn(() => gate.promise);
    const name = vi.fn(() => 'Ada');
    const id = vi.fn(() => 2);
    const author = vi.fn(() => ({ name, id, bio }));
    const result = stream(
      await executeIncrementally({
        schema: bookSchema,
        document,
        root: { book: { id: 1 } },
        resolvers: {
          'Book.author': (_parent, _args, _context, field) => {
            expect(getSelection(field).names()).toContain('bio');
            return author();
          },
        },
      }),
    );
    expect((await result.next()).value).toEqual({
      data: { book: { title: 1, id: 1, writer: { name: 'Ada', id: 2 } } },
      pending: [{ id: '0', path: ['book'], label: 'Bio' }],
      hasNext: true,
    });
    expect(bio).not.toHaveBeenCalled();
    const read = result.next();
    gate.resolve('Slow');
    expect((await read).value).toEqual({
      incremental: [{ id: '0', subPath: ['writer'], data: { bio: 'Slow' } }],
      completed: [{ id: '0' }],
      hasNext: false,
    });
    for (const resolve of [author, name, id, bio]) expect(resolve).toHaveBeenCalledTimes(1);
  }
});

it('admits shared descendants per live row and never announces null or redundant targets', async () => {
  const document = parse(
    '{ books { author { id } ... @defer(label:"more"){ author { id bio } } } }',
  );
  const root = {
    books: [{ author: null }, { author: { id: 1, bio: 'one' } }, { author: { id: 2, bio: 'two' } }],
  };
  const request = { schema: bookSchema, document, root };
  expect(await executeIncrementally(request, { maxPending: 0 })).toEqual({ data: root });
  expect(await payloads(await executeIncrementally(request, { maxPending: 1 }))).toEqual([
    {
      data: { books: [root.books[0], { author: { id: 1 } }, root.books[2]] },
      pending: [{ id: '0', path: ['books', 1], label: 'more' }],
      hasNext: true,
    },
    {
      incremental: [{ id: '0', subPath: ['author'], data: { bio: 'one' } }],
      completed: [{ id: '0' }],
      hasNext: false,
    },
  ]);
  expect(
    await executeIncrementally({
      ...request,
      document: parse('{ books { author { id bio } ... @defer { author { id } } } }'),
    }),
  ).toEqual({ data: root });
});

it('uses the execution path for descendant errors and the original owner for delivery', async () => {
  for (const key of ['bio', 'required']) {
    const result = await payloads(
      await executeIncrementally({
        schema: bookSchema,
        document: parse('{book {author {id} ... @defer {author {' + key + '}} ... @defer {id}}}'),
        root: { book: { id: 1, author: { id: 2, [key]: fieldFailure('broken') } } },
      }),
    );
    const errors = [{ message: 'broken', path: ['book', 'author', key] }];
    expect(result[1]).toMatchObject({
      incremental:
        key === 'bio'
          ? [
              { id: '0', data: { id: 1 } },
              { id: '1', subPath: ['author'], data: { bio: null }, errors },
            ]
          : [{ id: '0', data: { id: 1 } }],
      completed: key === 'bio' ? [{ id: '0' }, { id: '1' }] : [{ id: '0' }, { id: '1', errors }],
      hasNext: false,
    });
  }
});

it('preserves an admitted sibling when shared list positions overflow and groups multiple patches', async () => {
  const books = Array.from({ length: 4096 }, (_, id) => ({ id, author: { id, bio: 'Bio' } }));
  const root = { books, book: books[0] };
  const result = stream(
    await executeIncrementally(
      {
        schema: bookSchema,
        root,
        document: parse(
          '{ books { id } ... @defer {books {author {bio}}} ... @defer {book {id}} }',
        ),
      },
      { maxPending: 1 },
    ),
  );
  const first = (await result.next()).value;
  expect(first.pending).toEqual([{ id: '0', path: [] }]);
  expect(first.data.books).toHaveLength(4096);
  expect(first.data.books[4095]).toEqual({ id: 4095, author: { bio: 'Bio' } });
  await result.return!();
  expect(
    await payloads(
      await executeIncrementally({
        schema: bookSchema,
        root,
        document: parse('{ book {author {id} ... @defer {id author {bio}}}}'),
      }),
    ),
  ).toEqual([
    {
      data: { book: { author: { id: 0 } } },
      pending: [{ id: '0', path: ['book'] }],
      hasNext: true,
    },
    {
      incremental: [
        { id: '0', data: { id: 0 } },
        { id: '0', subPath: ['author'], data: { bio: 'Bio' } },
      ],
      completed: [{ id: '0' }],
      hasNext: false,
    },
  ]);
});

it('excludes independent child groups when the inherited selection comes first', async () => {
  const result = await payloads(
    await executeIncrementally({
      schema: bookSchema,
      document: parse(
        '{book {... @defer(label:"bio"){author{id bio}} author{id ... @defer(label:"name"){name}}}}',
      ),
      root: { book: { author: { id: 1, name: 'Ada', bio: 'hello' } } },
    }),
  );
  expect(result).toEqual([
    {
      data: { book: { author: { id: 1 } } },
      pending: [
        { id: '0', path: ['book'], label: 'bio' },
        { id: '1', path: ['book', 'author'], label: 'name' },
      ],
      hasNext: true,
    },
    {
      incremental: [
        { id: '0', subPath: ['author'], data: { bio: 'hello' } },
        { id: '1', data: { name: 'Ada' } },
      ],
      completed: [{ id: '0' }, { id: '1' }],
      hasNext: false,
    },
  ]);
});

it('retains relative paths on expiry and releases blocked descendant reads on return', async () => {
  const document = parse('{ book { author { id } } ... @defer { book { author { bio } } } }');
  for (const expire of [false, true]) {
    const deadline = new ExecutionDeadline(undefined, Infinity);
    const gate = deferredPromise<string>();
    const started = deferredPromise<AbortSignal>();
    const request = {
      schema: bookSchema,
      document,
      root: { book: { author: { id: 1 } } },
      [operationDeadline]: deadline,
    };
    const result = stream(
      await executeIncrementally({
        ...request,
        resolvers: {
          'Author.bio': (_parent, _args, _context, field) => {
            started.resolve(field.signal);
            return gate.promise;
          },
        },
      }),
    );
    expect((await result.next()).value.pending).toEqual([{ id: '0', path: [] }]);
    if (expire) {
      deadline.expire();
      expect((await result.next()).value).toMatchObject({
        incremental: [
          {
            id: '0',
            subPath: ['book', 'author'],
            data: { bio: null },
            errors: [{ path: ['book', 'author', 'bio'] }],
          },
        ],
        completed: [{ id: '0' }],
        hasNext: false,
      });
    } else {
      const read = result.next();
      const signal = await started.promise;
      await result.return!();
      expect(signal.aborted).toBe(true);
      expect((await read).done).toBe(true);
      gate.resolve('late');
    }
  }
});

it('preserves an admitted outer fragment when its shared descendant exceeds the cap', async () => {
  const document = parse(
    '{... @defer(label:"outer"){book {author {id} ... @defer(label:"inner"){author {id bio}}}}}',
  );
  const bio = vi.fn(() => 'text');
  const request = { schema: bookSchema, document, root: { book: { author: { id: 1, bio } } } };
  for (const cap of [1, 2]) {
    bio.mockClear();
    const result = stream(await executeIncrementally(request, { maxPending: cap }));
    expect((await result.next()).value).toEqual({
      data: {},
      pending: [{ id: '0', path: [], label: 'outer' }],
      hasNext: true,
    });
    expect(bio).not.toHaveBeenCalled();
    const outer = (await result.next()).value;
    if (cap === 1) {
      expect(outer).toEqual({
        incremental: [{ id: '0', data: { book: { author: { id: 1, bio: 'text' } } } }],
        completed: [{ id: '0' }],
        hasNext: false,
      });
    } else {
      expect(outer).toEqual({
        incremental: [{ id: '0', data: { book: { author: { id: 1 } } } }],
        pending: [{ id: '1', path: ['book'], label: 'inner' }],
        completed: [{ id: '0' }],
        hasNext: true,
      });
      expect((await result.next()).value).toEqual({
        incremental: [{ id: '1', data: { bio: 'text' }, subPath: ['author'] }],
        completed: [{ id: '1' }],
        hasNext: false,
      });
    }
    expect(bio).toHaveBeenCalledTimes(1);
  }
});

it('terminates all shared descendants when the delivery error limit trips', async () => {
  const result = await payloads(
    await executeIncrementally({
      schema: bookSchema,
      document: parse('{books {author {id} ... @defer {author {bio}}}}'),
      maxFieldErrors: 1,
      root: { books: Array(3).fill({ author: { id: 1, bio: fieldFailure('broken') } }) },
    }),
  );
  expect(result).toHaveLength(2);
  expect(result[1]).toMatchObject({
    completed: ['0', '1', '2'].map(id => ({
      id,
      errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
    })),
    hasNext: false,
  });
  expect(result[1].incremental).toBeUndefined();
});

it('carries a single owner through repeated conditional spreads without sharing request decisions', async () => {
  const document = parse(`
    query($include:Boolean!){
      book { author {id} ... @defer(label:"more") { ...Fields } }
    }
    fragment Fields on Book {author {id} ... on Book {author { ...Bio @include(if:$include) }}}
    fragment Bio on Author { bio }
  `);
  for (const include of [true, false, true, false]) {
    const bio = vi.fn(() => 'text');
    const result = await executeIncrementally({
      schema: bookSchema,
      root: { book: { author: { id: 1, bio } } },
      document,
      variables: { include },
    });
    expect(bio).not.toHaveBeenCalled();
    const data = { book: { author: { id: 1 } } };
    if (!include) expect(result).toEqual({ data });
    else
      expect(await payloads(result)).toEqual([
        { data, pending: [{ id: '0', label: 'more', path: ['book'] }], hasNext: true },
        {
          incremental: [{ id: '0', subPath: ['author'], data: { bio: 'text' } }],
          completed: [{ id: '0' }],
          hasNext: false,
        },
      ]);
    expect(bio).toHaveBeenCalledTimes(include ? 1 : 0);
  }
});

it('prunes sibling work below a failed shared object without cancelling another row', async () => {
  const name = vi.fn(() => 'live');
  const result = await payloads(
    await executeIncrementally({
      schema: bookSchema,
      document: parse(`{books {
      author {id ... @defer(label:"name"){name}}
      ... @defer(label:"required"){author {required}}
    }}`),
      root: {
        books: [
          { author: { id: 1, required: null, name } },
          { author: { id: 2, required: 'ok', name } },
        ],
      },
    }),
  );
  expect(name).toHaveBeenCalledTimes(1);
  expect(result[0].pending).toEqual([
    { id: '0', path: ['books', 0], label: 'required' },
    { id: '1', path: ['books', 1], label: 'required' },
    { id: '2', path: ['books', 0, 'author'], label: 'name' },
    { id: '3', path: ['books', 1, 'author'], label: 'name' },
  ]);
  expect(result[1].incremental).toEqual([
    { id: '1', subPath: ['author'], data: { required: 'ok' } },
    { id: '3', data: { name: 'live' } },
  ]);
  expect(result[1].completed).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: '0',
        errors: [expect.objectContaining({ path: ['books', 0, 'author', 'required'] })],
      }),
      { id: '1' },
      { id: '2' },
      { id: '3' },
    ]),
  );
});

it('keeps split overflow in merged order per row, including cached partitions', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { rows:[Row] } type Row { a:Int b:Int c:Int d:Int e:Int }'),
  );
  const rows = Array.from({ length: 3 }, () => ({ a: 1, b: 2, c: 3, d: 4, e: 5 }));
  for (const source of [
    'a ... @defer {a b b} c ... @defer {c d} e',
    '... @defer {a b} a ... @defer {c d} c e',
  ]) {
    const document = parse('{rows {' + source + '}}');
    for (const maxPending of [0, 1, 4, 0, 4]) {
      const result = await executeIncrementally(
        { schema, document, root: { rows } },
        { maxPending },
      );
      const frames = 'next' in result ? await payloads(result) : [result];
      const first = frames[0] as { data: { rows: object[] } };
      expect(first.data.rows.map(row => Object.keys(row).join(''))).toEqual(
        rows.map(
          (_, i) =>
            'a' +
            (i < maxPending ? '' : 'b') +
            'c' +
            (i + rows.length < maxPending ? '' : 'd') +
            'e',
        ),
      );
    }
  }
});

it('keeps inherited overflow before later immediate child fields', async () => {
  for (const unique of ['bio', 'id bio']) {
    const document = parse(
      '{ books { ... @defer { author { ' + unique + ' } } author { id name } } }',
    );
    const books = Array.from({ length: 2 }, () => ({ author: { id: 1, name: 'Ada', bio: 'bio' } }));
    const frames = await payloads(
      await executeIncrementally(
        { schema: bookSchema, document, root: { books } },
        { maxPending: 1 },
      ),
    );
    const returned = frames[0].data?.books as { author: object }[];
    expect(returned.map(book => Object.keys(book.author))).toEqual([
      ['id', 'name'],
      unique === 'bio' ? ['bio', 'id', 'name'] : ['id', 'bio', 'name'],
    ]);
    expect(frames[1]).toMatchObject({
      incremental: [{ id: '0', subPath: ['author'], data: { bio: 'bio' } }],
    });
  }
});

it('interleaves independent overflow with split and bridged groups at their original spreads', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(
      'type Query { a:Int b:Int c:Int d:Int e:Int author:Author } type Author { a:Int b:Int d:Int e:Int }',
    ),
  );
  const leaf = { a: 1, b: 2, c: 3, d: 4, e: 5 };
  const root = { ...leaf, author: leaf };
  for (const [source, order, pending] of [
    ['a ... @defer { a b } c ... @defer { d } e', 'abcde', 'b'],
    ['a ... @defer { a b } ... @defer { b c } ... @defer { d } e', 'abcde', 'c'],
    ['... @defer {d} a ... @defer {a b} ... @defer {c} e', 'dabce', 'd'],
    ['author { a ... @defer {d} e } ... @defer {author {a b}}', 'adeb', 'b'],
  ]) {
    const document = parse('{' + source + '}');
    for (const maxPending of [0, 1, 0, 1]) {
      const result = await executeIncrementally({ schema, document, root }, { maxPending });
      const frames = 'next' in result ? await payloads(result) : [result];
      const data = frames[0].data!;
      const expected = [...order].filter(key => !maxPending || key !== pending);
      expect(Object.keys(data.author ?? data)).toEqual(expected);
    }
  }
});

it('keeps inherited nested defers intact until overflow or demand', async () => {
  for (const [source, order] of [
    [
      '... @defer {author {bio ... @defer {required}}} author { ... @defer {name} id }',
      'bio required name id',
    ],
    [
      'author { id ... @defer {name} } ... @defer {author {bio ... @defer {required}}}',
      'id name bio required',
    ],
  ]) {
    const document = parse('{ book { ' + source + ' } }');
    const author = { id: 1, name: 'Ada', bio: 'text', required: 'yes' };
    const request = { schema: bookSchema, root: { book: { author } }, document };
    const inline = await executeIncrementally(request, { maxPending: 0 });
    if ('next' in inline) throw new Error('Unexpected deferred result');
    const book = inline.data?.book as { author: object };
    expect(Object.keys(book.author)).toEqual(order.split(' '));
    const frames = await payloads(await executeIncrementally(request));
    expect(frames[1].pending).toMatchObject([{ path: ['book', 'author'] }]);
    expect(frames[2].incremental).toMatchObject([{ data: { required: 'yes' } }]);
  }
});

it('preserves an inner defer reached again through the same named fragment', async () => {
  const author = { id: 1, name: 'Ada', bio: 'text', required: 'yes' };
  for (const [body, fragment, extra] of [
    [
      '...F ... @defer(label:"outer") { ...F }',
      'fragment F on Book { author { id ... @defer(label:"inner") {bio} name } }',
      false,
    ],
    [
      '... @defer(label:"outer") { ...F } ...F',
      'fragment F on Book { author { id ... @defer(label:"inner") {bio} name } }',
      false,
    ],
    [
      'author { ...F } ... @defer(label:"outer") { author { ...F required } }',
      'fragment F on Author { id ... @defer(label:"inner") {bio} name }',
      true,
    ],
    [
      '... @defer(label:"outer") { author { ...F required } } author { ...F }',
      'fragment F on Author { id ... @defer(label:"inner") {bio} name }',
      true,
    ],
  ] as const) {
    const document = parse('{book {' + body + '}} ' + fragment);
    for (const maxPending of [Infinity, 1, 0, 2]) {
      const bio = vi.fn(() => author.bio);
      const result = await executeIncrementally(
        { schema: bookSchema, document, root: { book: { author: { ...author, bio } } } },
        { maxPending },
      );
      const frames = 'next' in result ? await payloads(result) : [result];
      const outer = extra && maxPending > 0;
      const inner = maxPending > Number(extra);
      expect(frames[0].data).toEqual({
        book: {
          author: {
            id: 1,
            name: 'Ada',
            ...(!inner && { bio: 'text' }),
            ...(extra && !outer && { required: 'yes' }),
          },
        },
      });
      if (outer || inner) {
        expect(frames[0]).toMatchObject({
          pending: [
            ...(outer ? [{ id: '0', label: 'outer', path: ['book'] }] : []),
            ...(inner ? [{ id: outer ? '1' : '0', label: 'inner', path: ['book', 'author'] }] : []),
          ],
        });
        expect(frames[1]).toMatchObject({
          incremental: [
            ...(outer ? [{ id: '0', subPath: ['author'], data: { required: 'yes' } }] : []),
            ...(inner ? [{ id: outer ? '1' : '0', data: { bio: 'text' } }] : []),
          ],
          hasNext: false,
        });
      }
      expect(bio).toHaveBeenCalledTimes(1);
    }
  }
});

it('preserves local defers when an inherited spread repeats an immediate selection set', async () => {
  for (const spreads of ['...F ... @defer { ...F }', '... @defer { ...F } ...F']) {
    const document = parse(`
      { book { ${spreads} } }
      fragment F on Book {
        author {
          ... @defer { name }
          ... @defer { name bio }
        }
      }
    `);
    for (const maxPending of [1, 0, 2, 3, Infinity, 1]) {
      const name = vi.fn(() => 'Ada');
      const bio = vi.fn(() => 'Writer');
      const author = vi.fn(() => ({ name, bio }));
      const result = await executeIncrementally(
        { schema: bookSchema, document, root: { book: { author } } },
        { maxPending },
      );
      const path = ['book', 'author'];
      if (maxPending === 0) {
        expect(result).toEqual({ data: { book: { author: { name: 'Ada', bio: 'Writer' } } } });
      } else {
        const shared = maxPending >= 3;
        expect(await payloads(result)).toEqual([
          {
            data: { book: { author: shared ? {} : { name: 'Ada' } } },
            pending: shared
              ? [
                  { id: '0', path },
                  { id: '1', path },
                ]
              : [{ id: '0', path }],
            hasNext: true,
          },
          {
            incremental: [
              { id: '0', data: { bio: 'Writer' } },
              ...(shared ? [{ id: '1', data: { name: 'Ada' } }] : []),
            ],
            completed: shared ? [{ id: '1' }, { id: '0' }] : [{ id: '0' }],
            hasNext: false,
          },
        ]);
      }
      expect(author).toHaveBeenCalledTimes(1);
      expect(name).toHaveBeenCalledTimes(1);
      expect(bio).toHaveBeenCalledTimes(1);
    }
  }
});

it('inlines a repeated inner defer at its first spread when an earlier job fills the queue', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { first: Int item: Item } type Item { a: Int b: Int! c: Int! }'),
  );
  const document = parse(`
    { ... @defer { first } item { ...B @defer c ...B } }
    fragment B on Item { ... @defer(label: "inner") { b a } }
  `);
  for (const maxPending of [1, 2, 1]) {
    const calls: string[] = [];
    const item = {
      a: () => calls.push('a'),
      b: () => calls.push('b'),
      c: () => calls.push('c'),
    };
    const frames = await payloads(
      await executeIncrementally({ schema, document, root: { first: 0, item } }, { maxPending }),
    );
    const inline = maxPending === 1;
    expect(Object.keys(frames[0].data!.item as object)).toEqual(inline ? ['b', 'a', 'c'] : ['c']);
    expect(calls).toEqual(inline ? ['b', 'a', 'c'] : ['c', 'b', 'a']);
    expect(frames[0].pending).toEqual([
      { id: '0', path: [] },
      ...(inline ? [] : [{ id: '1', label: 'inner', path: ['item'] }]),
    ]);
    expect(frames[1].incremental).toEqual([
      { id: '0', data: { first: 0 } },
      ...(inline ? [] : [{ id: '1', data: { b: 2, a: 3 } }]),
    ]);
  }

  const c = vi.fn(() => null);
  const root = { first: 0, item: { b: null, c } };
  const frames = await payloads(
    await executeIncrementally({ schema, document, root }, { maxPending: 1 }),
  );
  expect(frames[0].errors?.map(error => error.path)).toEqual([['item', 'b']]);
  expect(c).not.toHaveBeenCalled();
});

it('orders overflowing local defers by first occurrence independently of admission order', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { first: Int item: Item } type Item { a: Int b: Int! c: Int! }'),
  );
  for (const [body, order] of [
    ['... @defer { ...Y ...X } c ...X ...Y', 'bac'],
    ['... @defer { ...Y } c ... @defer { ...X } ...X ...Y', 'bca'],
  ]) {
    const document = parse(`
      { ... @defer { first } item { ${body} } }
      fragment X on Item { ... @defer(label: "X") { a } }
      fragment Y on Item { ... @defer(label: "Y") { b } }
    `);
    for (const maxPending of [1, 2, 3, 1]) {
      const calls: string[] = [];
      const item = {
        a: () => calls.push('a'),
        b: () => calls.push('b'),
        c: () => calls.push('c'),
      };
      const frames = await payloads(
        await executeIncrementally({ schema, document, root: { first: 0, item } }, { maxPending }),
      );
      const staged = 'ab'.slice(0, maxPending - 1);
      const inline = [...order].filter(key => !staged.includes(key));
      expect(Object.keys(frames[0].data!.item as object)).toEqual(inline);
      expect(calls).toEqual([...inline, ...staged]);
      expect(frames[0].pending?.map(notice => notice.label)).toEqual([
        undefined,
        ...['X', 'Y'].slice(0, staged.length),
      ]);
    }
    const c = vi.fn(() => null);
    const root = { first: 0, item: { b: null, c } };
    const frames = await payloads(
      await executeIncrementally({ schema, document, root }, { maxPending: 1 }),
    );
    expect(frames[0].errors?.map(error => error.path)).toEqual([['item', 'b']]);
    expect(c).not.toHaveBeenCalled();
  }
});
