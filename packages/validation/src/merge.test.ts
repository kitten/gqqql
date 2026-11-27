import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, type Schema } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, it } from 'vitest';
import { checkFieldMerging } from './merge';

const schema = schemaFromSDL(parseSchema(`
  type Query { pet: Pet box: Box echo(filter: Filter, nums: [Int!], text: String): String }
  type Mutation { box: Box }
  type Subscription { box: Box }
  interface Named { name: String }
  type Dog implements Named { name: String volume: Int box: Box list: [[String!]!] }
  type Cat implements Named { name: String volume: Int box: Box list: [[String]!] }
  union Pet = Dog | Cat
  input Filter { a: Int b: Int }
  type Box { name: String label: String count: Int child: Box }
`));

function conflicts(source: string, against = schema) {
  const errors: { message: string; coordinate?: string }[] = [];
  checkFieldMerging(against, parse(source), (message, coordinate) => errors.push({ message, coordinate }));
  return errors;
}

describe('Spec §5.3.2', () => {
  it('checks unused fragments and reports a concrete field coordinate', () => {
    expect(conflicts('query { box { name } } fragment Bad on Box { key: name key: label }')).toEqual([
      {
        message: 'Fields with response name "key" conflict because "name" and "label" are different fields.',
        coordinate: 'Box.name',
      },
    ]);
  });

  it('uses each operation’s own root and keeps separate operations independent', () => {
    expect(conflicts('query A { x: pet {} } mutation B { x: box {} }')).toEqual([]);
    expect(conflicts('subscription S { box { x: name x: count } }')).toEqual([
      { message: 'Fields with response name "x" conflict because they have incompatible return types.', coordinate: 'Box.name' },
    ]);
  });

  it('compares __typename and fields from directive-only inline fragments', () => {
    expect(conflicts(`{
      pet {
        ... on Dog { ... @include(if: true) { key: __typename } }
        ... on Cat { key: volume }
      }
    }`)).toEqual([
      { message: 'Fields with response name "key" conflict because they have incompatible return types.', coordinate: 'Cat.volume' },
    ]);
  });

  it('checks nullability inside nested lists even on exclusive object parents', () => {
    expect(conflicts('{ pet { ... on Dog { list } ... on Cat { list } } }')).toHaveLength(1);
  });

  it('allows different field names under distinct object parents, including nested fields', () => {
    expect(conflicts(`{
      pet {
        ... on Dog { key: box { child { x: name } } }
        ... on Cat { key: box { child { x: label } } }
      }
    }`)).toEqual([]);
  });

  it('checks nested return shapes under exclusive object parents', () => {
    expect(conflicts(`{
      pet {
        ... on Dog { box { child { x: name } } }
        ... on Cat { box { child { x: count } } }
      }
    }`)).toHaveLength(1);
  });

  it('requires matching names when either immediate parent is an interface', () => {
    expect(conflicts('{ pet { ... on Named { x: name } ... on Cat { x: __typename } } }')).toHaveLength(1);
  });

  it('revisits an exclusive pair when it is also compared in a non-exclusive context', () => {
    expect(conflicts(`
      {
        pet { ... on Dog { box { ...A } } ... on Cat { box { ...B } } }
        box { ...B ...A }
      }
      fragment A on Box { x: name }
      fragment B on Box { x: label }
    `)).toHaveLength(1);
  });

  it('compares argument and object-field sets by name and ignores string notation', () => {
    expect(conflicts(`{
      echo(filter: { a: 1, b: 2 }, nums: [1, 2], text: "x")
      echo(text: """x""", nums: [1, 2], filter: { b: 2, a: 1 })
    }`)).toEqual([]);
  });

  it.each([
    ['[1, 2]', '[2, 1]'],
    ['[1]', '1'],
    ['$a', '$b'],
    ['null', '$a'],
  ])('distinguishes argument values %s and %s', (left, right) => {
    expect(conflicts(`{ echo(nums: ${left}) echo(nums: ${right}) }`)).toHaveLength(1);
  });

  it('terminates when a field pair leads back to itself through fragment cycles', () => {
    expect(conflicts(`
      { box { ...A ...B } }
      fragment A on Box { child { ...A } }
      fragment B on Box { child { ...B } }
    `)).toEqual([]);
  });

  it('reports one conflict across multiple paths, even with cyclic or missing spreads', () => {
    expect(conflicts(`
      query A { box { ...Left ...Right } }
      query B { box { ...Right ...Left } }
      fragment Left on Box { ...Left ...Missing x: name }
      fragment Right on Box { ...Left x: label }
    `)).toHaveLength(1);
  });

  it('checks nested shapes beyond the oracle model’s recursion bound', () => {
    const depth = 12;
    const nested = (leaf: string) => 'child { '.repeat(depth) + leaf + ' }'.repeat(depth);
    expect(conflicts(`{ box { ${nested('x: name')} } box { ${nested('x: count')} } }`)).toHaveLength(1);
  });
});

interface MergeVector {
  id: string;
  spec: string[];
  schema: string;
  document: string;
  violations?: { FieldSelectionMerging?: string[] };
}

const require = createRequire(import.meta.url);
const kitManifest = pathToFileURL(require.resolve('@0no-co/graphql-tla/package.json'));
const kit = JSON.parse(readFileSync(new URL('./kit/validate/vectors.json', kitManifest), 'utf8')) as {
  schemas: Record<string, string>;
  vectors: MergeVector[];
};
const schemas = new Map<string, Schema>();

it.each(kit.vectors.filter(vector => vector.spec.includes('5.3.2')))(
  'matches the graphql-tla verdict for $id',
  vector => {
    let against = schemas.get(vector.schema);
    if (!against) {
      against = schemaFromSDL(parseSchema(kit.schemas[vector.schema]));
      schemas.set(vector.schema, against);
    }
    expect(conflicts(vector.document, against).length > 0).toBe(Boolean(vector.violations?.FieldSelectionMerging?.length));
  },
);
