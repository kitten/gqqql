// @ref LLP 0016#decoded-operations
import { responseErrorCause } from '@gqqql/errors';
import { schemaFromSDL, withIncrementalDirectives } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import type { ValidationRule } from '@gqqql/validation';
import { expect, test, vi } from 'vitest';
import { createOperationRunner, type OperationContext, type OperationResult } from '../src/operation';

const schema = schemaFromSDL(parseSchema(`
  type Query { echo(text: String!): String!, failure: String }
  type Mutation { change: Int }
  type Subscription { changes: Int }
`));

test('labels decoded outcomes and passes the original resolver error to formatting', async () => {
  const failure = new Error('private error');
  const host = { context: { prefix: 'Hello ', requestId: 'example' } };
  const format = vi.fn(
    ({ result }: OperationResult, actual: OperationContext<typeof host.context>) => {
      expect(actual).toBe(host);
      const error = result.errors?.[0];
      if (!error || responseErrorCause(error) !== failure) return result;
      return { ...result, errors: [{ message: actual.context.requestId, path: error.path }] };
    },
  );
  const run = createOperationRunner({
    schema,
    resolvers: {
      'Query.echo': (_, args, context) => context.prefix + args.text,
      'Query.failure': () => { throw failure; },
      'Mutation.change': () => 1,
    },
    formatResult: format,
  });
  const query = 'query Echo($text: String!) { echo(text: $text) failure }';
  expect(await run({ query, operationName: 'Echo', variables: { text: 'Expo' } }, host)).toMatchObject({
    phase: 'execution',
    operation: { name: 'Echo' },
    result: { data: { echo: 'Hello Expo', failure: null }, errors: [{ message: 'example', path: ['failure'] }] },
  });
  for (const [input, phase] of [
    [[{ query }], 'request'],
    [{ query: '{' }, 'parse'],
    [{ query, operationName: 'Missing' }, 'operation'],
    [{ query: '{ absent }' }, 'validation'],
    [{ query }, 'input'],
    [{ query: 'subscription { changes }' }, 'operation'],
  ] as const) {
    expect(await run(input, host)).toMatchObject({ phase, result: { errors: [expect.any(Object)] } });
  }
  expect(await run({ query: 'mutation { change }' }, host)).toMatchObject({
    phase: 'execution', result: { data: { change: 1 } },
  });
  expect(format).toHaveBeenCalledTimes(8);
});

test('adds validation rules after standard checks and caches outcomes only within a runner', async () => {
  const policy = vi.fn<ValidationRule>(context => {
    context.report('Request rejected by this policy.');
    return {};
  });
  const context = undefined;
  const rules = [policy];
  const resolvers = { 'Query.echo': () => 'ok' };
  const restricted = createOperationRunner({ schema, resolvers, validationRules: rules });
  const ordinary = createOperationRunner({ schema, resolvers });
  rules.length = 0;
  const query = { query: '{ echo(text: "x") }' };
  expect(await restricted({ query: '{ absent }' }, { context })).toMatchObject({ phase: 'validation' });
  expect(policy).not.toHaveBeenCalled();
  for (let i = 0; i < 2; i++) {
    expect(await restricted(query, { context })).toMatchObject({
      phase: 'validation', result: { errors: [{ message: 'Request rejected by this policy.' }] },
    });
    expect(await ordinary(query, { context })).toMatchObject({
      phase: 'execution', result: { data: { echo: 'ok' } },
    });
  }
  expect(policy).toHaveBeenCalledTimes(1);
});

test('propagates a host abort signal and lets formatter failures reject', async () => {
  const controller = new AbortController();
  controller.abort();
  const resolve = vi.fn();
  const run = createOperationRunner({ schema, resolvers: { 'Query.failure': resolve } });
  const input = { query: '{ failure }' };
  expect(await run(input, { context: undefined, signal: controller.signal })).toMatchObject({
    phase: 'execution', result: { data: null, errors: [{ message: 'Execution was aborted.' }] },
  });
  expect(resolve).not.toHaveBeenCalled();
  const formatResult = vi.fn(() => { throw new Error('formatter failed'); });
  const formatting = createOperationRunner({ schema, formatResult });
  await expect(formatting({ query: '{' }, { context: undefined })).rejects.toThrow('formatter failed');
  expect(formatResult).toHaveBeenCalledTimes(1);
});

test('returns one completed result for an incremental query on an enabled schema', async () => {
  const schema = withIncrementalDirectives(schemaFromSDL(parseSchema('type Query { values: [Int!]! }')));
  const run = createOperationRunner({ schema, root: { values: [1, 2] } });
  expect(await run({ query: '{ values @stream(initialCount: 1) }' }, { context: undefined })).toMatchObject({
    phase: 'execution', result: { data: { values: [1, 2] } },
  });
});
