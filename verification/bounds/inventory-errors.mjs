// @ref LLP 0003#error-records
import assert from 'node:assert/strict';
import fc from 'fast-check';
import {
  markSafeError,
  formatError,
  responseErrorCause,
  syntaxError,
  syntaxLocation,
} from '@gqqql/errors';

export function errorRecordProperties({ api, property }) {
  property({
    name: 'native error records',
    states: ['location', 'response', 'cause'],
    examples: [
      ['', -1],
      ['a\r\n😀', 2],
      ['a\r\n😀', 3],
      ['a\r\n😀', 4],
      ['a\r\n😀', 5],
      ['\ra\n\r\na', 8],
    ],
    arbitrary: fc.tuple(
      fc.string({ unit: fc.constantFrom('a', '😀', '\r', '\n', '\t', '\u0301'), maxLength: 24 }),
      fc.integer({ min: -1, max: 32 }),
    ),
    predicate([source, offset], observe) {
      // @ref LLP 0006#design-notes
      const lines = source.slice(0, Math.max(0, offset)).split(/\r\n?|\n/);
      const expected = { line: lines.length, column: 1 + [...lines.at(-1)].length };
      const error = syntaxError(source, offset, 'bad');
      const location = syntaxLocation(error);
      observe('location', location);
      assert.deepEqual(location, expected);

      const cause = { private: 'detail' };
      const extensions = { coordinate: 'stale', code: 'INPUT' };
      const path = ['alias', 0];
      const record = { ...error, path, coordinate: 'Query.items', extensions, cause };
      const response = formatError(record);
      const explicit = formatError({ ...record, cause: null, locations: [] });
      const wire = JSON.parse(JSON.stringify(response));
      observe('response', { response, explicit });
      const fields = {
        message: 'bad',
        path: ['alias', 0],
        extensions: { code: 'INPUT', coordinate: 'Query.items' },
      };
      assert.deepEqual(response, { ...fields, locations: [expected] });
      assert.deepEqual(wire, response);
      assert.deepEqual(explicit, { ...fields, locations: [] });
      assert.equal(extensions.coordinate, 'stale');

      const owns = responseErrorCause(response) === cause;
      observe('cause', owns);
      assert.ok(owns);
      assert.equal(responseErrorCause(explicit), null);
      assert.equal(responseErrorCause({ ...response }), undefined);
      assert.equal(responseErrorCause(wire), undefined);
    },
  });

  // @ref LLP 0018#execution-and-delivery
  const wire = x => JSON.parse(JSON.stringify(x));
  const scalarSchema = api.schemaFromSDL('scalar Token type Query { value:Token }');
  property({
    name: 'scalar failure disclosure',
    states: ['format', 'marked', 'masked', 'control'],
    examples: ['marked', 'masked', 'copy', 'missing', 'invalid', 'undefined'],
    arbitrary: fc.constantFrom('marked', 'masked', 'copy', 'missing', 'invalid', 'undefined'),
    draws: 0,
    async predicate(mode, observe) {
      for (const data of [null, undefined, {}, false, { message: 7 }])
        assert.throws(() => markSafeError(data), TypeError);
      const original = { message: 'retry', extensions: { private: true } };
      const safe = markSafeError(original, { code: 'RETRY' });
      assert.equal(safe, original);
      const cause = mode === 'marked' ? safe : mode === 'copy' ? { ...safe } : new Error('secret');
      const scalars = new Map([
        [
          'Token',
          mode === 'missing'
            ? {}
            : {
                coerceResult() {
                  if (mode === 'invalid') return null;
                  if (mode === 'undefined') return;
                  throw cause;
                },
              },
        ],
      ]);
      const runner = api.createRunner({ schema: scalarSchema, root: { value: 1 }, scalars });
      const { result } = await runner.run({ query: '{ alias:value }' });
      const error = result.errors[0];
      observe('format', error.message);
      assert.deepEqual(wire(result.data), { alias: null });
      const visible = mode === 'marked';
      observe(visible ? 'marked' : 'masked', error.extensions.code);
      assert.deepEqual(wire(error), {
        message: visible ? 'retry' : 'Internal server error.',
        extensions: { code: visible ? 'RETRY' : 'INTERNAL_SERVER_ERROR' },
        path: ['alias'],
      });
      observe('control', true);
      assert.deepEqual(formatError({ message: 'a', coordinate: 'T.f' }), {
        message: 'a',
        extensions: { coordinate: 'T.f' },
      });
    },
  });
}
