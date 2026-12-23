// @ref LLP 0011#execution-limits
import { expect, test, vi } from 'vitest';
import { execute as nativeExecute } from '@gqqql/execution';
import { responseLimits, type ExecutionIntegrationOptions } from '@gqqql/execution/internal';
import { deferredPromise } from '../../../../verification/helpers/deferred';
import {
  buildSchema,
  execute,
  executeSync,
  experimentalExecuteIncrementally,
  graphql,
  graphqlSync,
  GraphQLError,
  parse,
  subscribe,
  toNativeDocument,
  toNativeSchema,
} from '../index';

const names = ['maxFieldErrors', 'maxNestedListExpansion', 'maxResponseNodes'] as const;
const sdl = 'type Query { grid: [[Int]] flat: [Int] bad: Int }';
const grid = [[1, 2]];
const rootValue = {
  grid,
  flat: [1, 2, 3],
  bad() {
    throw new Error('bad');
  },
};

function terminal(name: string) {
  return {
    data: null,
    errors: [
      {
        message: 'GraphQL operation exceeds ' + name + '.',
        extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
      },
    ],
  };
}

test.each(names)('validates %s before dispatch', name => {
  const schema = buildSchema(sdl);
  const resolve = vi.fn();
  schema.getQueryType()!.getFields().grid.resolve = resolve;
  const document = parse('{ grid }');
  for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, -Infinity, null, '1']) {
    expect(() => executeSync({ schema, document, options: { [name]: value } })).toThrow(RangeError);
  }
  expect(resolve).not.toHaveBeenCalled();
});

test.each([
  ['maxFieldErrors', '{ bad b: bad }', 2],
  ['maxNestedListExpansion', '{ grid }', 3],
  ['maxResponseNodes', '{ flat }', 4],
] as const)(
  'matches engine accounting for %s on a reused document',
  async (name, source, exact) => {
    const schema = buildSchema(sdl);
    const document = parse(source);
    const args = { schema, document, rootValue };
    const unlimited = executeSync(args);
    expect(unlimited.data).not.toBeNull();
    for (const value of [exact, exact - 1, undefined, exact - 1, Infinity]) {
      const options = { [name]: value };
      const total = options.maxResponseNodes ?? Infinity;
      const ordinary = options.maxNestedListExpansion ?? Infinity;
      const request: ExecutionIntegrationOptions = {
        schema: toNativeSchema(schema),
        document: toNativeDocument(document),
        root: rootValue,
        validate: false,
        maxFieldErrors: options.maxFieldErrors,
        [responseLimits]: { total, ordinary, introspection: ordinary },
      };
      const result = await execute({ ...args, options });
      const expected = value === exact - 1 ? terminal(name) : unlimited;
      expect(JSON.parse(JSON.stringify(result))).toEqual(JSON.parse(JSON.stringify(expected)));
      expect(JSON.parse(JSON.stringify(result))).toEqual(await nativeExecute(request));
    }
  },
);

test('keeps introspection expansion separate and charges all fields and list items to the total', async () => {
  const schema = buildSchema(sdl);
  const source = '{ grid __type(name: "Query") { fields { args { name } } } }';
  const options = { maxFieldErrors: 1, maxNestedListExpansion: 3, maxResponseNodes: 12 };
  const args = { schema, source, options, rootValue };
  expect(graphqlSync(args).errors).toBeUndefined();
  expect(await graphql({ ...args, options: { ...options, maxResponseNodes: 11 } })).toMatchObject(
    terminal('maxResponseNodes'),
  );
  expect(
    graphqlSync({ ...args, source: '{ flat }', options: { maxNestedListExpansion: 1 } }),
  ).toEqual({ data: { flat: rootValue.flat } });
  expect(
    graphqlSync({
      ...args,
      source: '{ __type(name: "Query") { fields { args { name } } } }',
      options: { maxNestedListExpansion: 2 },
    }),
  ).toMatchObject(terminal('maxNestedListExpansion'));
});

test('snapshots options for overlapping requests on one route', async () => {
  const schema = buildSchema(sdl);
  const document = parse('{ grid }');
  const pending = deferredPromise<number[][]>();
  const args = { schema, document, rootValue: { grid: pending.promise } };
  const options = { maxResponseNodes: 3 };
  const limited = execute({ ...args, options });
  options.maxResponseNodes = 4;
  const allowed = execute({ ...args, options });
  options.maxResponseNodes = 1;
  pending.resolve(grid);
  expect(await allowed).toEqual({ data: { grid } });
  expect(await limited).toMatchObject(terminal('maxResponseNodes'));
});

test('cancels in-flight work at the first excess field error', async () => {
  const schema = buildSchema(sdl);
  let signal: AbortSignal | undefined;
  const pending = deferredPromise<number[]>();
  schema.getQueryType()!.getFields().flat.resolve = (_source, _args, _context, info) => {
    signal = info.getAbortSignal();
    return pending.promise;
  };
  const result = await execute({
    schema,
    document: parse('{ flat bad second: bad }'),
    rootValue,
    options: { maxFieldErrors: 1 },
  });
  expect(result).toMatchObject(terminal('maxFieldErrors'));
  expect(signal?.aborted).toBe(true);
  pending.resolve([]);
});

test.each(names)('shares %s across stream payloads and closes the source once', async name => {
  const closed = vi.fn();
  const row = name === 'maxFieldErrors' ? ['bad'] : [1];
  const options = { [name]: name === 'maxFieldErrors' ? 1 : name === 'maxResponseNodes' ? 3 : 2 };
  const result = await experimentalExecuteIncrementally({
    schema: buildSchema(sdl),
    document: parse('{ grid @stream(initialCount: 1) }'),
    options,
    rootValue: {
      async *grid() {
        try {
          yield row;
          yield row;
          yield row;
        } finally {
          closed();
        }
      },
    },
  });
  if (!('subsequentResults' in result)) throw new Error('Expected a stream');
  expect(result.initialResult.hasNext).toBe(true);
  const step = await result.subsequentResults.next();
  expect(step.value).toMatchObject({
    hasNext: false,
    completed: [{ id: '0', errors: terminal(name).errors }],
  });
  expect(step.value?.completed?.[0].errors?.[0]).toBeInstanceOf(GraphQLError);
  expect((await result.subsequentResults.next()).done).toBe(true);
  expect(closed).toHaveBeenCalledTimes(1);
});

test('resets all three budgets after each subscription event, including terminal errors', async () => {
  const schema = buildSchema(sdl + ' type Subscription { grid: [[Int]] }');
  const exact = [['bad', 1]];
  schema.getSubscriptionType()!.getFields().grid.subscribe = async function* () {
    for (const value of [exact, [['bad', 'bad']], exact, [[1, 2, 3]], exact]) yield { grid: value };
  };
  const options = { maxFieldErrors: 1, maxNestedListExpansion: 3, maxResponseNodes: 4 };
  const stream = await subscribe({ schema, document: parse('subscription { grid }'), options });
  if (!('next' in stream)) throw new Error('Expected a subscription');
  options.maxResponseNodes = 1;
  const results = [];
  for await (const event of stream) results.push(event);
  expect(results).toHaveLength(5);
  for (const index of [0, 2, 4]) {
    expect(results[index]).toMatchObject({
      data: { grid: [[null, 1]] },
      errors: [{ path: ['grid', 0, 0] }],
    });
  }
  expect(results[1]).toMatchObject(terminal('maxFieldErrors'));
  expect(results[3]).toMatchObject(terminal('maxResponseNodes'));
});
