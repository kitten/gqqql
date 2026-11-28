import { getOperation } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { compileVariableCoercion } from '@gqqql/values';
import { buildSchema, getOperationAST, parse as parse17 } from 'graphql';
import { getVariableValues } from 'graphql/execution';
import * as graphql16 from 'graphql16';
const sdl = `
  type Query { search(filter: Filter!): Int }
  input Filter { groups: [Group!]!, limit: Int = 20 }
  input Group { choices: [Choice!]!, tags: [String!]! }
  input Choice @oneOf { name: String, number: Int }
`;
const source = `
  query Search($filter: Filter!) { search(filter: $filter) }
`;
const schema = schemaFromSDL(parseSchema(sdl));
const { variables: definitions } = getOperation(parse(source));

const count = 64;
const variables = {
  filter: { groups: Array.from({ length: count }, (_, number) => ({
    choices: [{ name: 'match' }, { number }],
    tags: 'bench',
  })) },
};
export const expected = {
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
export const warm = () => plan.coerce(variables);
export const compileAndCoerce = () => compileVariableCoercion(schema, definitions).coerce(variables);

export function coerceReferences() {
  const schema17 = buildSchema(sdl);
  const schema16 = graphql16.buildSchema(sdl);
  const definitions17 = getOperationAST(parse17(source))!.variableDefinitions!;
  const definitions16 = graphql16.getOperationAST(graphql16.parse(source))!.variableDefinitions!;
  return [
    { name: 'graphql-js 17', run: () => {
      const result = getVariableValues(schema17, definitions17, variables);
      return result.variableValues ? { ok: true, value: result.variableValues.coerced } : result;
    } },
    { name: 'graphql-js 16', run: () => {
      const result = graphql16.getVariableValues(schema16, definitions16, variables);
      return 'coerced' in result ? { ok: true, value: result.coerced } : result;
    } },
  ];
}
