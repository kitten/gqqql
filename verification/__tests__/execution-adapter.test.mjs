import { expect, it } from 'vitest';
import { answer } from '../adapter.mjs';
import { executionActor, executionSchema } from '../execution-adapter.mjs';

it('records source arguments separately from the aliased event field', async () => {
  const request = {
    type: 'coerce',
    id: 1,
    schema: 'type Query { q: String } type Subscription { event(v: Int): String }',
    document: 'subscription ($v: Int) { alias: event(v: $v) }',
    variables: '{}',
    subscribe: 'stream',
  };
  expect(await answer(request)).toEqual({
    type: 'result', id: 1,
    response: { data: { alias: 'ok' } },
    calls: [{ path: ['alias'], arguments: {} }],
    sourceCalls: [{ field: 'event', arguments: {} }],
  });
  expect(await answer({ ...request, variables: '{"v":null}', subscribe: 'raise' })).toMatchObject({
    type: 'result',
    response: { errors: [{ message: 'The source stream could not be established.' }] },
    calls: [],
    sourceCalls: [{ field: 'event', arguments: { v: null } }],
  });
});

function actor() {
  const messages = [];
  const run = executionActor(message => messages.push(message));
  return async (type, fields) => {
    await run({ type, id: 1, ...fields });
    return messages.splice(0).map(({ id, ...message }) => message);
  };
}

it('settles list positions independently and reports actual resolver parents', async () => {
  const act = actor();
  expect(await act('execute', {
    operationType: 'query', initialValue: 'root',
    schema: 'type Query { items: [Item] } type Item { name: String }',
    document: '{ list: items { name } }',
  })).toEqual([
    { type: 'call', call: 1, after: 0, returnType: '[Item]', path: ['list'], parent: 'root' },
    { type: 'idle' },
  ]);
  expect(await act('settle', { call: 1, outcome: { kind: 'list', length: 2 } })).toEqual([
    { type: 'call', call: 2, after: 1, returnType: 'Item', path: ['list', 0] },
    { type: 'call', call: 3, after: 1, returnType: 'Item', path: ['list', 1] },
    { type: 'idle' },
  ]);
  expect(await act('settle', { call: 3, outcome: { kind: 'object', type: 'Item', token: 'second' } })).toEqual([
    { type: 'call', call: 4, after: 2, returnType: 'String', path: ['list', 1, 'name'], parent: 'second' },
    { type: 'idle' },
  ]);
  expect(await act('settle', { call: 4, outcome: { kind: 'leaf' } })).toEqual([{ type: 'idle' }]);
  expect(await act('settle', { call: 2, outcome: { kind: 'error' } })).toMatchObject([
    { type: 'response', response: { data: { list: [null, { name: 'v' }] }, errors: [{ path: ['list', 0] }] } },
    { type: 'idle' },
  ]);
  expect(await act('end')).toEqual([]);
});

it('observes the runtime close the source when the client cancels an in-flight event', async () => {
  const act = actor();
  expect(await act('execute', {
    operationType: 'subscription', stream: true,
    schema: 'type Query { q: String } type Subscription { event: String }',
    document: 'subscription { event }',
  })).toEqual([{ type: 'idle' }]);
  expect(await act('source', { action: 'emit', token: 'event-1' })).toEqual([
    { type: 'call', call: 1, after: 0, returnType: 'String', path: ['event'], parent: 'event-1' },
    { type: 'idle' },
  ]);
  expect(await act('cancel')).toEqual([{ type: 'source-cancelled' }, { type: 'done' }, { type: 'idle' }]);
  expect(await act('settle', { call: 1, outcome: { kind: 'leaf' } })).toEqual([{ type: 'idle' }]);
  expect(await act('end')).toEqual([]);
});

it('opts into fragment arguments without materializing schema documents', () => {
  const source = 'type Query { proposal: String }';
  const schema = executionSchema(source, undefined, false);
  const variant = executionSchema(source, undefined, true);
  expect(variant).not.toBe(schema);
  expect(variant.types).toBe(schema.types);
  expect(variant.directives).toBe(schema.directives);
  expect(Object.getOwnPropertyDescriptor(schema, 'source')?.get).toBeDefined();
});
