import { Kind } from '@gqqql/ast';
import { parse } from '@gqqql/query-parser';
import { expect, it } from 'vitest';
import { buildTestSchema } from '../../../../verification/helpers/schema';
import { collectFields, plan } from '../plan';

const schema = buildTestSchema(`
  type Query { row: Row rows: [Row] }
  type Row { a: Int b: Int next: Row }
`);
const document = parse(`
  query($show: Boolean!) {
    row { first: next { same: a } first: next { ...Bits } ... on Row { second: next { same: b } } }
    row { alias: a @skip(if: $show) ...Bits @include(if: $show) }
  }
  fragment Bits on Row { b @include(if: $show) }
`);

it('collects repeated keys together and keeps aliases in separate response groups', () => {
  const operation = plan(schema, document);
  const variables = { show: true };
  const [row] = collectFields(operation, operation.root, operation.rootType, variables);
  const type = operation.schema.types.get('Row')!;
  if (type.kind !== Kind.ObjectType) throw Error();
  const children = collectFields(operation, row.children!, type, variables);
  expect(children.map(field => [field.name, field.responseKey])).toEqual([
    ['next', 'first'],
    ['next', 'second'],
    ['b', 'b'],
  ]);
  expect(children[0].mergedNodes).toHaveLength(2);
  expect(
    children
      .slice(0, 2)
      .map(field =>
        collectFields(operation, field.children!, type, variables).map(child => child.name),
      ),
  ).toEqual([['a', 'b'], ['b']]);
});
