import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { expect } from 'vitest';
import { specCases, specFixture } from './helpers.mjs';

function overview(query, response) {
  const schema = schemaFromSDL(parseSchema('type Query { user(id: Int!): User } type User { name: String }'));
  const root = { user: ({ id }) => id === 4 ? { name: 'Mark Zuckerberg' } : null };
  expect(execute({ schema, document: parse(query), root, validate: true })).toEqual({ data: JSON.parse(response) });
}

specCases('1', {
  1: ({ code }) => overview(code, specFixture(2)),
  2: ({ code }) => overview(specFixture(1), code),
});
