import { expectTypeOf, test } from 'vitest';
import type { ValidationOptions } from '../index';

test('makes replacement and additional rules mutually exclusive', () => {
  expectTypeOf<{ rules: [] }>().toMatchTypeOf<ValidationOptions>();
  expectTypeOf<{ additionalRules: [] }>().toMatchTypeOf<ValidationOptions>();
  expectTypeOf<{ rules: []; additionalRules: [] }>().not.toMatchTypeOf<ValidationOptions>();
});
