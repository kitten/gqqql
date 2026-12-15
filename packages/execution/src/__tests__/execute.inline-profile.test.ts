import { Kind } from '@gqqql/ast';
import { expect, it, vi } from 'vitest';
import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createLoader, execute, executeIncrementally, subscribe } from '../index';
import { executeValidated } from '../internal';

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
  expect(await execute({ schema: enabled, document, root: { values } }))
    .toEqual({ data: { values: [1, 2] } });
  expect(await executeIncrementally({ schema: enabled, document, root: { values } }, { inline: true }))
    .toEqual({ data: { values: [1, 2] } });
  expect(await execute({ schema: ordinary, document, root: { values } }))
    .toMatchObject({ data: null, errors: [{ path: ['values'], message: 'A list field must return an iterable.' }] });
});

it('ordinary execution inlines annotated incremental fields into one result', async () => {
  expect(await execute({
    schema: enabled,
    document: parse('{ viewer { id ... @defer { values @stream(initialCount: 0) } } }'),
    root: { viewer: { id: 7, values } },
  })).toEqual({ data: { viewer: { id: 7, values: [1, 2] } } });
});

it('subscription events complete async-only lists independently under the enabled profile', async () => {
  const closed = vi.fn();
  async function* events() {
    try {
      yield { values: values() };
      yield { values: values() };
    } finally { closed(); }
  }
  const result = await subscribe({
    schema: enabled, document: parse('subscription { values }'),
    subscribeResolvers: { 'Subscription.values': () => events() },
  });
  expect('next' in result).toBe(true);
  if (!('next' in result)) return;
  expect(await result.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  expect(await result.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  expect(await result.next()).toEqual({ done: true, value: undefined });
  expect(closed).toHaveBeenCalledOnce();
});

it('keeps async list failures in their event and closes the failed iterator once', async () => {
  const closed = vi.fn();
  async function* broken() {
    try { yield 1; throw new Error('list failed'); } finally { closed(); }
  }
  async function* events() { yield { values: broken() }; yield { values: values() }; }
  const result = await subscribe({
    schema: enabled, document: parse('subscription { values }'),
    subscribeResolvers: { 'Subscription.values': () => events() },
  });
  if (!('next' in result)) throw new Error('Expected subscription stream');
  expect(await result.next()).toMatchObject({ done: false, value: {
    data: null, errors: [{ message: 'list failed', path: ['values'] }],
  } });
  expect(await result.next()).toEqual({ done: false, value: { data: { values: [1, 2] } } });
  await result.return!();
  expect(closed).toHaveBeenCalledOnce();
});

it('closes an event async list when the subscription is stopped during its pending read', async () => {
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  let settle!: (value: IteratorResult<number>) => void;
  const closed = vi.fn(() => ({ done: true as const, value: undefined }));
  const list = {
    [Symbol.asyncIterator]() { return this; },
    next() { start(); return new Promise<IteratorResult<number>>(resolve => { settle = resolve; }); },
    return: closed,
  };
  async function* events() { yield { values: list }; }
  const result = await subscribe({
    schema: enabled, document: parse('subscription { values }'),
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
    expect(await execute({ schema: ordinary, document, root: { values: [1, 2] } }))
      .toEqual({ data: { values: [1, 2] } });
    expect(await execute({ schema: enabled, document, root: { values } }))
      .toEqual({ data: { values: [1, 2] } });
  }
  const activeOnly = parse('{ values }');
  for (let call = 0; call < 4; call++) {
    expect(await execute({ schema: enabled, document: activeOnly, root: { values }, validate: true }))
      .toEqual({ data: { values: [1, 2] } });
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
    expect(await executeValidated({ schema: enabled, document, root: { values } }, reuse, selected))
      .toEqual({ data: { values: [1, 2] } });
  }
});

it('keeps synchronous loader-backed inline lists synchronous under the enabled profile', () => {
  const batch = vi.fn((keys: readonly number[]) => keys);
  const loader = createLoader({ batch });
  const result = execute({ schema: enabled, document: parse('{ values }'),
    root: { values: [loader.load(1), loader.load(2)] } });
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
    expect(await executeIncrementally({ ...request, validate: false }, { inline })).toEqual(unchecked);
  }
  for (const validate of [null, 0, '', NaN]) {
    expect(await execute({ ...request, validate: validate as unknown as boolean })).toEqual(checked);
  }
});
