import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { expect } from 'vitest';
import { specCases, specFixture } from './helpers.mjs';

function introspect(sdl, source, expected) {
  const schema = schemaFromSDL(parseSchema(sdl));
  expect(validateSchema(schema)).toEqual([]);
  expect(execute({ schema, document: parse(source), validate: true })).toEqual({ data: expected });
}

function user(sdl, source, response) {
  introspect('type Query { user: User }\nscalar Date\n' + sdl, source, JSON.parse(response));
}

specCases('4', {
  103: ({ code }) => user(code, specFixture(104), specFixture(105)),
  104: ({ code }) => user(specFixture(103), code, specFixture(105)),
  105: ({ code }) => user(specFixture(103), specFixture(104), code),
  106: ({ code }) => introspect('type Query { locate(point: Point): Boolean }\n' + code,
    '{ __type(name: "Point") { kind name inputFields { name type { kind name } } } }', {
      __type: {
        kind: 'INPUT_OBJECT', name: 'Point', inputFields: [
          { name: 'x', type: { kind: 'SCALAR', name: 'Int' } },
          { name: 'y', type: { kind: 'SCALAR', name: 'Int' } },
        ],
      },
    }),
});
