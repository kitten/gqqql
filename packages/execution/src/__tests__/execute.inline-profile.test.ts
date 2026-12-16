import { Kind } from '@gqqql/ast';
import { expect, it, vi } from 'vitest';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createLoader, execute, executeIncrementally, subscribe } from '../index';
import { executeValidated } from '../internal';
import { findOperationRecipe } from '../operation-recipe';

const ordinary = buildTestSchema(`
  type Query { values: [Int!]!, viewer: Viewer }
  type Viewer { id: Int!, values: [Int!]! }
  type Subscription { values: [Int!]! }
`);
const enabled = withIncrementalDirectives(ordinary);

async function* values() {
  yield 1;
  yield 2;
}

it('ordinary execution completes async-only lists only under the incremental profile', async () => {
  const document = parse('{ values }');
  expect(await execute({ schema: enabled, document, root: { values } })).toEqual({
    data: { values: [1, 2] },
  });
  expect(
    await executeIncrementally({ schema: enabled, document, root: { values } }, { inline: true }),
  ).toEqual({ data: { values: [1, 2] } });
  expect(await execute({ schema: ordinary, document, root: { values } })).toMatchObject({
    data: null,
    errors: [{ path: ['values'], message: 'A list field must return an iterable.' }],
  });
});

it('ordinary execution inlines annotated incremental fields into one result', async () => {
  expect(
    await execute({
      schema: enabled,
      document: parse('{ viewer { id ... @defer { values @stream(initialCount: 0) } } }'),
      root: { viewer: { id: 7, values } },
    }),
  ).toEqual({ data: { viewer: { id: 7, values: [1, 2] } } });
});

it('subscription events complete async-only lists independently under the enabled profile', async () => {
  const closed = vi.fn();
  async function* events() {
    try {
      yield { values: values() };
      yield { values: values() };
    } finally {
      closed();
    }
  }
  const result = await subscribe({
    schema: enabled,
    document: parse('subscription { values }'),
    subscribeResolvers: { 'Subscription.values': () => events() },
  });
  expect('next' in result).toBe(true);
  if (!('next' in result)) return;
  expect(await result.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  expect(await result.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  expect(await result.next()).toEqual({ done: true, value: undefined });
  expect(closed).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'contains inspection errors from iterator pulls (rejected: %s)',
  async rejected => {
    const schema = withIncrementalDirectives(
      buildTestSchema('type Query { items: [Int] sibling: Int }'),
    );
    const cause = {
      get message(): never {
        throw new Error('message failed');
      },
    };
    const closed = vi.fn(() => ({ done: true, value: undefined }));
    const items = {
      [Symbol.asyncIterator]() {
        return this;
      },
      next() {
        if (rejected) return Promise.reject(cause);
        throw cause;
      },
      return: closed,
    };
    expect(
      await execute({ schema, document: parse('{ items sibling }'), root: { items, sibling: 2 } }),
    ).toEqual({
      data: { items: null, sibling: 2 },
      errors: [
        { message: 'message failed', path: ['items'], extensions: { coordinate: 'Query.items' } },
      ],
    });
    expect(closed).toHaveBeenCalledOnce();
  },
);

it('keeps async list failures in their event and closes the failed iterator once', async () => {
  const closed = vi.fn();
  async function* broken() {
    try {
      yield 1;
      throw new Error('list failed');
    } finally {
      closed();
    }
  }
  async function* events() {
    yield { values: broken() };
    yield { values: values() };
  }
  const result = await subscribe({
    schema: enabled,
    document: parse('subscription { values }'),
    subscribeResolvers: { 'Subscription.values': () => events() },
  });
  if (!('next' in result)) throw new Error('Expected subscription stream');
  expect(await result.next()).toMatchObject({
    done: false,
    value: {
      data: null,
      errors: [{ message: 'list failed', path: ['values'] }],
    },
  });
  expect(await result.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  await result.return!();
  expect(closed).toHaveBeenCalledOnce();
});

it('closes an event async list when the subscription is stopped during its pending read', async () => {
  let start!: () => void;
  const started = new Promise<void>(resolve => {
    start = resolve;
  });
  let settle!: (value: IteratorResult<number>) => void;
  const closed = vi.fn(() => ({ done: true as const, value: undefined }));
  const list = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      start();
      return new Promise<IteratorResult<number>>(resolve => {
        settle = resolve;
      });
    },
    return: closed,
  };
  async function* events() {
    yield { values: list };
  }
  const result = await subscribe({
    schema: enabled,
    document: parse('subscription { values }'),
    subscribeResolvers: { 'Subscription.values': () => events() },
  });
  if (!('next' in result)) throw new Error('Expected subscription stream');
  const read = result.next();
  await started;
  await result.return!();
  settle({ done: false, value: 9 });
  expect(await read).toEqual({ done: true, value: undefined });
  expect(closed).toHaveBeenCalledOnce();
});

it('keeps enabled-profile async completion on warm and mismatched schema recipe paths', async () => {
  const document = parse('{ values }');
  for (let call = 0; call < 4; call++) {
    expect(await execute({ schema: ordinary, document, root: { values: [1, 2] } })).toEqual({
      data: { values: [1, 2] },
    });
    expect(await execute({ schema: enabled, document, root: { values } })).toEqual({
      data: { values: [1, 2] },
    });
  }
  const activeOnly = parse('{ values }');
  for (let call = 0; call < 4; call++) {
    expect(
      await execute({ schema: enabled, document: activeOnly, root: { values }, validate: true }),
    ).toEqual({ data: { values: [1, 2] } });
  }
});

it.each([
  'query First { viewer { id } } query Second { values }',
  'query Same { viewer { id } } query Same { values }',
  'query First { viewer { id } } { values }',
])('preserves operation identity for internal inline completion of %s', async source => {
  const document = parse(source);
  const selected = document.definitions[1];
  if (selected.kind !== Kind.Operation) throw new Error('Expected operation');
  for (const reuse of [false, true, true, true]) {
    expect(
      await executeValidated({ schema: enabled, document, root: { values } }, reuse, selected),
    ).toEqual({ data: { values: [1, 2] } });
  }
});

it('keeps synchronous loader-backed inline lists synchronous under the enabled profile', () => {
  const batch = vi.fn((keys: readonly number[]) => keys);
  const loader = createLoader({ batch });
  const result = execute({
    schema: enabled,
    document: parse('{ values }'),
    root: { values: [loader.load(1), loader.load(2)] },
  });
  expect(result).not.toHaveProperty('then');
  expect(result).toEqual({ data: { values: [1, 2] } });
  expect(batch).toHaveBeenCalledExactlyOnceWith([1, 2], undefined, expect.any(AbortSignal));
});

it('keeps the validation defaults of ordinary and explicit incremental execution distinct', async () => {
  const request = { schema: enabled, document: parse('{ values unknown }'), root: { values: [1] } };
  const unchecked = { data: { values: [1] } };
  const checked = await execute({ ...request, validate: true });
  expect(checked).not.toHaveProperty('data');
  expect(checked.errors).toHaveLength(1);
  expect(await execute(request)).toEqual(unchecked);
  for (const inline of [false, true]) {
    expect(await executeIncrementally(request, { inline })).toEqual(checked);
    expect(await executeIncrementally({ ...request, validate: false }, { inline })).toEqual(
      unchecked,
    );
  }
  for (const validate of [null, 0, '', NaN]) {
    expect(await execute({ ...request, validate: validate as unknown as boolean })).toEqual(
      checked,
    );
  }
});

it('prefers the async iterator of dual lists even inside a warm projection', async () => {
  const dual = new Proxy([9], {
    get(target, key) {
      return key === Symbol.asyncIterator ? values : Reflect.get(target, key);
    },
  });
  const root = { values: dual, viewer: { values: dual } };
  for (const schema of [ordinary, enabled]) {
    const expected = schema === enabled ? [1, 2] : [9];
    for (const [query, data] of [
      ['{ values }', { values: expected }],
      ['{ viewer { values } }', { viewer: { values: expected } }],
    ] as const) {
      const document = parse(query);
      for (let i = 0; i < 5; i++)
        expect(await execute({ schema, document, root })).toEqual({ data });
    }
  }
});

it.each([execute, executeIncrementally])(
  'closes a suspended list and its resolver signal on abort after %s recipe admission',
  async run => {
    const document = parse('{ values }');
    for (let i = 0; i < 2; i++) {
      expect(await run({ schema: enabled, document, root: { values } })).toEqual({
        data: { values: [1, 2] },
      });
    }
    expect(findOperationRecipe(document, enabled, null)?.operation).toBe(document.definitions[0]);
    const controller = new AbortController();
    let signal!: AbortSignal;
    const closed = vi.fn(() => signal.reason);
    const result = run({
      schema: enabled,
      document,
      signal: controller.signal,
      resolvers: {
        'Query.values': (_, __, ___, field) => {
          signal = field.signal;
          return {
            [Symbol.asyncIterator]() {
              return { next: () => new Promise(() => {}), return: closed };
            },
          };
        },
      },
    });
    expect(signal.aborted).toBe(false);
    controller.abort('gone');
    expect(closed).toHaveReturnedWith('gone');
    expect(await result).toEqual({ data: null, errors: [{ message: 'Execution was aborted.' }] });
    expect(signal.reason).toBe('gone');
    expect(closed).toHaveBeenCalledOnce();
  },
);

it('closes pending lists at the nullable ancestor while keeping sibling data', async () => {
  const document = parse('{ values viewer { values id } }');
  const closed = vi.fn();
  const viewer = {
    values: {
      [Symbol.asyncIterator]() {
        return { next: () => new Promise(() => {}), return: closed };
      },
    },
    id: null,
  };
  for (let i = 0; i < 5; i++) {
    expect(await execute({ schema: enabled, document, root: { values, viewer } })).toMatchObject({
      data: { values: [1, 2], viewer: null },
      errors: [{ path: ['viewer', 'id'] }],
    });
    expect(closed).toHaveBeenCalledTimes(i + 1);
  }
});

it('keeps delivery directives in fragments active across repeated inline and staged calls', async () => {
  const parsed = parse(
    '{ viewer { id ...More @defer } } fragment More on Viewer { values @stream(initialCount: 1) }',
  );
  for (const [document, admits] of [
    [parsed, true],
    [{ ...parsed }, false],
  ] as const) {
    const request = { schema: enabled, document, root: { viewer: { id: 7, values } } };
    for (let i = 0; i < 3; i++) {
      expect(await execute(request)).toEqual({ data: { viewer: { id: 7, values: [1, 2] } } });
      const result = await executeIncrementally(request);
      if (admits) expect(findOperationRecipe(document, enabled, null)).toBeTruthy();
      else expect(findOperationRecipe(document, enabled, null)).toBeFalsy();
      if (!('next' in result)) throw new Error('Expected staged delivery');
      const payloads = [];
      for await (const payload of result) payloads.push(payload);
      expect(payloads).toEqual([
        { data: { viewer: { id: 7 } }, pending: [{ id: '0', path: ['viewer'] }], hasNext: true },
        {
          incremental: [{ id: '0', data: { values: [1] } }],
          completed: [{ id: '0' }],
          pending: [{ id: '1', path: ['viewer', 'values'] }],
          hasNext: true,
        },
        { incremental: [{ id: '1', subPath: [1], items: [2] }], hasNext: true },
        { completed: [{ id: '1' }], hasNext: false },
      ]);
    }
  }
});

it('keeps variable @defer and @stream directives live across repeated incremental recipe hits', async () => {
  const document = parse(`query($deferOn: Boolean!, $streamOn: Boolean!, $count: Int!) {
    viewer { id ... @defer(if: $deferOn) { values @stream(if: $streamOn, initialCount: $count) } }
  }`);
  const root = { viewer: { id: 7, values } };
  for (const variables of [
    { deferOn: true, streamOn: true, count: 1 },
    { deferOn: false, streamOn: false, count: 0 },
    { deferOn: true, streamOn: false, count: 0 },
    { deferOn: true, streamOn: true, count: 0 },
  ]) {
    const result = await executeIncrementally({ schema: enabled, document, root, variables });
    if (!variables.deferOn && !variables.streamOn) {
      expect(result).toEqual({ data: { viewer: { id: 7, values: [1, 2] } } });
      continue;
    }
    if (!('next' in result)) throw new Error('Expected staged delivery');
    const payloads = [];
    for await (const payload of result) payloads.push(payload);
    if (!variables.streamOn) {
      expect(payloads).toEqual([
        { data: { viewer: { id: 7 } }, pending: [{ id: '0', path: ['viewer'] }], hasNext: true },
        {
          incremental: [{ id: '0', data: { values: [1, 2] } }],
          completed: [{ id: '0' }],
          hasNext: false,
        },
      ]);
    } else if (variables.count === 1) {
      expect(payloads).toEqual([
        { data: { viewer: { id: 7 } }, pending: [{ id: '0', path: ['viewer'] }], hasNext: true },
        {
          incremental: [{ id: '0', data: { values: [1] } }],
          completed: [{ id: '0' }],
          pending: [{ id: '1', path: ['viewer', 'values'] }],
          hasNext: true,
        },
        { incremental: [{ id: '1', subPath: [1], items: [2] }], hasNext: true },
        { completed: [{ id: '1' }], hasNext: false },
      ]);
    } else {
      expect(payloads).toEqual([
        { data: { viewer: { id: 7 } }, pending: [{ id: '0', path: ['viewer'] }], hasNext: true },
        {
          incremental: [{ id: '0', data: { values: [] } }],
          completed: [{ id: '0' }],
          pending: [{ id: '1', path: ['viewer', 'values'] }],
          hasNext: true,
        },
        { incremental: [{ id: '1', subPath: [0], items: [1] }], hasNext: true },
        { incremental: [{ id: '1', subPath: [1], items: [2] }], hasNext: true },
        { completed: [{ id: '1' }], hasNext: false },
      ]);
    }
  }
});

it('applies nested delivery directives inline to each subscription event', async () => {
  const schema = withIncrementalDirectives(
    buildTestSchema(`
    type Query { ok: Boolean }
    type Subscription { viewer: Viewer }
    type Viewer { id: Int! values: [Int!] }
  `),
  );
  const document = parse(`subscription Watch($enabled: Boolean!) {
    viewer { id ... @defer(if: $enabled) { values @stream(if: $enabled, initialCount: -1) } }
  }`);
  async function* events() {
    for (const id of [1, 2]) yield { viewer: { id, values } };
  }
  for (const enabled of [false, true]) {
    const result = await subscribe({
      schema,
      document,
      validate: true,
      variables: { enabled },
      subscribeResolvers: { 'Subscription.viewer': events },
    });
    if (!('next' in result)) throw new Error(JSON.stringify(result));
    for (const id of [1, 2]) {
      const value = enabled
        ? {
            data: { viewer: { id, values: null } },
            errors: [
              {
                message: 'The @stream initialCount must be non-negative.',
                path: ['viewer', 'values'],
                extensions: { coordinate: 'Viewer.values' },
              },
            ],
          }
        : { data: { viewer: { id, values: [1, 2] } } };
      expect(await result.next()).toEqual({ done: false, value });
    }
    expect((await result.next()).done).toBe(true);
  }
});
