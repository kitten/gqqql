import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives, schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, it } from 'vitest';
import { specifiedRules, validate } from '../index';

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
  return validate(against, parse(source), { rules: [specifiedRules.fieldSelectionMerging] });
}

describe('Spec §5.3.2', () => {
  it.each([
    ['{ box { title: name other: name child { count } } }', 0],
    ['{ box { x: name x: label } }', 1],
    ['{ box { child { name label x: count x: name } } }', 1],
    ['{ box { child { ...A ...B } } } fragment A on Box { x: name } fragment B on Box { x: label }', 1],
    ['{ box { x: name ... { x: label } } }', 1],
    ['{ box { name } } fragment Bad on Box { x: name x: label }', 1],
    ['{ missing box { x: name x: label y: name y: count } } fragment Cycle on Box { ...Cycle }', 2],
  ])('keeps the default and configured merge diagnostics in order for %s', (source, conflictCount) => {
    const document = parse(source);
    const rules = Object.values(specifiedRules);
    const expected = validate(schema, document, { rules });
    expect(expected.filter(error => error.message.startsWith('Fields with response name'))).toHaveLength(conflictCount);
    expect(validate(schema, document)).toEqual(expected);
    expect(validate(withIncrementalDirectives(schema), document)).toEqual(expected);
    for (let maxErrors = 1; maxErrors < expected.length; maxErrors++) {
      expect(validate(schema, document, { maxErrors })).toEqual(expected.slice(0, maxErrors));
    }
  });

  it('compares each occurrence even when definitions reuse the same field nodes', () => {
    const document = parse('{ x: echo x: pet }');
    const repeated = { ...document, definitions: [document.definitions[0], document.definitions[0]] };
    const errors = validate(schema, repeated, { rules: [specifiedRules.fieldSelectionMerging] });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toEqual(errors[1]);
  });

  it('keeps interleaved pairs distinct within one scope', () => {
    expect(conflicts('{ x: echo y: echo y: pet x: pet }').map(issue => issue.message)).toEqual([
      'Fields with response name "x" conflict because they have incompatible return types.',
      'Fields with response name "y" conflict because they have incompatible return types.',
    ]);
  });

  it.each(['x: name', 'x: name a: name b: label c: count'])('materializes leaves for parent pairs and spreads: %s', leaves => {
    for (const source of [
      '{ box { ' + leaves + ' } box { x: label } }',
      '{ box { x: label ...Fields } } fragment Fields on Box { ' + leaves + ' }',
    ]) {
      let pairs = 0;
      const issues = validate(schema, parse(source), {
        rules: [specifiedRules.fieldSelectionMerging], compareFields: () => pairs++,
      });
      expect(issues).toHaveLength(1);
      expect(issues[0].message).toContain('Fields with response name "x" conflict');
      expect(pairs).toBe(source.includes('...') ? 1 : 2);
    }
  });

  it('reports field shape before descendant and argument diagnostics', () => {
    const document = parse('{ box { count { name } missing child(extra: 1) } }');
    const errors = validate(schema, document, { rules: Object.values(specifiedRules) });
    expect(errors.map(error => error.message)).toEqual([
      'Leaf field count must not have a selection set.',
      'Field name is not defined on Int.',
      'Field missing is not defined on Box.',
      'Field child requires a selection set.',
      'Unknown argument extra.',
    ]);
    expect(validate(schema, document)).toEqual(errors);
    for (let maxErrors = 1; maxErrors < errors.length; maxErrors++) {
      expect(validate(schema, document, { maxErrors })).toEqual(errors.slice(0, maxErrors));
    }
  });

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

  it('charges each field pair before its memo can skip a repeated comparison', () => {
    const document = parse(`
      { first: box { ...A ...B } second: box { ...B ...A } }
      fragment A on Box { child { ...C } }
      fragment B on Box { child { ...C } }
      fragment C on Box { name }
    `);
    const events: string[] = [];
    expect(validate(schema, document, {
      rules: [specifiedRules.fieldSelectionMerging], compareFields: () => events.push('comparison'),
    })).toEqual([]);
    expect(events).toEqual(['comparison', 'comparison', 'comparison']);
  });

  it('charges and reports independently for each configured merge check', () => {
    const document = parse(`
      { first: box { ...A ...B } second: box { ...A ...B } }
      fragment A on Box { name }
      fragment B on Box { name: label }
    `);
    const rule = specifiedRules.fieldSelectionMerging;
    let comparisons = 0;
    const errors = validate(schema, document, { rules: [rule, rule], compareFields: () => comparisons++ });
    expect(comparisons).toBe(2);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toEqual(errors[1]);
  });

  it('merges children across matching parents and reopens independent nested scopes', () => {
    const doc = parse(`{
      first: box { child { x: name } child { x: label } }
      second: box { name }
      third: box { child { y: label y: count } }
    }`);
    let comparisons = 0;
    const issues = validate(schema, doc, {
      rules: [specifiedRules.fieldSelectionMerging], compareFields: () => comparisons++,
    });
    expect(comparisons).toBe(3);
    expect(issues.map(issue => issue.coordinate)).toEqual(['Box.name', 'Box.label']);
  });

  it('shares spread-only scopes after visiting them through a parent', () => {
    const document = parse(`
      { box { ...A ...B } }
      fragment A on Box { ...C }
      fragment B on Box { ...C }
      fragment C on Box { name name }
    `);
    const work: number[] = [];
    let comparisons = 0;
    validate(schema, document, {
      rules: [specifiedRules.fieldSelectionMerging], compareFields: () => comparisons++, flattenFields: units => work.push(units),
    });
    expect(work).toEqual([3, 2, 2, 3, 2, 3, 2]);
    expect(comparisons).toBe(3);
  });

  it('reports flattened selections and scanned scope pairs to the work hook', () => {
    const document = parse(`
      { first: box { name ...A } second: box { ...A } first: box { label } }
      fragment A on Box { name name count }
    `);
    const work: number[] = [];
    let comparisons = 0;
    validate(schema, document, {
      rules: [specifiedRules.fieldSelectionMerging], compareFields: () => comparisons++, flattenFields: units => work.push(units),
    });
    expect(work).toEqual([3, 4, 2, 2, 4]);
    expect(comparisons).toBe(6);
  });

  it('reports one conflict across multiple paths, even with cyclic or missing spreads', () => {
    expect(conflicts(`
      query A { box { ...Left ...Right } }
      query B { box { ...Right ...Left } }
      fragment Left on Box { ...Left ...Missing x: name }
      fragment Right on Box { ...Left x: label }
    `)).toHaveLength(1);
  });

  it('keeps scopes 32 slots apart distinct and resets visitation between collections', () => {
    const fragments = Array.from({ length: 33 }, (_, index) =>
      'fragment F' + index + ' on Box { ' +
      (index === 0 ? 'x: name' : index === 32 ? 'y: name ...F0' : 'name') + ' }',
    );
    expect(conflicts(`
      query A { box { ...F0 ...F32 y: label } }
      query B { box { ...F32 x: label } }
      ${fragments.join('\n')}
    `).map(error => error.message)).toEqual([
      'Fields with response name "y" conflict because "label" and "name" are different fields.',
      'Fields with response name "x" conflict because "label" and "name" are different fields.',
    ]);
  });

  it('checks nested shapes beyond the oracle model’s recursion bound', () => {
    const depth = 12;
    const nested = (leaf: string) => 'child { '.repeat(depth) + leaf + ' }'.repeat(depth);
    expect(conflicts(`{ box { ${nested('x: name')} } box { ${nested('x: count')} } }`)).toHaveLength(1);
  });
});

it('bounds standalone merge expansion across independent scopes sharing a fragment', () => {
  const operations = Array.from({ length: 512 }, (_, i) =>
    `query Q${i} { ...F${i} } fragment F${i} on Query { ...Tail }`);
  const fields = Array.from({ length: 1024 }, (_, i) => `f${i}: echo`);
  const document = parse(operations.join(' ') + ' fragment Tail on Query { ' + fields.join(' ') + ' }');
  for (const rules of [undefined, [specifiedRules.fieldSelectionMerging]]) {
    expect(validate(schema, document, { rules })).toEqual([{ message: 'Validation aborted.' }]);
  }
});
