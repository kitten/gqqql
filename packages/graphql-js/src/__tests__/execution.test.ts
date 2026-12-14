import { expect, test } from 'vitest';
import {
  buildSchema, execute, executeSync, experimentalExecuteIncrementally, parse,
  type GraphQLInterfaceType, type GraphQLObjectType, type GraphQLResolveInfo,
} from '../index';

test('binds only hooks reachable through the selected operation and fragment conditions', () => {
  const unrelated = Array.from({ length: 64 }, (_, index) => 'Other' + index);
  const schema = buildSchema(`
    type Query { node: Node other: Other }
    interface Node { id: Int }
    type Item implements Node { id: Int }
    type Hidden implements Node { id: Int }
    interface Other { id: Int }
    ${unrelated.map(name => `type ${name} implements Other { id: Int }`).join('\n')}
  `);
  const document = parse(`
    query Current { node { ...Selected } }
    fragment Selected on Node { ... on Item { id } }
    query Other { other { id } }
  `);
  let reads = 0;
  const probe = { get() { reads++; return undefined; } };
  Object.defineProperty(schema.getType('Other'), 'resolveType', probe);
  for (const name of ['Hidden', ...unrelated]) {
    const fields = (schema.getType(name) as GraphQLObjectType).getFields();
    Object.defineProperty(fields.id, 'resolve', probe);
  }
  const rootValue = { node: { __typename: 'Item', id: 3 } };
  const request = { schema, document, rootValue, operationName: 'Current' };
  for (let run = 0; run < 2; run++) {
    expect(executeSync(request)).toEqual({ data: { node: { id: 3 } } });
    expect(reads).toBe(0);
  }
});

test.each(['resolveType', 'isTypeOf'])('overlapping executions retain their %s hooks, directive values and aliased paths', async hook => {
  const schema = buildSchema(`
    type Query { nodes: [Node] }
    interface Node { id: String }
    type A implements Node { id: String }
    type B implements Node { id: String }
  `);
  const document = parse(`query ($first: Boolean!) {
    list: nodes { one: id @include(if: $first) two: id @skip(if: $first) }
  }`);
  const node = schema.getType('Node') as GraphQLInterfaceType;
  const paths: GraphQLResolveInfo['path'][] = [];
  function run(first: boolean) {
    const name = first ? 'A' : 'B';
    if (hook === 'resolveType') node.resolveType = () => name;
    else for (const type of schema.getPossibleTypes(node)) type.isTypeOf = () => type.name === name;
    return execute({
      schema, document, variableValues: { first }, rootValue: { nodes: Promise.resolve([{}]) },
      fieldResolver(source, _args, _context, info) {
        if (info.fieldName === 'nodes') return source.nodes;
        paths.push(info.path);
        return info.path.typename;
      },
    });
  }
  expect(await Promise.all([run(true), run(false)])).toEqual([
    { data: { list: [{ one: 'A' }] } }, { data: { list: [{ two: 'B' }] } },
  ]);
  expect(paths).toHaveLength(2);
  for (const path of paths) {
    expect(path.key).toBe(path.typename === 'A' ? 'one' : 'two');
    expect(path.prev).toEqual({ key: 0, typename: undefined, prev: { key: 'list', typename: 'Query', prev: undefined } });
  }
  expect(paths[0].prev).not.toBe(paths[1].prev);
});

test('keeps staged and ordinary binding separate on the same readonly document', async () => {
  const schema = buildSchema('type Query { a: Int b: Int }');
  const document = parse('{ a ... @defer { b } }');
  const request = { schema, document, rootValue: { a: 1, b: 2 } };
  expect(executeSync(request)).toEqual({ data: { a: 1, b: 2 } });
  const delivery = await experimentalExecuteIncrementally(request);
  if (!('subsequentResults' in delivery)) throw new Error('Expected staged delivery');
  expect(delivery.initialResult.data).toEqual({ a: 1 });
  expect((await delivery.subsequentResults.next()).value).toMatchObject({ incremental: [{ data: { b: 2 } }] });
  expect(executeSync(request)).toEqual({ data: { a: 1, b: 2 } });
});

test('finishes adapted arrays in the initial payload when the stream prefix covers them', async () => {
  const schema = buildSchema('enum Color { RED } type Query { colors: [Color] }');
  for (const colors of [[], ['RED']]) {
    const document = parse('{ colors @stream(initialCount: ' + colors.length + ') }');
    expect(await experimentalExecuteIncrementally({ schema, document, rootValue: { colors } }))
      .toEqual({ data: { colors } });
  }
});
