import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { serialize } from '@gqqql/runner/response';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';

function overlap(width) {
  const schema = schemaFromSDL(parseSchema(`
    type Query { nodes: [Node!]! }
    interface Node { id: ID! }
    type Cat implements Node { id: ID! cat: Int! }
    type Dog implements Node { id: ID! dog: Int! }
    union Animal = Cat | Dog
  `));
  const aliases = Array.from({ length: width }, (_, i) => 'value' + i);
  const spreads = aliases.map(key => '...' + key + ' ' + '...' + key);
  const fragments = aliases.map((key, i) => {
    const type = i % 3 === 0 ? 'Cat' : i % 3 === 1 ? 'Dog' : 'Node';
    const field = type === 'Cat' ? 'cat' : type === 'Dog' ? 'dog' : 'id';
    return 'fragment ' + key + ' on ' + type + ' { ' + key + ': ' + field + ' }';
  });
  const source = 'query($skip: Boolean!) { nodes { ...Identity @skip(if: $skip) ' +
    'first: id ... on Animal { ' + spreads.join(' ') + ' ...Identity } tail: id } } ' +
    fragments.join(' ') + ' fragment Identity on Node { identity: id }';
  const document = parse(source);
  assert.deepEqual(validate(schema, document), []);
  const nodes = [
    { __typename: 'Cat', cat: 3, id: 'c' },
    { __typename: 'Dog', dog: 7, id: 'd' },
  ];
  function expected(skip) {
    return JSON.stringify({ data: { nodes: nodes.map(node => ({
      ...(!skip && { identity: node.id }),
      first: node.id,
      ...Object.fromEntries(aliases.flatMap((key, i) => {
        const choice = i % 3;
        return choice === 2 ? [[key, node.id]] : choice === 0 && node.cat !== undefined ? [[key, node.cat]] :
          choice === 1 && node.dog !== undefined ? [[key, node.dog]] : [];
      })),
      ...(skip && { identity: node.id }),
      tail: node.id,
    })) } });
  }
  const run = (document, skip) => execute({ schema, document, root: { nodes }, variables: { skip } });
  for (const skip of [true, false]) {
    assert.equal(serialize(run(document, skip)), expected(skip));
    assert.equal(serialize(run(parse(source), skip)), expected(skip));
  }
  let skip = false;
  return {
    workload: 'mixed abstract overlap ' + width,
    cases: [
      { name: 'warm execute', run: () => run(document, skip = !skip) },
      { name: 'cold parse execute', run: () => run(parse(source), skip = !skip) },
    ],
  };
}

export function* fragmentRoutingCases() {
  for (const width of [6, 384]) yield overlap(width);
}
