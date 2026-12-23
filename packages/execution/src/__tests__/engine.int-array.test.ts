import { expect, it, vi } from 'vitest';
import { parse } from '@gqqql/query-parser';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { execute } from '../index';

const schema = buildTestSchema('type Query { numbers: [Int] }');
const document = parse('{ numbers }');

it.each([-2147483649, 2147483648, 1.5, NaN, Infinity])(
  'reports an invalid Int at the prefix boundary for %s',
  value => {
    expect(execute({ schema, document, root: { numbers: [1, value, 3] } })).toMatchObject({
      data: { numbers: [1, null, 3] },
      errors: [{ path: ['numbers', 1] }],
    });
  },
);

it('preserves signed Int bounds and completes the first non-integer item from a single read', async () => {
  const numbers = [-2147483648, -0, 2147483647, 0, -2147483649, 2147483648, 1.5, 7];
  const get = vi.fn(() => Promise.resolve(3));
  Object.defineProperty(numbers, 3, { get });
  const result = await execute({ schema, document, root: { numbers } });
  expect(get).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({
    data: { numbers: [-2147483648, -0, 2147483647, 3, null, null, null, 7] },
    errors: [4, 5, 6].map(index => ({ path: ['numbers', index] })),
  });
});

it('stops the Int prefix when an indexed read aborts execution', async () => {
  const controller = new AbortController();
  const numbers = [1, 2, 3];
  Object.defineProperty(numbers, 1, {
    get() {
      controller.abort();
      return 2;
    },
  });
  const later = vi.fn(() => 3);
  Object.defineProperty(numbers, 2, { get: later });
  const result = await execute({ schema, document, root: { numbers }, signal: controller.signal });
  expect(result).toMatchObject({ data: null, errors: [{ message: 'Execution was aborted.' }] });
  expect(later).not.toHaveBeenCalled();
});

it('stops reading after fallback exhausts the field error budget', () => {
  const numbers = [1, 1.5, 2, 2147483648, 3];
  const later = vi.fn(() => 3);
  Object.defineProperty(numbers, 4, { get: later });
  expect(execute({ schema, document, root: { numbers }, maxFieldErrors: 1 })).toMatchObject({
    data: null,
    errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }],
  });
  expect(later).not.toHaveBeenCalled();
});
