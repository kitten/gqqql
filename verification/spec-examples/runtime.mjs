import { expect } from 'vitest';
import { execute, subscribe } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { serialize } from '@gqqql/response';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

export function buildSchema(sdl) {
  const schema = schemaFromSDL(parseSchema(sdl));
  expect(validateSchema(schema)).toEqual([]);
  return schema;
}

function run(schema, source, options = {}) {
  return execute({ schema, document: parse(source), validate: true, ...options });
}

function executeExample(source, sdl, options) {
  return run(buildSchema(sdl), source, options);
}

async function messageEvent(source) {
  const schema = buildSchema(`
    type Query { unused: Boolean }
    type Subscription { newMessage(roomId: Int!): Message }
    type Message { sender: String text: String }
  `);
  const requestedRooms = [];
  const responses = await subscribe({
    schema,
    document: parse(source),
    validate: true,
    subscribeResolvers: {
      'Subscription.newMessage': async function* (_root, { roomId }) {
        requestedRooms.push(roomId);
        yield { newMessage: { sender: 'Hagrid', text: "You're a wizard!" } };
      },
    },
  });
  expect(responses[Symbol.asyncIterator]).toBeTypeOf('function');
  const iterator = responses[Symbol.asyncIterator]();
  const response = await iterator.next();
  expect(response.done).toBe(false);
  expect(await iterator.next()).toMatchObject({ done: true });
  expect(requestedRooms).toEqual([123]);
  return response.value;
}

async function collectFields(source) {
  const calls = [];
  const result = await executeExample(source, `
    type Query { a: A b: Int }
    type A { subfield1: Int subfield2: Int }
  `, {
    resolvers: {
      'Query.a': () => { calls.push('a'); return { subfield1: 1, subfield2: 2 }; },
      'Query.b': () => { calls.push('b'); return 3; },
    },
  });
  expect(calls.sort()).toEqual(['a', 'b']);
  expect(serialize(result)).toBe('{"data":{"a":{"subfield1":1,"subfield2":2},"b":3}}');
}

async function serialMutation(source) {
  const calls = [];
  const result = await executeExample(source, `
    type Query { unused: Boolean }
    type Mutation { changeTheNumber(newNumber: Int!): Number }
    type Number { theNumber: Int }
  `, {
    resolvers: {
      'Mutation.changeTheNumber': async (_root, { newNumber }) => {
        calls.push(['start', newNumber]);
        await Promise.resolve();
        calls.push(['finish', newNumber]);
        return { theNumber: newNumber };
      },
    },
  });
  expect(calls).toEqual([
    ['start', 1], ['finish', 1], ['start', 3], ['finish', 3], ['start', 2], ['finish', 2],
  ]);
  expect(result).not.toHaveProperty('errors');
  return result.data;
}

async function starWars(source, { required = false, failure, paths } = {}) {
  return executeExample('query Hero($episode: Episode) ' + source, `
    enum Episode { JEDI }
    type Query { hero(episode: Episode): Character }
    type Character { id: ID name: String${required ? '!' : ''} friends: [Character] }
  `, {
    variables: { episode: 'JEDI' },
    root: {
      hero: {
        id: '2001', name: 'R2-D2',
        friends: [{ id: '1000', name: 'Luke Skywalker' }, { id: '1002', name: 'Han Solo' }, { id: '1003', name: 'Leia Organa' }],
      },
    },
    resolvers: {
      'Character.name': (parent, _args, _context, field) => {
        paths?.push(field.path());
        if (parent.id === '1002' && failure) throw failure;
        return parent.name;
      },
    },
  });
}

function compareError(actual, expected) {
  const { locations: _locations, ...fields } = expected;
  expect(actual).toEqual({
    ...fields,
    extensions: { ...fields.extensions, coordinate: 'Character.name' },
  });
}

const nameError = 'Name for character with ID 1002 could not be fetched.';

// The dispatcher receives the same section-tagged examples as the language and
// schema tests. Cross-references use the numbers printed by the edition.
export const runtimeExamples = {
  async 203(source) {
    expect(await messageEvent(source)).toEqual({
      data: { newMessage: { sender: 'Hagrid', text: "You're a wizard!" } },
    });
  },
  async 204(source, lookup) {
    expect(await messageEvent(lookup(203))).toEqual(JSON.parse(source));
  },
  205: collectFields,
  206: collectFields,
  async 207(source) {
    expect(await executeExample(source, `
      type Query { birthday: Birthday address: Address }
      type Birthday { month: String }
      type Address { street: String }
    `, { root: { birthday: { month: 'February' }, address: { street: 'Frenchmen' } } })).toEqual({
      data: { birthday: { month: 'February' }, address: { street: 'Frenchmen' } },
    });
  },
  async 208(source) {
    const effect = [];
    expect(await executeExample(source, `
      type Query { unused: Boolean }
      type Mutation { changeBirthday(birthday: String!): Birthday changeAddress(address: String!): Address }
      type Birthday { month: String }
      type Address { street: String }
    `, {
      variables: { newBirthday: 'March', newAddress: 'Royal' },
      resolvers: {
        'Mutation.changeBirthday': async (_root, { birthday }) => {
          await Promise.resolve();
          effect.push(birthday);
          return { month: birthday };
        },
        'Mutation.changeAddress': (_root, { address }) => { effect.push(address); return { street: address }; },
      },
    })).toEqual({ data: { changeBirthday: { month: 'March' }, changeAddress: { street: 'Royal' } } });
    expect(effect).toEqual(['March', 'Royal']);
  },
  async 209(source) {
    expect(await serialMutation('mutation ' + source)).toEqual({
      first: { theNumber: 1 }, second: { theNumber: 3 }, third: { theNumber: 2 },
    });
  },
  async 210(source, lookup) {
    expect(await serialMutation('mutation ' + lookup(209))).toEqual(JSON.parse(source));
  },
  async 211(source) {
    const paths = [];
    const result = await starWars(source, { paths });
    expect(result).toEqual({
      data: { hero: { name: 'R2-D2', friends: [{ name: 'Luke Skywalker' }, { name: 'Han Solo' }, { name: 'Leia Organa' }] } },
    });
    expect(paths).toHaveLength(4);
    expect(paths).toEqual(expect.arrayContaining([
      ['hero', 'name'], ['hero', 'friends', 0, 'name'], ['hero', 'friends', 1, 'name'], ['hero', 'friends', 2, 'name'],
    ]));
  },
  async 212(source) {
    const result = await starWars(source, { failure: new Error(nameError) });
    expect(result.errors).toEqual([
      { message: nameError, path: ['hero', 'heroFriends', 1, 'name'], extensions: { coordinate: 'Character.name' } },
    ]);
  },
  async 213(source, lookup) {
    const expected = JSON.parse(source);
    const result = await starWars(lookup(212), { failure: new Error(expected.errors[0].message) });
    expect(result.data).toEqual(expected.data);
    expect(result.errors).toHaveLength(1);
    compareError(result.errors[0], expected.errors[0]);
  },
  async 214(source, lookup) {
    const expected = JSON.parse(source);
    const result = await starWars(lookup(212), { required: true, failure: new Error(expected.errors[0].message) });
    expect(result.data).toEqual(expected.data);
    expect(result.errors).toHaveLength(1);
    compareError(result.errors[0], expected.errors[0]);
  },
  async 215(source, lookup) {
    const expected = JSON.parse(source).errors[0];
    const failure = Object.assign(new Error(expected.message), { extensions: expected.extensions });
    const result = await starWars(lookup(212), { failure });
    expect(result.errors).toHaveLength(1);
    compareError(result.errors[0], expected);
  },
  async 216(source, lookup) {
    const { message, code, timestamp, ...example } = JSON.parse(source).errors[0];
    const failure = Object.assign(new Error(message), { code, timestamp });
    const result = await starWars(lookup(212), { failure });
    expect(result.errors).toHaveLength(1);
    compareError(result.errors[0], { message, ...example });
    expect(result.errors[0]).not.toHaveProperty('code');
    expect(result.errors[0]).not.toHaveProperty('timestamp');
  },
};
