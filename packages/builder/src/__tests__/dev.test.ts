// @ref LLP 0019#development-sdl-saving
import { expect, it, vi } from 'vitest';
import { printSchema } from '@gqqql/schema/internal';
import { createBuilder } from '../index';
import { saveSDL } from '../dev';

const t = createBuilder();
const Query = t.objectRef<{}>()('Query');
const bundle = t.schema({
  query: t.object(Query, { fields: f => ({ value: f.int({ resolve: () => 1 }) }) }),
  types: [],
});

it('passes exactly the selected path and canonical SDL to the supplied writer', async () => {
  const write = vi.fn();
  await saveSDL(bundle, { path: 'schema.graphql', write });
  expect(write).toHaveBeenCalledExactlyOnceWith('schema.graphql', printSchema(bundle.schema));
});

it('returns synchronous writer completion without a mandatory promise', () => {
  expect(saveSDL(bundle, { path: 'schema.graphql', write: () => {} })).toBeUndefined();
});

it('returns the asynchronous writer promise unchanged', () => {
  const finished = Promise.resolve();
  expect(saveSDL(bundle, { path: 'schema.graphql', write: () => finished })).toBe(finished);
});

it('passes synchronous and asynchronous writer failures to the caller', async () => {
  const error = new Error('write failed');
  expect(() =>
    saveSDL(bundle, {
      path: 'out',
      write: () => {
        throw error;
      },
    }),
  ).toThrow(error);
  await expect(saveSDL(bundle, { path: 'out', write: () => Promise.reject(error) })).rejects.toBe(
    error,
  );
});
