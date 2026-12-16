import {
  buildSchema,
  GraphQLDirective,
  GraphQLSkipDirective,
  GraphQLSchema,
  toNativeSchema,
  GraphQLIncludeDirective,
  execute as shimExecute,
  experimentalExecuteIncrementally,
  graphql,
  parse,
  validate,
  wrapSchema,
} from '@gqqql/graphql-js';
import { expect, test } from 'vitest';
import { createGraphQL } from '../index';

test('an unbound shim translates fragment argument syntax and a bound schema enforces its own profile', async () => {
  const sdl = 'type Query { echo(n: Int!): Int }';
  const source = '{ ...F(n: 2) } fragment F($n: Int!) on Query { echo(n: $n) }';
  const unbound = buildSchema(sdl);
  const document = parse(source, { fragmentArguments: true });
  expect(validate(unbound, document)).toEqual([]);
  const enabled = createGraphQL({ features: { fragmentArguments: true } });
  const off = createGraphQL();
  const disabled = wrapSchema(off.schemaFromSDL(sdl));
  expect(validate(disabled, document)[0].message).toContain('disabled');
  expect(
    await graphql({
      schema: wrapSchema(enabled.schemaFromSDL(sdl)),
      source,
      rootValue: { echo: ({ n }: { n: number }) => n },
    }),
  ).toEqual({ data: { echo: 2 } });
});

test('a bound shim incremental entry cannot enable an off profile', async () => {
  const sdl = 'type Query { values: [Int!] }';
  const off = createGraphQL();
  const document = parse('{ values @stream(initialCount: 1) }');
  const rootValue = { values: [1, 2] };
  const disabled = await experimentalExecuteIncrementally({
    schema: wrapSchema(off.schemaFromSDL(sdl)),
    document,
    rootValue,
  });
  expect(disabled).toMatchObject({ errors: [{ message: 'Incremental delivery is disabled.' }] });
  const enabled = await experimentalExecuteIncrementally({
    schema: buildSchema(sdl),
    document,
    rootValue,
  });
  expect(enabled).toHaveProperty('initialResult.data.values', [1]);
  if ('subsequentResults' in enabled) await enabled.subsequentResults.return?.();
});

test('preserves an empty or partial directive selection through import and extension', () => {
  const api = createGraphQL();
  const config = buildSchema('type Query { x: Int }').toConfig();
  const document = api.parse('{ x @skip(if: true) }');
  for (const directives of [[], [GraphQLIncludeDirective]]) {
    const native = toNativeSchema(new GraphQLSchema({ ...config, directives }));
    for (const graph of [
      native,
      { ...native },
      { ...api.schemaFromSDL('type Query { x: Int }'), directives: native.directives },
    ]) {
      const child = api.extendSchema(graph, 'extend type Query { y: Int }');
      for (const schema of [graph, child]) {
        expect([...api.plan(schema, document).schema.directives.keys()]).toEqual(
          directives.map(node => node.name),
        );
        expect(api.validate(schema, document)[0]?.message).toContain('Unknown directive @skip');
      }
      const invalid = api.extendSchema(
        graph,
        'directive @tag on DIRECTIVE_DEFINITION extend directive @skip @tag',
      );
      expect(invalid.buildErrors.map(issue => issue.code)).toEqual(['directiveExtensionDefined']);
    }
  }
});

test('rejects duplicate cloned @skip definitions before shim or native execution', async () => {
  const api = createGraphQL();
  const config = buildSchema('type Query { x: Int }').toConfig();
  const clone = () => new GraphQLDirective(GraphQLSkipDirective.toConfig());
  const other = new GraphQLDirective({ name: 'skip', locations: ['FIELD'] });
  for (const directives of [
    [clone(), clone()],
    [clone(), other],
    [other, clone()],
  ]) {
    const schema = new GraphQLSchema({ ...config, directives });
    const root = {
      x() {
        throw new Error('Unexpected field execution');
      },
    };
    const result = await graphql({ schema, rootValue: root, source: '{ x @skip(if: false) }' });
    expect(result.errors?.map(error => error.message)).toEqual(['Duplicate directive skip.']);
    expect(result.data).toBeUndefined();
    const native = toNativeSchema(schema);
    expect(() => api.createRunner({ schema: native, root })).toThrow('Duplicate directive skip.');

    const source = '{ x @skip(if: true) }';
    const shimResult = await shimExecute({ schema, document: parse(source), rootValue: root });
    expect(shimResult).toEqual({ data: {} });
    expect(await api.execute({ schema: native, document: api.parse(source), root })).toEqual(
      shimResult,
    );
  }
});
