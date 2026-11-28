import { buildSchema, experimentalExecuteIncrementally, graphql, parse, validate, wrapSchema } from '@gqqql/graphql-js';
import { expect, test } from 'vitest';
import { createGraphQL } from './index';

test('an unbound shim translates fragment argument syntax and a bound schema enforces its own profile', async () => {
  const sdl = 'type Query { echo(n: Int!): Int }';
  const source = '{ ...F(n: 2) } fragment F($n: Int!) on Query { echo(n: $n) }';
  const unbound = buildSchema(sdl);
  const document = parse(source, { experimentalFragmentArguments: true });
  expect(validate(unbound, document)).toEqual([]);
  const enabled = createGraphQL({ features: { experimentalFragmentArguments: true } });
  const off = createGraphQL();
  const disabled = wrapSchema(off.schemaFromSDL(sdl));
  expect(validate(disabled, document)[0].message).toContain('disabled');
  expect(await graphql({
    schema: wrapSchema(enabled.schemaFromSDL(sdl)), source, rootValue: { echo: ({ n }: { n: number }) => n },
  })).toEqual({ data: { echo: 2 } });
});

test('a bound shim incremental entry cannot enable an off profile', async () => {
  const sdl = 'type Query { values: [Int!] }';
  const off = createGraphQL();
  const document = parse('{ values @stream(initialCount: 1) }');
  const rootValue = { values: [1, 2] };
  const disabled = await experimentalExecuteIncrementally({ schema: wrapSchema(off.schemaFromSDL(sdl)), document, rootValue });
  expect(disabled).toMatchObject({ errors: [{ message: 'Incremental delivery is disabled.' }] });
  const enabled = await experimentalExecuteIncrementally({ schema: buildSchema(sdl), document, rootValue });
  expect(enabled).toHaveProperty('initialResult.data.values', [1]);
  if ('subsequentResults' in enabled) await enabled.subsequentResults.return?.();
});
