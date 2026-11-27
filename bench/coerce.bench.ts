import { getOperation } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { compileVariableCoercion } from '@gqqql/values';
import { bench, describe } from 'vitest';
import { matrixOptions, preflight } from './execution-preflight.js';

const schema = schemaFromSDL(parseSchema(`
  type Query { search(filter: Filter!): Int }
  input Filter { groups: [Group!]!, limit: Int = 20 }
  input Group { choices: [Choice!]!, tags: [String!]! }
  input Choice @oneOf { name: String, number: Int }
`));
const { variables: definitions } = getOperation(parse(`
  query Search($filter: Filter!) { search(filter: $filter) }
`));

const count = 64;
const variables = {
  filter: { groups: Array.from({ length: count }, (_, number) => ({
    choices: [{ name: 'match' }, { number }],
    tags: 'bench',
  })) },
};
const expected = {
  ok: true,
  value: { filter: {
    groups: Array.from({ length: count }, (_, number) => ({
      choices: [{ name: 'match' }, { number }],
      tags: ['bench'],
    })),
    limit: 20,
  } },
};

const plan = compileVariableCoercion(schema, definitions);
const warm = () => plan.coerce(variables);
const compileAndCoerce = () => compileVariableCoercion(schema, definitions).coerce(variables);
await preflight('coerce compiled plan', warm, expected, false);
await preflight('coerce compile and run', compileAndCoerce, expected, false);

describe('coerce nested variables', () => {
  bench('compiled plan', () => { warm(); }, matrixOptions);
  bench('compile and run', () => { compileAndCoerce(); }, matrixOptions);
});
