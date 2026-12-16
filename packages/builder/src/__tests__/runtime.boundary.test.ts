// @ref LLP 0019#builder-composition-and-native-bundle
import { expect, it } from 'vitest';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { createBuilder } from '../index';

it('preserves an explicitly supplied null root', () => {
  const t = createBuilder();
  const Q = t.objectRef<null>()('Query');
  const query = t.object(Q, {
    fields: f => ({
      value: f.string({ resolve: root => (root === null ? 'null root' : 'wrong root') }),
    }),
  });
  const bundle = t.schema({ query, types: [], root: null });
  expect(bundle.root).toBeNull();
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({
    data: { value: 'null root' },
  });
});

it('rejects cross-builder OneOf profile mismatches', () => {
  const a = createBuilder({ features: { oneOf: true } }),
    b = createBuilder({ features: { oneOf: false } });
  const Q = a.objectRef<{}>()('Query');
  const query = a.object(Q, { fields: f => ({ value: f.int({ resolve: () => 1 }) }) });
  expect(() => b.schema({ query, types: [] })).toThrow('feature profiles');
  expect(() => b.object(query, { fields: f => ({ other: f.int({ resolve: () => 2 }) }) })).toThrow(
    'feature profiles',
  );
});

it('rejects hoisted incremental fields at an untyped ordinary-profile boundary', () => {
  const enabled = createBuilder({ features: { incrementalDelivery: true } });
  const ordinary = createBuilder();
  let field: any;
  enabled.object(enabled.objectRef<{}>()('Enabled'), {
    fields: f => ({
      values: (field = f.field({
        type: [enabled.int],
        resolve: async function* () {
          yield 1;
        },
      })),
    }),
  });
  const unsafe = ordinary as any;
  expect(() =>
    unsafe.object(ordinary.objectRef<{}>()('Query'), { fields: () => ({ values: field }) }),
  ).toThrow('field feature profiles');
});
