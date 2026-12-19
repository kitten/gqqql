import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0018#execution-and-delivery
import { responseErrorCause, type ErrorRecord } from '@gqqql/errors';
import { withIncrementalDirectives } from '@gqqql/schema/internal';
import { expect, test } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { createRunner, markSafeError } from '../runner';

const schema = buildTestSchema(`
  scalar Token
  type Query { value: Token list: [Token] required: [Token!] rows: [Row] }
  type Row { value: Token! }
`);
const host = {};
const approved = { message: 'Token expired.', extensions: { code: 'EXPIRED' } };
const marked = markSafeError(
  Object.freeze(Object.assign(new Error(approved.message), { extensions: { secret: 'private' } })),
  approved.extensions,
);
const rejection = 'Scalar "Token" rejected the value.';
const diagnostic = {
  message: rejection,
  path: ['token'],
  extensions: { coordinate: 'Query.value' },
};
const outer = Object.assign(new Error(rejection, { cause: marked }), {
  extensions: { code: 'EXPIRED' },
});
const masked = { message: 'Internal server error.', extensions: { code: 'INTERNAL_SERVER_ERROR' } };

function coerceResult(value: unknown) {
  if (value === 'expired') throw marked;
  if (value === 'private') throw outer;
  return value;
}

const scalars = new Map([['Token', { coerceResult }]]);

function post(query: string, accept = 'application/graphql-response+json') {
  return new Request('https://example.test/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify({ query }),
  });
}

test.each([false, true])(
  'preserves scalar disclosure on a plain root with formatResult=%s',
  async format => {
    const records: unknown[] = [];
    const runner = createRunner({
      schema,
      scalars,
      plainResolvers: { 'Query.value': () => 'expired' },
      formatResult: format
        ? ({ result }) => {
            const error = result.errors![0];
            expect(error).toEqual(diagnostic);
            records.push(responseErrorCause(error));
            return result;
          }
        : undefined,
    });
    const runFetch = createFetchHandler(runner);
    const query = '{ token: value }';
    const expected = { data: { token: null }, errors: [{ ...approved, path: ['token'] }] };
    const { result } = await runner.run({ query }, host);
    expect(result).toEqual(expected);
    const record = responseErrorCause(result.errors![0]) as ErrorRecord;
    expect(record.message).toBe(rejection);
    expect(record.cause).toBe(marked);
    if (format) expect(record).toBe(records[0]);
    expect(await (await runFetch(post(query))).json()).toEqual(expected);
    if (format) expect(records).toHaveLength(2);
  },
);

test.each([true, false])(
  'keeps the diagnostic separate from a marked scalar error after suspension with maskErrors=%s',
  async maskErrors => {
    const failure = markSafeError({ message: 'Retry.', extensions: { retry: true } });
    function reject() {
      throw failure;
    }
    const runner = createRunner({
      schema,
      security: { maskErrors },
      scalars: new Map([['Token', { coerceResult: reject }]]),
      resolvers: { 'Query.value': async () => 'expired' },
    });
    const { result } = await runner.run({ query: '{ token: value }' }, host);
    expect(result.errors).toEqual([maskErrors ? { ...failure, path: ['token'] } : diagnostic]);
    expect((responseErrorCause(result.errors![0]) as ErrorRecord).cause).toBe(failure);
  },
);

test('keeps scalar authorization local to the thrown object on fresh and reused plans', async () => {
  const runner = createRunner({
    schema,
    scalars,
    root: {
      list: ['ok', 'expired', 'private'],
      rows: [{ value: 'ok' }, { value: 'expired' }],
      value() {
        throw { message: rejection, cause: marked };
      },
    },
  });
  const query = '{ tokens: list value rows { token: value } }';
  for (let attempt = 0; attempt < 3; attempt++) {
    const { result } = await runner.run({ query }, host);
    expect(result).toEqual({
      data: { tokens: ['ok', null, null], value: null, rows: [{ token: 'ok' }, null] },
      errors: [
        { ...approved, path: ['tokens', 1] },
        { ...masked, path: ['tokens', 2] },
        { ...masked, path: ['value'] },
        { ...approved, path: ['rows', 1, 'token'] },
      ],
    });
    expect((responseErrorCause(result.errors![1]) as ErrorRecord).cause).toBe(outer);
  }
});

test('a formatter clone needs its own authorization after scalar coercion', async () => {
  const runner = createRunner({
    schema,
    scalars,
    root: { value: 'expired' },
    formatResult: ({ result }) => ({ ...result, errors: [{ ...result.errors![0] }] }),
  });
  const { result } = await runner.run({ query: '{ value }' }, host);
  expect(result.errors).toEqual([{ ...masked, path: ['value'] }]);
});

test('keeps a marked abort reason private when a scalar hook aborts execution', async () => {
  const controller = new AbortController();
  const runner = createRunner({
    schema,
    root: { value: 'expired' },
    scalars: new Map([
      [
        'Token',
        {
          coerceResult() {
            controller.abort(marked);
            throw marked;
          },
        },
      ],
    ]),
  });
  const { result } = await runner.run(
    { query: '{ value }' },
    { ...host, signal: controller.signal },
  );
  expect(result.errors).toEqual([{ message: 'Execution was aborted.' }]);
  expect(responseErrorCause(result.errors![0])).toBe(marked);
});

test.each([false, true])(
  'preserves scalar disclosure in patches and completions with formatResult=%s',
  async format => {
    const run = createFetchHandler(
      createRunner({
        schema: withIncrementalDirectives(schema),
        scalars,
        root: { value: 'expired', list: ['ok', 'expired'], required: ['ok', 'expired'] },
        formatResult: format ? ({ result }) => result : undefined,
      }),
    );
    const query =
      '{ ... @defer { token: value } tokens: list @stream(initialCount: 1) required @stream(initialCount: 1) }';
    const response = await run(post(query, 'text/event-stream'));
    const events = (await response.text())
      .trim()
      .split('\n\n')
      .map(event => JSON.parse(event.slice('data: '.length)));
    expect(events[0].data).toEqual({ tokens: ['ok'], required: ['ok'] });
    expect(events.flatMap(event => event.incremental ?? [])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          data: { token: null },
          errors: [{ ...approved, path: ['token'] }],
        }),
        expect.objectContaining({
          subPath: [1],
          items: [null],
          errors: [{ ...approved, path: ['tokens', 1] }],
        }),
      ]),
    );
    expect(events.flatMap(event => event.completed ?? [])).toContainEqual(
      expect.objectContaining({ errors: [{ ...approved, path: ['required', 1] }] }),
    );
    expect(events.at(-1).hasNext).toBe(false);
  },
);
