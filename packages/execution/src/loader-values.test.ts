import { parse } from '@gqqql/query-parser';
import { buildTestSchema } from '../test/schema-helper';
import { expect, it, vi } from 'vitest';
import { createLoader, execute, fieldFailure, lazy, orderResults } from './index';
import { getLazySelect, isFieldFailure, isLazy, loaderConfiguration } from './resolver-values';

const invalidSchema = buildTestSchema('type Query { nodes: [Node] } type Node { value: Int }');

it('creates stable frozen non-thenable handles and tokens without dispatching', () => {
  const batch = vi.fn((keys: readonly string[]) => keys.map(key => ({ key })));
  const loader = createLoader({ batch });
  const select = vi.fn((row: { key: string }) => row.key);
  const token = loader.load('one', select);
  expect(Object.isFrozen(loader)).toBe(true);
  expect(loader.batch).toBe(batch);
  expect(loader).not.toHaveProperty('then');
  expect(token).not.toHaveProperty('then');
  expect(isLazy(token)).toBe(true);
  expect(token.loader).toBe(loader);
  expect(token.key).toBe('one');
  expect(token).not.toHaveProperty('select');
  expect(getLazySelect(token)).toBe(select);
  expect(batch).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  expect(lazy(loader, 'one', select)).toEqual(token);
  expect(loaderConfiguration(loader)?.cache).toBe(true);
  expect(loaderConfiguration(batch)).toBeUndefined();
});

it('captures configuration independently from mutable caller options', () => {
  const options = { batch: (keys: readonly string[]) => keys, cache: false };
  const loader = createLoader(options);
  options.cache = true;
  expect(loaderConfiguration(loader)?.cache).toBe(false);
});

it('orders backend rows by requested keys including duplicates and ignores extra rows', () => {
  const a = { id: 'a' }, b = { id: 'b' };
  expect(orderResults(['b', 'a', 'b'], [a, { id: 'unused' }, b], row => row.id)).toEqual([b, a, b]);
  expect(orderResults([], [a], row => row.id)).toEqual([]);
});

it('returns per-key failures for missing rows and allows a missing-row policy', () => {
  const values = orderResults(['missing'], [], (row: { id: string }) => row.id);
  expect(isFieldFailure(values[0])).toBe(true);
  expect(orderResults(['missing'], [], (row: { id: string }) => row.id,
    { missing: id => ({ id }) })).toEqual([{ id: 'missing' }]);
  const failure = fieldFailure('missing');
  expect(orderResults(['missing'], [], (row: { id: string }) => row.id,
    { missing: () => failure })[0]).toBe(failure);
});

it('normalizes compound keys and rejects duplicate canonical result rows', () => {
  const value = { id: 'x', value: 1 };
  const options = { cacheKey: (key: { id: string }) => key.id };
  expect(orderResults([{ id: 'x' }, { id: 'x' }], [value], row => ({ id: row.id }), options)).toEqual([value, value]);
  expect(() => orderResults([{ id: 'x' }], [value, value], row => ({ id: row.id }), options)).toThrow('Duplicate result key');
});

it('preserves SameValueZero semantics and propagates helper callback errors', () => {
  const nan = { id: NaN }, zero = { id: -0 };
  expect(orderResults([NaN, 0], [zero, nan], row => row.id)).toEqual([nan, zero]);
  expect(() => orderResults(['x'], [{ id: 'x' }], () => { throw new Error('key'); })).toThrow('key');
  expect(() => orderResults(['x'], [], (row: { id: string }) => row.id,
    { missing: () => { throw new Error('missing'); } })).toThrow('missing');
});

it.each([
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: false, loader: () => [], key: 'x' },
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: true, loader: () => [] },
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: true, loader: { batch: () => [] }, key: 'x' },
  { [Symbol.for('@gqqql/execution/v1/lazy-value')]: true, loader: () => [], key: 'x',
    [Symbol.for('@gqqql/execution/v1/lazy-select')]: 1 },
])('rejects malformed reserved lazy records at their field position', value => {
  const result = execute({ schema: invalidSchema, document: parse('{ nodes { value } }'), root: { nodes: [{ value }] } });
  expect(result).toMatchObject({ data: { nodes: [{ value: null }] }, errors: [{ path: ['nodes', 0, 'value'] }] });
});

it.each([
  { [Symbol.for('@gqqql/execution/v1/field-failure')]: false, cause: 'wrong tag' },
  { [Symbol.for('@gqqql/execution/v1/field-failure')]: true },
])('rejects malformed field failures at their field position', value => {
  const result = execute({ schema: invalidSchema, document: parse('{ nodes { value } }'), root: { nodes: [{ value }] } });
  expect(result).toMatchObject({ data: { nodes: [{ value: null }] }, errors: [{
    message: 'Invalid field failure.', path: ['nodes', 0, 'value'],
  }] });
});
