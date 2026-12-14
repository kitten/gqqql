// @ref LLP 0011#variable-and-argument-adaptation
import { expect, test } from 'vitest';
import { buildSchema, executeSync, parse, type GraphQLEnumType } from '../index';

test('adapts supplied enum paths without traversing omitted type chains or recursing through variables', () => {
  const count = 7000;
  const inputs = Array.from({ length: count }, (_, i) => 'input I' + i + ' { next: I' + (i + 1) + ' }');
  const nested = '['.repeat(count) + 'Int' + ']'.repeat(count);
  const schema = buildSchema(inputs.join(' ') + ' input I' + count + ' { color: Color } ' +
    'enum Color { RED } input Node { next: Node color: Color } type Query { value(unused: I0 node: Node list: ' + nested + '): Int }');
  (schema.getType('Color') as GraphQLEnumType).getValue('RED')!.value = 7;
  let node: object = { color: 'RED' };
  for (let i = 0; i < count; i++) node = { next: node };
  schema.getQueryType()!.getFields().value.resolve = (_, args) => {
    let cursor = args.node;
    for (let i = 0; i < count; i++) cursor = cursor.next;
    return cursor.color;
  };
  const document = parse('query($n: Node) { value(unused: {} node: $n) }');
  expect(executeSync({ schema, document, variableValues: { n: node } })).toEqual({ data: { value: 7 } });
});
