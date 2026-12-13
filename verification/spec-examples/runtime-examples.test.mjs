import { expect, it } from 'vitest';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { serialize } from '@gqqql/runtime/response';
import { specCases, specFixture } from './helpers.mjs';
import { buildSchema, runtimeExamples } from './runtime.mjs';

function check({ number, code }) {
  return runtimeExamples[number](code, specFixture);
}

specCases('6', Object.fromEntries([203, 204, 205, 206, 207, 208, 209, 210].map(number => [number, check])));

specCases('7', Object.fromEntries([211, 212, 213, 214, 215, 216].map(number => [number, check])));

it('Spec §7.2.1 maps GraphQL values to JSON values', async () => {
  const schema = buildSchema(`
    enum Colour { BLUE }
    type Query {
      nil: String
      text: String
      bool: Boolean
      integer: Int
      fraction: Float
      colours: [Colour]
    }
  `);
  const result = await execute({
    schema,
    document: parse('{ nil text bool integer fraction colours }'),
    root: { text: 'hello', bool: true, integer: 2, fraction: 2.5, colours: ['BLUE', null] },
    validate: true,
  });
  expect(serialize(result)).toBe('{"data":{"nil":null,"text":"hello","bool":true,"integer":2,"fraction":2.5,"colours":["BLUE",null]}}');
});

it('Spec §7.2.2 writes name before age when the request asks for them in that order', async () => {
  const schema = buildSchema('type Query { age: Int name: String }');
  const result = await execute({
    schema,
    document: parse('{ name, age }'),
    resolvers: {
      'Query.name': async () => { await Promise.resolve(); return 'Mark'; },
      'Query.age': () => 30,
    },
    validate: true,
  });
  expect(serialize(result)).toBe('{"data":{"name":"Mark","age":30}}');
});
