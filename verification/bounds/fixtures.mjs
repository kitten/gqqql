// @ref LLP 0004#typescript-inputs
import { inputDomain } from '../harness/inputs.mjs';

export const selection = ' Q($skip: Boolean! = false) { one @skip(if: $skip) }';
export const queryText = 'query' + selection;
export const target = '/graphql?query=' + encodeURIComponent('{one}');

export function bindBounds(data, schema) {
  const { fixtures, axes, runner, batch, schedules, shapes } = data;
  for (const token of Object.values(fixtures)) Object.freeze(token);
  const providers = new Map([
    [fixtures.schema, () => schema],
    [fixtures.signal, () => new AbortController().signal],
    [
      fixtures.resolver,
      () => ({
        'Query.one'() {
          throw new Error('resolver detail');
        },
      }),
    ],
  ]);
  const inputs = Object.fromEntries(
    Object.entries(axes).map(([key, values]) => [key, inputDomain(values, {}, providers)]),
  );
  return { ...runner, inputs, batch, schedules, shapes };
}
