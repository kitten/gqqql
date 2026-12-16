import { deferredPromise } from '../../../../verification/helpers/deferred';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { parse } from '@gqqql/query-parser';
import type { IncrementalPayload, SubsequentIncrementalPayload } from '../response';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { validate } from '@gqqql/validation';
import { expect, it, vi } from 'vitest';
import { ExecutionDeadline, operationDeadline } from '../deadline';
import { IncrementalDelivery } from '../incremental';
import {
  createLoader,
  execute,
  executeIncrementally,
  fieldFailure,
  type IncrementalExecutionResult,
} from '../index';

const ordinarySchema = buildTestSchema(`
  type Query { viewer: Person, loose: [Int], strict: [Int!], health: String }
  type Person { name: String, bio: String, years: Int, required: Int!, friends: [Person!] }
  type Mutation { update: Person, audit: String }
  type Subscription { changes: Person }
`);

const schema = withIncrementalDirectives(ordinarySchema);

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

it('reuses field arguments for detached stream items', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
    scalar Filter
    type Query { items(filter: Filter!): [Int!]! }
  `),
  );
  const coerceLiteral = vi.fn((_value, variables) => variables.id);
  const resolve = vi.fn((_source, args) => [args.filter, 2, 3]);
  const result = await executeIncrementally({
    schema,
    document: parse('query($id: Int!) { items(filter: { id: $id }) @stream(initialCount: 1) }'),
    variables: { id: 1 },
    scalars: new Map([['Filter', { coerceLiteral }]]),
    resolvers: { 'Query.items': resolve },
  });
  const [initial, second] = await payloads(result);
  expect(initial).toMatchObject({ data: { items: [1] } });
  expect(second).toMatchObject({
    incremental: [{ items: [2, 3], subPath: [1] }],
    completed: [{ id: '0' }],
    hasNext: false,
  });
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(coerceLiteral).toHaveBeenCalledTimes(1);
});

it('completes mixed leaf columns inside a deferred payload with absolute error paths', async () => {
  const method = vi.fn(function (this: { years: number }) {
    return this.years;
  });
  const friends = Array.from({ length: 8 }, (_, index) => ({
    years: index,
    required: index === 2 ? 'bad' : index === 1 ? Promise.resolve(index) : index,
    get name() {
      return index === 5 ? method : 'friend';
    },
  }));
  const result = await executeIncrementally({
    schema,
    document: parse('{ viewer { name ... @defer { friends { required name } } } }'),
    root: { viewer: { name: 'viewer', friends } },
  });
  const delivered = await payloads(result);
  expect(delivered[0]).toMatchObject({
    data: { viewer: { name: 'viewer' } },
    pending: [{ path: ['viewer'] }],
  });
  expect(delivered[1]).toMatchObject({
    incremental: [
      { data: { friends: null }, errors: [{ path: ['viewer', 'friends', 2, 'required'] }] },
    ],
  });
  expect(method).not.toHaveBeenCalled();
});

it('gates directive definitions and validates labels, positions and operation restrictions', () => {
  const check = (source: string) => validate(schema, parse(source)).map(error => error.message);
  const document = parse(
    '{ viewer { ... @defer(label: "Bio") { bio } friends @stream(initialCount: 1) { name } } }',
  );
  expect(validate(ordinarySchema, document).map(error => error.message)).toEqual([
    'Unknown directive @defer.',
    'Unknown directive @stream.',
  ]);
  expect(validate(schema, document)).toHaveLength(0);
  expect(ordinarySchema.directives.has('stream')).toBe(false);
  expect(schema.directives.get('stream')?.argumentMap.has('initialCount')).toBe(true);
  expect(check('query($label: String) { viewer { ... @defer(label: $label) { bio } } }')).toContain(
    'An incremental directive label must be a string literal.',
  );
  expect(check('{ loose @stream(label: "x") ... @defer(label: "x") { health } }')).toContain(
    'Incremental directive labels must be unique.',
  );
  expect(check('{ health @stream }')).toContain('Directive @stream requires a list field.');
  expect(
    check('mutation { ...Root @defer } fragment Root on Mutation { update { name } }'),
  ).toContain('Directive @defer cannot be used on a mutation or subscription root selection.');
  expect(check('subscription { changes { ... @defer { bio } } }')).toContain(
    'Directive @defer must be disabled in a subscription.',
  );
  expect(check('subscription { changes { ... @defer(if: false) { bio } } }')).toEqual([]);
});

it('announces nested groups once across sibling list positions in stage order', async () => {
  const friends = Array.from({ length: 64 }, (_, years) => ({
    years,
    name: String(years),
    bio: 'bio',
  }));
  const document = parse('{ viewer { friends { name ... @defer { bio ... @defer { years } } } } }');
  const [initial, ...rest] = await payloads(
    await executeIncrementally({ schema, document, root: { viewer: { friends } } }),
  );
  expect(initial.pending).toEqual(
    friends.map((_, i) => ({ id: String(i), path: ['viewer', 'friends', i] })),
  );
  expect(rest).toHaveLength(2);
  expect(rest[0]).toEqual({
    pending: friends.map((_, i) => ({
      id: String(friends.length + i),
      path: ['viewer', 'friends', i],
    })),
    incremental: friends.map((_, i) => ({ id: String(i), data: { bio: 'bio' } })),
    completed: friends.map((_, i) => ({ id: String(i) })),
    hasNext: true,
  });
  expect(rest[1]).toEqual({
    incremental: friends.map((_, i) => ({ id: String(friends.length + i), data: { years: i } })),
    completed: friends.map((_, i) => ({ id: String(friends.length + i) })),
    hasNext: false,
  });
});

it('publishes nested groups and separate stream items on demand with absolute patch paths', async () => {
  const events: string[] = [];
  const friends = function* () {
    for (const name of ['first', 'next', 'last']) {
      events.push('read ' + name);
      yield { name, bio: name + ' bio' };
    }
    events.push('end');
  };
  const bio = vi.fn((person: unknown) => (person as { bio: string }).bio);
  const document = parse(`
    {
      viewer {
        name
        ... @defer(label: "Bio") { bio ... @defer(label: "Years") { years } }
        friends @stream(initialCount: 1, label: "Friends") {
          name ... @defer(label: "FriendBio") { bio }
        }
      }
    }
  `);
  const output = stream(
    await executeIncrementally({
      schema,
      document,
      root: {
        viewer: {
          name: 'Ada',
          bio: 'Root bio',
          years: 12,
          friends: { [Symbol.iterator]: friends },
        },
      },
      resolvers: { 'Person.bio': bio },
    }),
  );
  expect(bio).not.toHaveBeenCalled();
  const first = (await output.next()).value;
  expect(first).toMatchObject({
    data: { viewer: { name: 'Ada', friends: [{ name: 'first' }] } },
    pending: [
      { id: '0', label: 'Bio', path: ['viewer'] },
      { id: '1', label: 'Friends', path: ['viewer', 'friends'] },
      { id: '2', label: 'FriendBio', path: ['viewer', 'friends', 0] },
    ],
    hasNext: true,
  });
  expect(events).toEqual(['read first']);
  expect(bio).not.toHaveBeenCalled();
  const rest = (await payloads(output)).map(value => value as SubsequentIncrementalPayload);
  expect(rest.flatMap(value => value.pending ?? [])).toEqual([
    { id: '3', label: 'Years', path: ['viewer'] },
    { id: '4', label: 'FriendBio', path: ['viewer', 'friends', 1] },
    { id: '5', label: 'FriendBio', path: ['viewer', 'friends', 2] },
  ]);
  expect(rest.flatMap(value => value.incremental ?? [])).toEqual([
    { id: '0', data: { bio: 'Root bio' } },
    { id: '1', subPath: [1], items: [{ name: 'next' }, { name: 'last' }] },
    { id: '2', data: { bio: 'first bio' } },
    { id: '3', data: { years: 12 } },
    { id: '4', data: { bio: 'next bio' } },
    { id: '5', data: { bio: 'last bio' } },
  ]);
  expect(rest.at(-1)?.hasNext).toBe(false);
  expect(rest.flatMap(value => (value.completed ?? []).map(entry => entry.id)).sort()).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
  ]);
  expect(events).toEqual(['read first', 'read next', 'read last', 'end']);
  expect(first.data.viewer.friends).toEqual([{ name: 'first' }]);
});

it('keeps streamed selection reuse local to each request and its variables', async () => {
  const document = parse(`
    query Stream($deferred: Boolean!) {
      viewer { friends @stream { name ... @defer(if: $deferred) { bio } } }
    }
  `);
  const friends = [
    { name: 'Ada', bio: 'first' },
    { name: 'Sam', bio: 'second' },
  ];
  const root = { viewer: { friends } };
  const run = async (deferred: boolean) =>
    payloads(
      await executeIncrementally({
        schema,
        document,
        root,
        variables: { deferred },
      }),
    );
  const [deferred, inline] = await Promise.all([run(true), run(false)]);
  const patches = (results: readonly IncrementalPayload[]) =>
    results.flatMap(result => result.incremental ?? []);
  expect(patches(deferred).flatMap(patch => patch.items ?? [])).toEqual([
    { name: 'Ada' },
    { name: 'Sam' },
  ]);
  expect(patches(deferred).flatMap(patch => (patch.data ? [patch.data] : []))).toEqual([
    { bio: 'first' },
    { bio: 'second' },
  ]);
  expect(patches(inline).flatMap(patch => patch.items ?? [])).toEqual(friends);
  expect(patches(inline).flatMap(patch => (patch.data ? [patch.data] : []))).toEqual([]);
});

it('resolves overlapping groups once and honors include, skip and if', async () => {
  const root = { viewer: { name: 'Ada', bio: 'A' }, loose: [1, 2], health: 'healthy' };
  const resolve = vi.fn(() => root.viewer);
  const result = await executeIncrementally({
    schema,
    root,
    variables: { enabled: false },
    resolvers: { 'Query.viewer': resolve },
    document: parse(`
      query($enabled: Boolean!) {
        ... @defer { viewer { bio } }
        viewer { name }
        ... @defer @skip(if: true) { health }
        loose @stream(if: $enabled)
      }
    `),
  });
  expect(result).toEqual({ data: { viewer: { bio: 'A', name: 'Ada' }, loose: [1, 2] } });
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(
    execute({
      schema: ordinarySchema,
      root,
      validate: true,
      document: parse('{ loose @stream }'),
    }),
  ).toEqual({ errors: [{ message: 'Unknown directive @stream.' }] });
  expect(
    await executeIncrementally({
      schema,
      root,
      document: parse('{ loose @stream(initialCount: 2) }'),
    }),
  ).toEqual({ data: { loose: [1, 2] } });
});

it('reuses static overlaps and keeps variable-dependent partitions per request', async () => {
  const document = parse('{ viewer { name ... @defer { name bio } } }');
  for (const name of ['Ada', 'Sam']) {
    const result = await executeIncrementally({
      schema,
      document,
      root: { viewer: { name, bio: 'Bio' } },
    });
    expect(JSON.stringify(result)).toBe(JSON.stringify({ data: { viewer: { name, bio: 'Bio' } } }));
  }

  const dynamic = parse(`query($merge: Boolean!) {
    viewer { name ... @defer { name @include(if: $merge) bio } }
  }`);
  const request = { schema, document: dynamic, root: { viewer: { name: 'Ada', bio: 'Bio' } } };
  expect(await executeIncrementally({ ...request, variables: { merge: true } })).toEqual({
    data: { viewer: { name: 'Ada', bio: 'Bio' } },
  });
  const staged = await payloads(
    await executeIncrementally({ ...request, variables: { merge: false } }),
  );
  expect(staged[0]).toMatchObject({ data: { viewer: { name: 'Ada' } }, hasNext: true });
  expect(staged[1]).toMatchObject({ incremental: [{ data: { bio: 'Bio' } }] });
});

it('puts nullable item errors on patches and non-null failures on completion', async () => {
  const request = {
    schema,
    document: parse('{ loose @stream(initialCount: 1) strict @stream(initialCount: 1) }'),
    root: { loose: [1, fieldFailure('bad loose'), 3], strict: [4, fieldFailure('bad strict'), 6] },
  };
  const values = await payloads(await executeIncrementally(request));
  expect(values[0]).toEqual({
    data: { loose: [1], strict: [4] },
    pending: [
      { id: '0', path: ['loose'] },
      { id: '1', path: ['strict'] },
    ],
    hasNext: true,
  });
  expect(values.slice(1)).toEqual([
    {
      incremental: [
        {
          id: '0',
          subPath: [1],
          items: [null, 3],
          errors: [
            { message: 'bad loose', path: ['loose', 1], extensions: { coordinate: 'Query.loose' } },
          ],
        },
      ],
      completed: [
        { id: '0' },
        {
          id: '1',
          errors: [
            {
              message: 'bad strict',
              path: ['strict', 1],
              extensions: { coordinate: 'Query.strict' },
            },
          ],
        },
      ],
      hasNext: false,
    },
  ]);
});

it('discards deferred groups and closes a stream under a nulled object', async () => {
  const cursor = vi.fn(async () => ({ done: true, value: undefined }));
  const bio = vi.fn();
  const result = await executeIncrementally({
    schema,
    document: parse('{ viewer { friends @stream { name } ... @defer { bio } required } health }'),
    root: {
      viewer: {
        required: null,
        friends: { [Symbol.asyncIterator]: () => ({ next: vi.fn(), return: cursor }) },
      },
      health: 'ok',
    },
    resolvers: { 'Person.bio': bio },
  });
  expect(result).toMatchObject({
    data: { viewer: null, health: 'ok' },
    errors: [{ path: ['viewer', 'required'] }],
  });
  expect(cursor).toHaveBeenCalledTimes(1);
  expect(bio).not.toHaveBeenCalled();
});

it.each(['abort', 'return'])(
  'releases queued reads and retained resolver signals on %s',
  async stop => {
    const controller = new AbortController();
    const started = deferredPromise<void>();
    const blocked = deferredPromise<IteratorResult<number>>();
    const close = vi.fn(async () => ({ done: true, value: undefined }));
    let readSignal!: () => AbortSignal;
    const next = vi.fn(() => {
      started.resolve();
      return blocked.promise;
    });
    const output = stream(
      await executeIncrementally({
        schema,
        document: parse('{ strict @stream }'),
        signal: controller.signal,
        resolvers: {
          'Query.strict': (_parent, _args, _ctx, field) => {
            readSignal = () => field.signal;
            if (stop === 'return') expect(readSignal().aborted).toBe(false);
            return { [Symbol.asyncIterator]: () => ({ next, return: close }) };
          },
        },
      }),
    );
    expect(next).not.toHaveBeenCalled();
    expect((await output.next()).value).toMatchObject({ data: { strict: [] }, hasNext: true });
    expect(next).not.toHaveBeenCalled();
    const payload = output.next();
    const queued = output.next();
    await started.promise;
    if (stop === 'abort') controller.abort('gone');
    else expect(await output.return!()).toEqual({ done: true, value: undefined });
    expect(await payload).toEqual({ done: true, value: undefined });
    expect(await queued).toEqual({ done: true, value: undefined });
    expect(next).toHaveBeenCalledOnce();
    expect(readSignal().aborted).toBe(true);
    if (stop === 'abort') expect(readSignal().reason).toBe('gone');
    expect(close).toHaveBeenCalledTimes(1);
    blocked.resolve({ done: false, value: 1 });
    expect(await output.next()).toEqual({ done: true, value: undefined });
  },
);

it('reports failures before the initial list boundary as ordinary field errors', async () => {
  const close = vi.fn(async () => ({ done: true, value: undefined }));
  const source = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        throw new Error('cannot read feed');
      },
      return: close,
    }),
  };
  expect(
    await executeIncrementally({
      schema,
      document: parse('{ loose @stream(initialCount: 1) }'),
      root: { loose: source },
    }),
  ).toEqual({
    data: { loose: null },
    errors: [
      { message: 'cannot read feed', path: ['loose'], extensions: { coordinate: 'Query.loose' } },
    ],
  });
  expect(close).toHaveBeenCalledTimes(1);
  expect(
    await executeIncrementally({
      schema,
      document: parse('query($count: Int!) { strict @stream(initialCount: $count) }'),
      variables: { count: -1 },
      root: { strict: [1] },
    }),
  ).toEqual({
    data: { strict: null },
    errors: [
      {
        message: 'The @stream initialCount must be non-negative.',
        path: ['strict'],
        extensions: { coordinate: 'Query.strict' },
      },
    ],
  });
});

it('completes a failed deferred group and prunes announced work at its null boundary', async () => {
  const next = vi.fn();
  const close = vi.fn(async () => ({ done: true, value: undefined }));
  const result = await executeIncrementally({
    schema,
    document: parse('{ viewer { friends @stream { name } ... @defer { required } } }'),
    root: {
      viewer: {
        required: null,
        friends: { [Symbol.asyncIterator]: () => ({ next, return: close }) },
      },
    },
  });
  const values = await payloads(result);
  expect(values).toEqual([
    {
      data: { viewer: { friends: [] } },
      hasNext: true,
      pending: [
        { id: '0', path: ['viewer'] },
        { id: '1', path: ['viewer', 'friends'] },
      ],
    },
    {
      completed: [
        {
          id: '0',
          errors: [
            {
              message: 'Cannot return null for non-nullable field Person.required.',
              path: ['viewer', 'required'],
              extensions: { coordinate: 'Person.required' },
            },
          ],
        },
        { id: '1' },
      ],
      hasNext: false,
    },
  ]);
  expect(next).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it.each(['next', 'then', 'second then'])(
  'reports a later iterator %s failure without retracting streamed data',
  async site => {
    const returned = vi.fn(() => ({ done: true, value: undefined }));
    let pulls = 0;
    const source = {
      [Symbol.iterator]: () => ({
        next() {
          if (pulls++ === 0) return { done: false, value: 1 };
          const cause = new Error('source failed after initial item');
          if (site === 'next') throw cause;
          let inspected = false;
          return {
            done: false,
            value: 2,
            get then() {
              if (site === 'then' || inspected) throw cause;
              inspected = true;
              return undefined;
            },
          };
        },
        return: returned,
      }),
    };
    const output = stream(
      await executeIncrementally({
        schema,
        document: parse('{ loose @stream(initialCount: 1) }'),
        root: { loose: source },
      }),
    );
    const initial = (await output.next()).value;
    expect(initial).toEqual({
      data: { loose: [1] },
      pending: [{ id: '0', path: ['loose'] }],
      hasNext: true,
    });
    expect(pulls).toBe(1);
    expect((await output.next()).value).toEqual({
      completed: [
        {
          id: '0',
          errors: [
            {
              message: 'source failed after initial item',
              path: ['loose'],
              extensions: { coordinate: 'Query.loose' },
            },
          ],
        },
      ],
      hasNext: false,
    });
    expect(returned).toHaveBeenCalledTimes(1);
    expect(initial.data).toEqual({ loose: [1] });
  },
);

it.each(['timeout', 'return'])(
  'shares a frozen request’s numeric deadline until %s',
  async stop => {
    vi.useFakeTimers();
    try {
      const next = vi.fn(() => new Promise<never>(() => {}));
      const request = Object.freeze({
        schema,
        document: parse('{ health loose @stream }'),
        root: {
          health: Promise.resolve('ok'),
          loose: { [Symbol.asyncIterator]: () => ({ next }) },
        },
        [operationDeadline]: performance.now() + 1000,
      });
      const output = stream(await executeIncrementally(request));
      expect((await output.next()).value).toMatchObject({ data: { health: 'ok', loose: [] } });
      expect(typeof request[operationDeadline]).toBe('number');
      const patch = output.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(next).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(1);
      if (stop === 'return') {
        await output.return!();
        expect((await patch).done).toBe(true);
      } else {
        await vi.advanceTimersByTimeAsync(1000);
        expect((await patch).value).toMatchObject({
          hasNext: false,
          completed: [{ errors: [{ path: ['loose', 0] }] }],
        });
      }
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([1, 2, 3])('preserves streamed leaf expiry at completion sample %i', async cutoff => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const request = {
      schema,
      document: parse('{ loose @stream }'),
      root: { loose: [7] },
      [operationDeadline]: 10,
    };
    const output = stream(await executeIncrementally(request));
    await output.next();
    let sample = 0;
    // NOTE(@kitten): The read checks the work and cursor before item completion.
    clock.mockImplementation(() => (++sample >= cutoff + 2 ? 10 : 0));
    const { value } = await output.next();
    const timeout = {
      message: 'The GraphQL operation deadline was exceeded.',
      extensions: { code: 'OPERATION_TIMEOUT' },
    };
    expect(value).toEqual({
      hasNext: false,
      completed: [{ id: '0' }],
      incremental: [
        {
          id: '0',
          subPath: [0],
          items: [cutoff === 3 ? 7 : null],
          errors: [cutoff === 3 ? timeout : { ...timeout, path: ['loose', 0] }],
        },
      ],
    });
  } finally {
    clock.mockRestore();
  }
});

it('shares arguments by field plan across items only within one delivery', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('scalar Filter type Query { rows: [Row] } type Row { n(f: Filter): Int }'),
  );
  const document = parse('query($id: Int!) { rows @stream { n(f: { id: $id }) } }');
  const coerceLiteral = vi.fn((_node, variables) => variables.id);
  for (const id of [1, 2]) {
    const result = await executeIncrementally({
      schema,
      document,
      variables: { id },
      root: { rows: [{}, {}] },
      scalars: new Map([['Filter', { coerceLiteral }]]),
      plainResolvers: { 'Row.n': (_, args) => args.f },
    });
    const [, first] = await payloads(result);
    expect(first).toMatchObject({
      incremental: [{ items: [{ n: id }, { n: id }], subPath: [0] }],
      completed: [{ id: '0' }],
      hasNext: false,
    });
  }
  expect(coerceLiteral).toHaveBeenCalledTimes(2);
});

it('reports a streamed coercion failure once at its item path and continues the list', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('scalar Token type Query { tokens: [Token] }'),
  );
  const coerceResult = vi.fn((value: unknown) => {
    if (value === 'bad') throw new Error('bad token');
    return value;
  });
  const result = await executeIncrementally({
    schema,
    document: parse('{ tokens @stream }'),
    root: { tokens: ['bad', 'ok'] },
    scalars: new Map([['Token', { coerceResult }]]),
  });
  const [, first] = await payloads(result);
  expect(first).toMatchObject({
    incremental: [{ items: [null, 'ok'], subPath: [0], errors: [{ path: ['tokens', 0] }] }],
    completed: [{ id: '0' }],
    hasNext: false,
  });
  expect(coerceResult).toHaveBeenCalledTimes(2);
});

it('rejects the pending read and aborts active streams when async publication throws', async () => {
  const bio = deferredPromise<string>();
  const close = vi.fn(async () => ({ done: true, value: undefined }));
  const output = stream(
    await executeIncrementally({
      schema,
      document: parse('{ viewer { name ... @defer { bio } friends @stream { name } } }'),
      root: {
        viewer: {
          name: 'Ada',
          bio: () => bio.promise,
          friends: { [Symbol.asyncIterator]: () => ({ next: vi.fn(), return: close }) },
        },
      },
    }),
  );
  expect((await output.next()).value).toMatchObject({
    data: { viewer: { name: 'Ada', friends: [] } },
    hasNext: true,
  });

  const failure = new Error('publish failed');
  const publish = vi
    .spyOn(IncrementalDelivery.prototype as unknown as { publish(): never }, 'publish')
    .mockImplementationOnce(() => {
      throw failure;
    });
  try {
    const failed = output.next();
    const queued = output.next();
    bio.resolve('ready');
    await expect(failed).rejects.toBe(failure);
    expect(await queued).toEqual({ done: true, value: undefined });
    expect(close).toHaveBeenCalledTimes(1);
    expect(await output.next()).toEqual({ done: true, value: undefined });
  } finally {
    publish.mockRestore();
  }
});

it.each([1, 16, 64, 256])(
  'prunes expired deferred paths in one traversal of %i rows',
  async count => {
    const schema = withIncrementalDirectives(
      buildTestSchema(
        'type Query { rows: [Row] } type Row { id: Int! required: Int! other: Int child: Row }',
      ),
    );
    const rows = Array.from({ length: count }, (_, id) => ({ id, child: { id } }));
    const deadline = new ExecutionDeadline(undefined, Infinity);
    void deadline.signal;
    const request = {
      schema,
      document: parse(
        '{ rows { id ... @defer { required } ... @defer { other } child { id ... @defer { other } } } }',
      ),
      root: { rows },
      [operationDeadline]: deadline,
    };
    const output = stream(await executeIncrementally(request));
    const initial: IncrementalPayload = (await output.next()).value;
    const pending = initial.pending!;
    expect(pending).toHaveLength(count * 3);
    let reads = 0;
    for (const path of new Set(pending.map(entry => entry.path))) {
      for (let i = 0; i < path.length; i++) {
        const value = path[i];
        Object.defineProperty(path, i, {
          get() {
            reads++;
            return value;
          },
        });
      }
    }
    deadline.expire();
    const final = await output.next();
    expect(reads).toBeGreaterThanOrEqual(count * 2);
    expect(reads).toBeLessThanOrEqual(count * 12);
    expect(final.value).toEqual({
      hasNext: false,
      completed: [
        ...rows.map(({ id }) => ({
          id: String(id),
          errors: [
            {
              message: 'The GraphQL operation deadline was exceeded.',
              extensions: { code: 'OPERATION_TIMEOUT' },
              path: ['rows', id, 'required'],
            },
          ],
        })),
        ...Array.from({ length: count * 2 }, (_, i) => ({ id: String(count + i) })),
      ],
    });
    expect(initial.data).toEqual({ rows });
    expect((await output.next()).done).toBe(true);
  },
);

it('closes pending streams once when a deferred deadline invalidates the root', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema('type Query { required: Int! items: [Int] }'),
  );
  const deadline = new ExecutionDeadline(undefined, Infinity);
  void deadline.signal;
  const next = vi.fn(() => ({ value: 1, done: false }));
  const close = vi.fn(() => ({ done: true }));
  const request = {
    schema,
    document: parse('{ ... @defer { required } items @stream }'),
    root: { items: { [Symbol.iterator]: () => ({ next, return: close }) } },
    [operationDeadline]: deadline,
  };
  const output = stream(await executeIncrementally(request));
  expect((await output.next()).value.pending).toEqual([
    { id: '0', path: [] },
    { id: '1', path: ['items'] },
  ]);
  deadline.expire();
  expect((await output.next()).value).toMatchObject({
    hasNext: false,
    completed: [{ id: '0', errors: [{ path: ['required'] }] }, { id: '1' }],
  });
  expect(next).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it('batches large synchronous streams in bounded chunks and attaches completed on the final chunk', async () => {
  const values = Array.from({ length: 150 }, (_, index) => index);
  const result = await executeIncrementally({
    schema,
    document: parse('{ loose @stream(initialCount: 10) }'),
    root: { loose: values },
  });
  const [initial, ...rest] = await payloads(result);
  expect(initial).toEqual({
    data: { loose: values.slice(0, 10) },
    pending: [{ id: '0', path: ['loose'] }],
    hasNext: true,
  });
  expect(rest).toEqual([
    {
      incremental: [{ id: '0', subPath: [10], items: values.slice(10, 74) }],
      hasNext: true,
    },
    {
      incremental: [{ id: '0', subPath: [74], items: values.slice(74, 138) }],
      hasNext: true,
    },
    {
      incremental: [{ id: '0', subPath: [138], items: values.slice(138, 150) }],
      completed: [{ id: '0' }],
      hasNext: false,
    },
  ]);
});

it('preserves valid prefix items when a later item fails non-null or throws mid-batch', async () => {
  const nonNullResult = await executeIncrementally({
    schema,
    document: parse('{ strict @stream(initialCount: 1) }'),
    root: { strict: [1, 2, 3, fieldFailure('boom'), 5] },
  });
  const [, nonNullPatch] = await payloads(nonNullResult);
  expect(nonNullPatch).toEqual({
    incremental: [{ id: '0', subPath: [1], items: [2, 3] }],
    completed: [
      {
        id: '0',
        errors: [
          { message: 'boom', path: ['strict', 3], extensions: { coordinate: 'Query.strict' } },
        ],
      },
    ],
    hasNext: false,
  });

  let index = 0;
  const throwingSource = {
    [Symbol.iterator]() {
      return {
        next() {
          if (index === 3) throw new Error('iterator boom');
          return { done: false, value: { name: 'n' + index++ } };
        },
      };
    },
  };
  const sourceResult = await executeIncrementally({
    schema,
    document: parse('{ viewer { friends @stream(initialCount: 1) { name } } }'),
    root: { viewer: { friends: throwingSource } },
  });
  const [sourceInitial, sourcePatch] = await payloads(sourceResult);
  expect(sourceInitial).toMatchObject({ data: { viewer: { friends: [{ name: 'n0' }] } } });
  expect(sourcePatch).toEqual({
    incremental: [{ id: '0', subPath: [1], items: [{ name: 'n1' }, { name: 'n2' }] }],
    completed: [
      {
        id: '0',
        errors: [
          {
            message: 'iterator boom',
            path: ['viewer', 'friends'],
            extensions: { coordinate: 'Person.friends' },
          },
        ],
      },
    ],
    hasNext: false,
  });
});

it('runs sibling @defer stages concurrently while keeping loader caches isolated per stage', async () => {
  const first = deferredPromise<string>();
  const second = deferredPromise<number>();
  const started: string[] = [];
  const batch = vi.fn((keys: readonly string[]) => keys.map(key => key + '!'));
  const loader = createLoader({ batch });

  const output = stream(
    await executeIncrementally({
      schema,
      document: parse(
        '{ viewer { name ... @defer(label: "A") { bio } ... @defer(label: "B") { years } } }',
      ),
      root: { viewer: { name: 'Ada' } },
      resolvers: {
        'Person.bio': async () => {
          started.push('bio');
          await first.promise;
          return loader.load('same');
        },
        'Person.years': async () => {
          started.push('years');
          await second.promise;
          return 42;
        },
      },
    }),
  );

  expect((await output.next()).value).toMatchObject({
    data: { viewer: { name: 'Ada' } },
    pending: [
      { id: '0', label: 'A', path: ['viewer'] },
      { id: '1', label: 'B', path: ['viewer'] },
    ],
    hasNext: true,
  });
  expect(started).toEqual([]);

  const nextPayload = output.next();
  await Promise.resolve();
  await Promise.resolve();
  expect(started).toEqual(['bio', 'years']);

  // Second settles before first; delivered immediately without waiting for first.
  second.resolve(42);
  expect((await nextPayload).value).toEqual({
    incremental: [{ id: '1', data: { years: 42 } }],
    completed: [{ id: '1' }],
    hasNext: true,
  });

  first.resolve('ready');
  expect((await output.next()).value).toEqual({
    incremental: [{ id: '0', data: { bio: 'same!' } }],
    completed: [{ id: '0' }],
    hasNext: false,
  });
  expect(batch).toHaveBeenCalledTimes(1);

  // Two sibling @defer stages requesting the same loader key get separate Engine caches.
  const sharedBatch = vi.fn((keys: readonly string[]) => keys.map(key => key + '-v'));
  const sharedLoader = createLoader({ batch: sharedBatch });
  const isolated = await executeIncrementally({
    schema,
    document: parse(
      '{ viewer { name ... @defer { bio } ... @defer { name2: bio } } }',
    ),
    root: { viewer: { name: 'Ada' } },
    plainResolvers: { 'Person.bio': () => sharedLoader.load('k') },
  });
  const isolatedPayloads = await payloads(isolated);
  expect(isolatedPayloads).toHaveLength(2);
  expect(sharedBatch).toHaveBeenCalledTimes(2);
});

it('dynamically inlines over-budget @defer and bounded @stream branches while preserving error boundaries', async () => {
  const friends = Array.from({ length: 10 }, (_, years) => ({
    years,
    name: 'f' + years,
    bio: 'bio' + years,
    required: years,
  }));
  const document = parse('{ viewer { friends { name ... @defer { bio } } } }');

  // maxPending: 0 inlines everything into a single ordinary ExecutionResult.
  const allInline = await executeIncrementally(
    { schema, document, root: { viewer: { friends } } },
    { maxPending: 0 },
  );
  expect(allInline).toEqual({
    data: { viewer: { friends: friends.map(({ name, bio }) => ({ name, bio })) } },
  });

  // maxPending: 3 defers first 3 rows and inlines the remaining 7.
  const capped = await payloads(
    await executeIncrementally(
      { schema, document, root: { viewer: { friends } } },
      { maxPending: 3 },
    ),
  );
  expect(capped[0]).toEqual({
    data: {
      viewer: {
        friends: friends.map(({ name, bio }, index) => (index < 3 ? { name } : { name, bio })),
      },
    },
    pending: [
      { id: '0', path: ['viewer', 'friends', 0] },
      { id: '1', path: ['viewer', 'friends', 1] },
      { id: '2', path: ['viewer', 'friends', 2] },
    ],
    hasNext: true,
  });
  expect(capped[1]).toEqual({
    incremental: [
      { id: '0', data: { bio: 'bio0' } },
      { id: '1', data: { bio: 'bio1' } },
      { id: '2', data: { bio: 'bio2' } },
    ],
    completed: [{ id: '0' }, { id: '1' }, { id: '2' }],
    hasNext: false,
  });

  // Non-null error inside an inlined @defer bubbles cleanly to the enclosing boundary.
  const brokenInline = await executeIncrementally(
    {
      schema,
      document: parse('{ viewer { name ... @defer { required } } }'),
      root: { viewer: { name: 'Ada', required: null } },
    },
    { maxPending: 0 },
  );
  expect(brokenInline).toMatchObject({
    data: { viewer: null },
    errors: [{ path: ['viewer', 'required'] }],
  });

  // Bounded array @stream inlines cleanly when maxPending is 0.
  const inlineStream = await executeIncrementally(
    {
      schema,
      document: parse('{ loose @stream(initialCount: 1) }'),
      root: { loose: [1, 2, 3] },
    },
    { maxPending: 0 },
  );
  expect(inlineStream).toEqual({ data: { loose: [1, 2, 3] } });

  // Unbounded non-array @stream over maxPending reports an error without hanging.
  const infinite = {
    [Symbol.iterator]: () => ({ next: () => ({ done: false, value: 1 }) }),
  };
  const rejectedStream = await executeIncrementally(
    {
      schema,
      document: parse('{ loose @stream(initialCount: 0) }'),
      root: { loose: infinite },
    },
    { maxPending: 0 },
  );
  expect(rejectedStream).toMatchObject({
    data: { loose: null },
    errors: [
      {
        path: ['loose'],
        extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
      },
    ],
  });

  expect(() =>
    executeIncrementally({ schema, document, root: { viewer: { friends } } }, { maxPending: -1 }),
  ).toThrow(RangeError);
  expect(() =>
    executeIncrementally(
      { schema, document, root: { viewer: { friends } } },
      { flushWindowMs: -1 },
    ),
  ).toThrow(RangeError);
  expect(() =>
    executeIncrementally(
      { schema, document, root: { viewer: { friends } } },
      { flushWindowMs: Infinity },
    ),
  ).toThrow(RangeError);
});

it('coalesces between-pulls completions across ticks for both @defer and @stream', async () => {
  // @defer between-pulls accumulation: three sibling defers settle while consumer is busy.
  const d0 = deferredPromise<string>();
  const d1 = deferredPromise<string>();
  const d2 = deferredPromise<number>();
  const deferOut = stream(
    await executeIncrementally({
      schema,
      document: parse(
        '{ viewer { ... @defer(label: "A") { name } ... @defer(label: "B") { bio } ... @defer(label: "C") { years } } }',
      ),
      root: { viewer: {} },
      resolvers: {
        'Person.name': () => d0.promise,
        'Person.bio': () => d1.promise,
        'Person.years': () => d2.promise,
      },
    }),
  );
  expect((await deferOut.next()).value).toMatchObject({ hasNext: true });
  const firstRead = deferOut.next();
  d0.resolve('Ada');
  expect((await firstRead).value).toEqual({
    incremental: [{ id: '0', data: { name: 'Ada' } }],
    completed: [{ id: '0' }],
    hasNext: true,
  });
  // Consumer pauses across multiple ticks while B and C settle.
  d1.resolve('Bio');
  await new Promise(resolve => setTimeout(resolve, 5));
  d2.resolve(99);
  await new Promise(resolve => setTimeout(resolve, 5));
  // Next pull receives both B and C coalesced into one payload.
  expect((await deferOut.next()).value).toEqual({
    incremental: [
      { id: '1', data: { bio: 'Bio' } },
      { id: '2', data: { years: 99 } },
    ],
    completed: [{ id: '1' }, { id: '2' }],
    hasNext: false,
  });

  // @stream between-pulls accumulation via lookahead buffering.
  async function* asyncNumbers() {
    yield 1;
    yield 2;
    await new Promise(resolve => setTimeout(resolve, 2));
    yield 3;
    await new Promise(resolve => setTimeout(resolve, 2));
    yield 4;
  }
  const streamOut = stream(
    await executeIncrementally({
      schema,
      document: parse('{ loose @stream(initialCount: 1) }'),
      root: { loose: asyncNumbers() },
    }),
  );
  expect((await streamOut.next()).value).toMatchObject({
    data: { loose: [1] },
    hasNext: true,
  });
  expect((await streamOut.next()).value).toEqual({
    incremental: [{ id: '0', subPath: [1], items: [2] }],
    hasNext: true,
  });
  // Simulate slow consumer / socket write backpressure across ticks.
  await new Promise(resolve => setTimeout(resolve, 20));
  expect((await streamOut.next()).value).toEqual({
    incremental: [{ id: '0', subPath: [2], items: [3, 4] }],
    completed: [{ id: '0' }],
    hasNext: false,
  });
});

it('coalesces staggered async @defer and @stream completions with flushWindowMs and flushes immediately when done or cancelled', async () => {
  vi.useFakeTimers();
  try {
    // 1. Staggered @defer branches merge inside flushWindowMs and flush immediately once all settle.
    const a = deferredPromise<string>();
    const b = deferredPromise<number>();
    const deferOut = stream(
      await executeIncrementally(
        {
          schema,
          document: parse('{ viewer { name ... @defer { bio } ... @defer { years } } }'),
          root: { viewer: { name: 'Ada' } },
          resolvers: {
            'Person.bio': () => a.promise,
            'Person.years': () => b.promise,
          },
        },
        { flushWindowMs: 50 },
      ),
    );
    await deferOut.next();
    const pendingPayload = deferOut.next();
    await vi.advanceTimersByTimeAsync(0);
    a.resolve('Bio');
    await vi.advanceTimersByTimeAsync(0);
    // Timer armed because B is still in flight.
    expect(vi.getTimerCount()).toBe(1);
    // B settles at 10ms (< 50ms window): flushes IMMEDIATELY and clears timer.
    await vi.advanceTimersByTimeAsync(10);
    b.resolve(7);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    expect((await pendingPayload).value).toEqual({
      incremental: [
        { id: '0', data: { bio: 'Bio' } },
        { id: '1', data: { years: 7 } },
      ],
      completed: [{ id: '0' }, { id: '1' }],
      hasNext: false,
    });

    // 2. Single slow @defer flushes immediately with zero flush-window timer wait.
    const single = deferredPromise<string>();
    const singleOut = stream(
      await executeIncrementally(
        {
          schema,
          document: parse('{ viewer { name ... @defer { bio } } }'),
          root: { viewer: { name: 'Ada' } },
          resolvers: { 'Person.bio': () => single.promise },
        },
        { flushWindowMs: 50 },
      ),
    );
    await singleOut.next();
    const singleRead = singleOut.next();
    await vi.advanceTimersByTimeAsync(0);
    single.resolve('Only');
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(0);
    expect((await singleRead).value).toEqual({
      incremental: [{ id: '0', data: { bio: 'Only' } }],
      completed: [{ id: '0' }],
      hasNext: false,
    });

    // 3. Staggered async @stream items merge into one multi-item patch inside flushWindowMs.
    const item1 = deferredPromise<IteratorResult<number>>();
    const item2 = deferredPromise<IteratorResult<number>>();
    const item3 = deferredPromise<IteratorResult<number>>();
    let reads = 0;
    const streamOut = stream(
      await executeIncrementally(
        {
          schema,
          document: parse('{ loose @stream(initialCount: 0) }'),
          root: {
            loose: {
              [Symbol.asyncIterator]: () => ({
                next() {
                  reads++;
                  if (reads === 1) return item1.promise;
                  if (reads === 2) return item2.promise;
                  return item3.promise;
                },
              }),
            },
          },
        },
        { flushWindowMs: 25 },
      ),
    );
    await streamOut.next();
    const streamRead = streamOut.next();
    await vi.advanceTimersByTimeAsync(0);
    item1.resolve({ done: false, value: 10 });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    item2.resolve({ done: false, value: 20 });
    await vi.advanceTimersByTimeAsync(25);
    expect(vi.getTimerCount()).toBe(0);
    expect((await streamRead).value).toEqual({
      incremental: [{ id: '0', subPath: [0], items: [10, 20] }],
      hasNext: true,
    });
    const finalRead = streamOut.next();
    item3.resolve({ done: true, value: undefined });
    expect((await finalRead).value).toEqual({
      completed: [{ id: '0' }],
      hasNext: false,
    });

    // 4. Cancellation during an open flush window cancels timer immediately without dangling handles.
    const c1 = deferredPromise<string>();
    const c2 = deferredPromise<number>();
    const cancelOut = stream(
      await executeIncrementally(
        {
          schema,
          document: parse('{ viewer { name ... @defer { bio } ... @defer { years } } }'),
          root: { viewer: { name: 'Ada' } },
          resolvers: {
            'Person.bio': () => c1.promise,
            'Person.years': () => c2.promise,
          },
        },
        { flushWindowMs: 100 },
      ),
    );
    await cancelOut.next();
    const cancelledRead = cancelOut.next();
    await vi.advanceTimersByTimeAsync(0);
    c1.resolve('Done');
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    expect(await cancelOut.return!()).toEqual({ done: true, value: undefined });
    expect(vi.getTimerCount()).toBe(0);
    expect(await cancelledRead).toEqual({ done: true, value: undefined });
  } finally {
    vi.useRealTimers();
  }
});

it('coalesces staggered completions across a host turn with flushWindowMs: 0', async () => {
  const deferOut = stream(
    await executeIncrementally(
      {
        schema,
        document: parse('{ viewer { name ... @defer { bio } ... @defer { years } } }'),
        root: { viewer: { name: 'Ada' } },
        resolvers: {
          'Person.bio': () => Promise.resolve('Bio'),
          'Person.years': () => new Promise<number>(resolve => setImmediate(() => resolve(5))),
        },
      },
      { flushWindowMs: 0 },
    ),
  );
  await deferOut.next();
  expect((await deferOut.next()).value).toEqual({
    incremental: [
      { id: '0', data: { bio: 'Bio' } },
      { id: '1', data: { years: 5 } },
    ],
    completed: [{ id: '0' }, { id: '1' }],
    hasNext: false,
  });
});
