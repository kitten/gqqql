// @ref LLP 0003#error-records
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { formatError, responseErrorCause, syntaxError, syntaxLocation } from '@gqqql/errors';

export function errorRecordProperties({ property }) {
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
}
