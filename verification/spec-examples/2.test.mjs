import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse, parseValue } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { expect } from 'vitest';
import { specCases, specFixture } from './helpers.mjs';

const sdl = `
  type Query {
    user(id: Int, handle: String): User
    picture(width: Int, height: Int): String
    profiles(handles: [String!]!): [Profile]
    nearestThing(location: Position): String
  }
  input Position { lon: Float, lat: Float }
  interface Profile { handle: String }
  type User implements Profile {
    handle: String, id: Int, name: String, firstName: String, lastName: String, birthday: String
    profilePic(size: Int, width: Int, height: Int): String
    friends(first: Int): [User], mutualFriends(first: Int): [User], count: Int
  }
  type Page implements Profile { handle: String, likers: Count }
  type Count { count: Int }
`;
const schema = schemaFromSDL(parseSchema(sdl));
const profileSchema = schemaFromSDL(parseSchema(sdl.replace('friends(first: Int): [User]', 'friends: Count')));
const user = {
  id: 4, name: 'Mark Zuckerberg', firstName: 'Mark', lastName: 'Zuckerberg', birthday: '1984-05-14',
  profilePic: ({ size, width, height }) => size ? `https://cdn.site.io/pic-4-${size}.jpg` : `${width}x${height}`,
};
const root = {
  user: ({ id, handle }) => id === 4 || handle === 'zuck'
    ? { ...user, friends: [user], mutualFriends: [user] }
    : null,
  picture: ({ width, height }) => `${width}x${height}`,
  profiles: ({ handles }) => handles.map(handle => handle === 'zuck'
    ? { __typename: 'User', handle, friends: { count: 1234 } }
    : { __typename: 'Page', handle, likers: { count: 90234512 } }),
  nearestThing: ({ location: { lon, lat } }) => `${lon},${lat}`,
};

function run(source, variables, selectedSchema = schema) {
  const result = execute({ schema: selectedSchema, document: parse(source), root, variables, validate: true });
  expect(result.errors).toBeUndefined();
  return result.data;
}

function selection(source) {
  return parse(source).definitions[0].selectionSet.selections;
}

function fieldNames(fields) {
  return fields.map(field => field.name);
}

function stringArgument(source) {
  return selection(source)[0].arguments[0].value.value;
}

function matchesResponse(query, response, selectedSchema) {
  expect(run(query, undefined, selectedSchema)).toEqual(JSON.parse(response));
}

function profileVariables(query, variables) {
  expect(run(query, variables).user.profilePic).toBe('https://cdn.site.io/pic-4-60.jpg');
}

specCases('2', {
  3: ({ code }) => {
    const [operation, fragment] = parse(code).definitions;
    expect(operation).toMatchObject({ name: 'GetTimeMachineStatus', operation: 'query' });
    expect(operation.description.value).toContain('space-time continuum');
    expect(operation.variables.map(variable => [variable.name, variable.description.value])).toEqual([
      ['machineId', 'The unique serial number of the time machine to inspect.'],
      ['year', 'The year to check the status for.'],
    ]);
    expect(fragment).toMatchObject({ name: 'TimeMachineDetails', typeCondition: 'TimeMachine' });
    expect(fragment.description.value).toContain('its operator');
  },
  4: ({ code }) => {
    const [operation] = parse(code).definitions;
    expect(operation).toMatchObject({ name: null, operation: 'mutation' });
    expect(operation.description.value).toContain('"liked"');
    expect(fieldNames(operation.selectionSet.selections)).toEqual(['likeStory']);
  },
  5: ({ code }) => expect(parse(code).definitions).toEqual(parse('query { field }').definitions),
  6: ({ code }) => expect(fieldNames(selection(code))).toEqual(['id', 'firstName', 'lastName']),
  7: ({ code }) => {
    const [me] = selection(code);
    expect(fieldNames(me.selectionSet.selections)).toEqual(['id', 'firstName', 'lastName', 'birthday', 'friends']);
    expect(fieldNames(me.selectionSet.selections[3].selectionSet.selections)).toEqual(['month', 'day']);
    expect(fieldNames(me.selectionSet.selections[4].selectionSet.selections)).toEqual(['name']);
  },
  8: ({ code }) => {
    const [current, identified] = parse(code).definitions;
    expect(current.selectionSet.selections[0]).toMatchObject({ name: 'me', arguments: [] });
    expect(identified.selectionSet.selections[0]).toMatchObject({
      name: 'user', arguments: [{ name: 'id', value: { kind: Kind.Int, value: '4' } }],
    });
  },
  9: ({ code }) => expect(run(code).user.profilePic).toBe('https://cdn.site.io/pic-4-100.jpg'),
  10: ({ code }) => expect(run(code).user.profilePic).toBe('100x50'),
  11: ({ code }) => expect(run(code)).toEqual({ picture: '200x100' }),
  12: ({ code }) => expect(run(code)).toEqual(run(specFixture(11))),
  13: ({ code }) => matchesResponse(code, specFixture(14)),
  14: ({ code }) => matchesResponse(specFixture(13), code),
  15: ({ code }) => matchesResponse(code, specFixture(16)),
  16: ({ code }) => matchesResponse(specFixture(15), code),
  17: ({ code }) => {
    const result = run(code).user;
    expect(result.friends).toEqual([{ id: 4, name: user.name, profilePic: 'https://cdn.site.io/pic-4-50.jpg' }]);
    expect(result.mutualFriends).toEqual(result.friends);
  },
  18: ({ code }) => expect(run(code + specFixture(19))).toEqual(run(specFixture(17))),
  19: ({ code }) => {
    expect(parse(code).definitions[0]).toMatchObject({
      name: 'friendProfile', typeCondition: 'User', description: { value: expect.stringContaining("friend's profile") },
    });
    expect(run(specFixture(18) + code)).toEqual(run(specFixture(17)));
  },
  20: ({ code }) => expect(run(code)).toEqual(run(specFixture(17))),
  21: ({ code }) => matchesResponse(code, specFixture(22), profileSchema),
  22: ({ code }) => matchesResponse(specFixture(21), code, profileSchema),
  23: ({ code }) => matchesResponse(code, specFixture(22), profileSchema),
  24: ({ code }) => {
    expect(validate(schema, parse(code))).toContainEqual(expect.objectContaining({
      coordinate: '@include(if:)', message: expect.stringContaining('Variable $expandedInfo'),
    }));
    // Supply a non-null default to isolate the example’s inline-fragment behavior.
    const document = code.replace('$expandedInfo: Boolean', '$expandedInfo: Boolean = false');
    expect(run(document, { expandedInfo: false }).user).toEqual({ id: 4, name: user.name });
    expect(run(document, { expandedInfo: true }).user).toEqual({
      id: 4, name: user.name, firstName: user.firstName, lastName: user.lastName, birthday: user.birthday,
    });
  },
  25: ({ code }) => expect(stringArgument(code)).toBe(stringArgument(specFixture(26))),
  26: ({ code }) => expect(stringArgument(code)).toBe('Hello,\n  World!\n\nYours,\n  GraphQL.'),
  27: ({ code }) => {
    expect(parseValue(code)).toMatchObject({ kind: Kind.String, block: true, value: code.split('\n').slice(1, 3).join('\n') });
  },
  // The surrounding prose recommends a style. Both spellings are legal StringValues.
  28: ({ code }) => {
    expect(parseValue(code)).toMatchObject({ kind: Kind.String, block: true, value: code.trim().slice(3, -3) });
  },
  29: ({ code }) => {
    const [explicit, omitted] = selection(code);
    expect(explicit.arguments).toMatchObject([{ name: 'arg', value: { kind: Kind.Null } }]);
    expect(omitted.arguments).toEqual([]);
  },
  30: ({ code }) => expect(run(code)).toEqual({ nearestThing: '12.43,-53.211' }),
  31: ({ code }) => expect(run(code)).toEqual(run(specFixture(30))),
  32: ({ code }) => {
    expect(parse(code).definitions[0].variables[0].description.value).toContain('profile picture');
    profileVariables(code, { devicePicSize: 60 });
  },
  33: ({ code }) => profileVariables(specFixture(32), JSON.parse(code)),
  34: ({ code }) => {
    expect(fieldNames(parseSchema(code).definitions[0].directives)).toEqual(['addExternalFields', 'excludeField']);
  },
  35: ({ code }) => {
    expect(fieldNames(parseSchema(code).definitions[0].directives)).toEqual(['excludeField', 'addExternalFields']);
  },
});
