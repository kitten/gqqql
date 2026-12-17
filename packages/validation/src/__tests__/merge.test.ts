import { parse } from '@gqqql/query-parser';
import { withIncrementalDirectives, schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, it, vi } from 'vitest';
import { validate } from '../internal';
import { specifiedRules } from '../index';
import { policy } from './policy';

const schema = schemaFromSDL(
  parseSchema(`
  type Query { pet: Pet box: Box echo(filter: Filter, nums: [Int!], text: String): String }
  type Mutation { box: Box }
  type Subscription { box: Box }
  interface Named { name: String }
  type Dog implements Named { name: String volume: Int box: Box list: [[String!]!] }
  type Cat implements Named { name: String volume: Int box: Box list: [[String]!] }
  union Pet = Dog | Cat
  input Filter { a: Int b: Int }
  type Box { name: String label: String count: Int child: Box }
`),
);

const interfaceSchema = schemaFromSDL(
  parseSchema(`
    type Query { pet: Pet }
    interface Pet { box: Box }
    type Dog implements Pet { box: Box }
    type Cat implements Pet { box: Box other: Box }
    type Box { name: String label: String count: Int }
  `),
);

function conflicts(source: string, against = schema) {
  return validate(against, parse(source), { rules: [specifiedRules.fieldSelectionMerging] });
}

function checkAliasProbes(source: string, count: number) {
  const document = parse(source);
  const probes = vi.spyOn(Map.prototype, 'has');
  try {
    const issues = validate(schema, document, { rules: [specifiedRules.fieldSelectionMerging] });
    const aliases = probes.mock.calls.filter(
      ([key]) => typeof key === 'string' && /^a\d+$/.test(key),
    );
    expect(aliases.length).toBeLessThan(count * 16);
    return issues;
  } finally {
    probes.mockRestore();
  }
}

function checkComparisons(
  document: ReturnType<typeof parse>,
  count: number,
  rules = [specifiedRules.fieldSelectionMerging],
) {
  const run = (limit: number) =>
    validate(schema, document, { rules, admission: policy(Infinity, limit) });
  expect(run(count - 1)).toEqual([
    {
      message: 'GraphQL document exceeds maxFieldMergeComparisons.',
      extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
    },
  ]);
  return run(count);
}

describe('Spec §5.3.2', () => {
  it.each(['...', 'child'])(
    'indexes pairs of %s aliases without probing every sibling per name',
    prefix => {
      const count = 128;
      const fields = Array.from(
        { length: count },
        (_, i) => `${prefix} { a${i}: name } ${prefix} { a${i}: name }`,
      );
      const source = `{ box { ${fields.join(' ')} ${prefix} { last: name } ${prefix} { last: label } } }`;
      expect(checkAliasProbes(source, count)).toEqual([
        {
          message:
            'Fields with response name "last" conflict because "name" and "label" are different fields.',
          coordinate: 'Box.name',
        },
      ]);
    },
  );

  it('checks known descendant shapes through a missing parent type', () => {
    const against = schemaFromSDL(
      parseSchema(`
      type Query { pet: Pet }
      union Pet = Cat | Dog
      type Cat { box: Box }
      type Dog { box: Box }
      type Box { child: Box a: Int b: String }
    `),
    );
    expect(
      conflicts(
        `{ pet {
      ... on Cat { box { child { v: a } } }
      ... on Dog { box { child: missing { ... on Box { v: b } } } }
    } }`,
        against,
      ),
    ).toEqual([
      {
        message:
          'Fields with response name "v" conflict because they have incompatible return types.',
        coordinate: 'Box.a',
      },
    ]);
  });

  it.each(['... on Query { x: f }', '...T', '... { ... { x: f } }'])(
    'keeps %s before a later direct field in diagnostics',
    first => {
      const against = schemaFromSDL(parseSchema('type Query { f: Int g: Int }'));
      const fragment = first === '...T' ? 'fragment T on Query { x: f }' : '';
      expect(conflicts(`{ ${first} x: g } ${fragment}`, against)).toEqual([
        {
          message:
            'Fields with response name "x" conflict because "f" and "g" are different fields.',
          coordinate: 'Query.f',
        },
      ]);
    },
  );

  it.each([
    ['{ box { title: name other: name child { count } } }', 0],
    ['{ box { x: name x: label } }', 1],
    ['{ box { child { name label x: count x: name } } }', 1],
    [
      '{ box { child { ...A ...B } } } fragment A on Box { x: name } fragment B on Box { x: label }',
      1,
    ],
    ['{ box { x: name ... { x: label } } }', 1],
    ['{ box { name } } fragment Bad on Box { x: name x: label }', 1],
    ['{ missing box { x: name x: label y: name y: count } } fragment Cycle on Box { ...Cycle }', 2],
  ])(
    'keeps the default and configured merge diagnostics in order for %s',
    (source, conflictCount) => {
      const document = parse(source);
      const rules = Object.values(specifiedRules);
      const expected = validate(schema, document, { rules });
      expect(
        expected.filter(error => error.message.startsWith('Fields with response name')),
      ).toHaveLength(conflictCount);
      expect(validate(schema, document)).toEqual(expected);
      expect(validate(withIncrementalDirectives(schema), document)).toEqual(expected);
      for (let maxErrors = 1; maxErrors < expected.length; maxErrors++) {
        expect(validate(schema, document, { maxErrors })).toEqual(expected.slice(0, maxErrors));
      }
    },
  );

  it('compares each occurrence even when definitions reuse the same field nodes', () => {
    const document = parse('{ x: echo x: pet }');
    const repeated = {
      ...document,
      definitions: [document.definitions[0], document.definitions[0]],
    };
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

  it.each(['x: name', 'x: name a: name b: label c: count'])(
    'materializes leaves for parent pairs and spreads: %s',
    leaves => {
      for (const source of [
        '{ box { ' + leaves + ' } box { x: label } }',
        '{ box { x: label ...Fields } } fragment Fields on Box { ' + leaves + ' }',
      ]) {
        const issues = checkComparisons(parse(source), source.includes('...') ? 2 : 4);
        expect(issues).toHaveLength(1);
        expect(issues[0].message).toContain('Fields with response name "x" conflict');
      }
    },
  );

  it.each([
    '{ child { x: value(n: 1) x: value(n: 2) } child { x: text } }',
    '{ child { x: text } child { x: value(n: 1) x: value(n: 2) } }',
    '{ child { x: value(n: 1) ...F } child { x: text } } fragment F on Query { x: value(n: 2) }',
  ])('checks all merged child shapes before a local argument conflict in %s', source => {
    const against = schemaFromSDL(
      parseSchema('type Query { child: Query value(n: Int): Int text: String }'),
    );
    for (const rules of [undefined, [specifiedRules.fieldSelectionMerging]]) {
      const issues = validate(against, parse(source), { rules, maxErrors: 1 });
      expect(issues.map(issue => issue.message)).toEqual([
        'Fields with response name "x" conflict because they have incompatible return types.',
      ]);
    }
  });

  it('preserves an earlier local-only conflict when grouping merged children', () => {
    const doc = parse('{ box { first: name first: label later: name } box { later: count } }');
    const issues = validate(schema, doc, { maxErrors: 1 });
    expect(issues[0].message).toContain('response name "first"');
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
    expect(
      conflicts('query { box { name } } fragment Bad on Box { key: name key: label }'),
    ).toEqual([
      {
        message:
          'Fields with response name "key" conflict because "name" and "label" are different fields.',
        coordinate: 'Box.name',
      },
    ]);
  });

  it('uses each operation’s own root and keeps separate operations independent', () => {
    expect(conflicts('query A { x: pet {} } mutation B { x: box {} }')).toEqual([]);
    expect(conflicts('subscription S { box { x: name x: count } }')).toEqual([
      {
        message:
          'Fields with response name "x" conflict because they have incompatible return types.',
        coordinate: 'Box.name',
      },
    ]);
  });

  it('compares __typename and fields from directive-only inline fragments', () => {
    expect(
      conflicts(`{
      pet {
        ... on Dog { ... @include(if: true) { key: __typename } }
        ... on Cat { key: volume }
      }
    }`),
    ).toEqual([
      {
        message:
          'Fields with response name "key" conflict because they have incompatible return types.',
        coordinate: 'Cat.volume',
      },
    ]);
  });

  it('checks nullability inside nested lists even on exclusive object parents', () => {
    expect(conflicts('{ pet { ... on Dog { list } ... on Cat { list } } }')).toHaveLength(1);
  });

  it('allows different field names under distinct object parents, including nested fields', () => {
    expect(
      conflicts(`{
      pet {
        ... on Dog { key: box { child { x: name } } }
        ... on Cat { key: box { child { x: label } } }
      }
    }`),
    ).toEqual([]);
  });

  it('checks nested return shapes under exclusive object parents', () => {
    expect(
      conflicts(`{
      pet {
        ... on Dog { box { child { x: name } } }
        ... on Cat { box { child { x: count } } }
      }
    }`),
    ).toHaveLength(1);
  });

  it('joins an interface selection to each object without joining the objects to one another', () => {
    const source = (shared: string, cat: string) => `{
      pet {
        box { ${shared} }
        ... on Dog { box { x: name } }
        ... on Cat { box { x: ${cat} } }
      }
    }`;
    expect(conflicts(source('count', 'label'), interfaceSchema)).toEqual([]);
    expect(conflicts(source('x: name', 'label'), interfaceSchema)).toHaveLength(1);
    expect(conflicts(source('count', 'count'), interfaceSchema)).toEqual([
      {
        message:
          'Fields with response name "x" conflict because they have incompatible return types.',
        coordinate: 'Box.name',
      },
    ]);
  });

  it('reports a field-name conflict with an overlapping witness', () => {
    expect(
      conflicts(
        `{ pet {
          ... on Dog { box { name } }
          ... on Cat { box: other { name } }
          ... on Pet { box { name } }
        } }`,
        interfaceSchema,
      ),
    ).toEqual([
      {
        message:
          'Fields with response name "box" conflict because "other" and "box" are different fields.',
        coordinate: 'Cat.other',
      },
    ]);
  });

  it.each(['x: name x: label', 'x: missing x: name', 'x: name x: name(arg: 1)'])(
    'checks all known shapes before names and arguments for %s',
    fields => {
      expect(conflicts(`{ box { ${fields} x: count } }`)).toEqual([
        {
          message:
            'Fields with response name "x" conflict because they have incompatible return types.',
          coordinate: 'Box.name',
        },
      ]);
    },
  );

  it('requires matching names when either immediate parent is an interface', () => {
    expect(
      conflicts('{ pet { ... on Named { x: name } ... on Cat { x: __typename } } }'),
    ).toHaveLength(1);
  });

  it('revisits an exclusive pair when it is also compared in a non-exclusive context', () => {
    expect(
      conflicts(`
      {
        pet { ... on Dog { box { ...A } } ... on Cat { box { ...B } } }
        box { ...B ...A }
      }
      fragment A on Box { x: name }
      fragment B on Box { x: label }
    `),
    ).toHaveLength(1);
  });

  it('compares argument and object-field sets by name and ignores string notation', () => {
    expect(
      conflicts(`{
      echo(filter: { a: 1, b: 2 }, nums: [1, 2], text: "x")
      echo(text: """x""", nums: [1, 2], filter: { b: 2, a: 1 })
    }`),
    ).toEqual([]);
  });

  it('charges repeated argument text when two fields are compared directly', () => {
    const text = 'a'.repeat(250_000);
    expect(conflicts(`{ echo(text: "${text}") echo(text: "${text}") }`)).toEqual([
      { message: 'Validation aborted.' },
    ]);
  });

  it('rejects duplicate input fields in either operand order', () => {
    const forward = '{ echo(filter: { a: 1 a: 1 }) echo(filter: { a: 1 b: 2 }) }';
    const reverse = '{ echo(filter: { a: 1 b: 2 }) echo(filter: { a: 1 a: 1 }) }';
    expect(conflicts(forward)).toHaveLength(1);
    expect(conflicts(reverse)).toHaveLength(1);
  });

  it('preserves authored order when both input objects have duplicate names', () => {
    const a = 'echo(filter: { a: 1 b: 3 a: 2 })';
    const b = 'echo(filter: { a: 1 a: 2 b: 3 })';
    for (const fields of [`${a} ${b}`, `${b} ${a}`]) {
      expect(conflicts(`{ ${fields} }`)).toEqual([
        {
          message:
            'Fields with response name "echo" conflict because they have different arguments.',
          coordinate: 'Query.echo',
        },
      ]);
    }
  });

  it('keeps the first fragment on the left when it becomes wider', () => {
    const message =
      'Fields with response name "name" conflict because "name" and "label" are different fields.';
    expect(
      conflicts(
        '{ box { ...A ...B } } fragment A on Box { name } fragment B on Box { name: label }',
      ),
    ).toEqual([{ message, coordinate: 'Box.name' }]);
    expect(
      conflicts(
        '{ box { ...A ...B } } fragment A on Box { name label } fragment B on Box { name: label }',
      ),
    ).toEqual([{ message, coordinate: 'Box.name' }]);
  });

  it('does not probe a chain of distinct field aliases once per suffix', () => {
    let source = '{ ...F0 }';
    for (let index = 0; index < 200; index++) {
      source += ` fragment F${index} on Box { a${index}: name ...F${index + 1} }`;
    }
    source += ' fragment F200 on Box { tail: name }';
    expect(checkAliasProbes(source, 200)).toEqual([]);
  });

  it('reuses mixed matching leaves from a later parent', () => {
    expect(
      conflicts(`
        query A { box { x: name y: label ...T } }
        query B { box { x: name y: label ...T } }
        fragment T on Box { x: name y: label }
      `),
    ).toEqual([]);
  });

  it('orders wide input objects with long shared name prefixes without recursion', () => {
    const prefix = 'k'.repeat(8_000);
    const fields = Array.from({ length: 32 }, (_, index) => `${prefix}${31 - index}: 1`);
    expect(conflicts(`{ echo(filter: { ${fields.join(' ')} }) echo }`)).toEqual([
      {
        message: 'Fields with response name "echo" conflict because they have different arguments.',
        coordinate: 'Query.echo',
      },
    ]);
  });

  it('reports different fields without interning arguments it does not compare', () => {
    expect(conflicts(`{ echo: missing echo(text: "${'a'.repeat(500_000)}") }`)).toEqual([
      {
        message:
          'Fields with response name "echo" conflict because "missing" and "echo" are different fields.',
        coordinate: 'Query.echo',
      },
    ]);
    expect(conflicts(`{ echo(text: "${'a'.repeat(500_000)}") echo: missing }`)).toEqual([
      {
        message:
          'Fields with response name "echo" conflict because "echo" and "missing" are different fields.',
        coordinate: 'Query.echo',
      },
    ]);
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
    expect(
      conflicts(`
      { box { ...A ...B } }
      fragment A on Box { child { ...A } }
      fragment B on Box { child { ...B } }
    `),
    ).toEqual([]);
  });

  it('charges each field signature once across repeated comparisons', () => {
    const document = parse(`
      { first: box { ...A ...B } second: box { ...B ...A } }
      fragment A on Box { child { ...C } }
      fragment B on Box { child { ...C } }
      fragment C on Box { name }
    `);
    expect(checkComparisons(document, 2)).toEqual([]);
  });

  it('charges and reports independently for each configured merge check', () => {
    const document = parse(`
      { first: box { ...A ...B } second: box { ...A ...B } }
      fragment A on Box { name }
      fragment B on Box { name: label }
    `);
    const rule = specifiedRules.fieldSelectionMerging;
    const errors = checkComparisons(document, 4, [rule, rule]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toEqual(errors[1]);
  });

  it('merges children across matching parents and reopens independent nested scopes', () => {
    const doc = parse(`{
      first: box { child { x: name } child { x: label } }
      second: box { name }
      third: box { child { y: label y: count } }
    }`);
    const issues = checkComparisons(doc, 6);
    expect(issues.map(issue => issue.coordinate)).toEqual(['Box.name', 'Box.label']);
  });

  it('shares spread-only scopes after visiting them through a parent', () => {
    const document = parse(`
      { box { ...A ...B } }
      fragment A on Box { ...C }
      fragment B on Box { ...C }
      fragment C on Box { name name }
    `);
    expect(checkComparisons(document, 2)).toEqual([]);
  });

  it('charges comparisons across flattened selections and paired scopes', () => {
    const document = parse(`
      { first: box { name ...A } second: box { ...A } first: box { label } }
      fragment A on Box { name name count }
    `);
    expect(checkComparisons(document, 5)).toEqual([]);
  });

  it('reports one conflict across multiple paths, even with cyclic or missing spreads', () => {
    expect(
      conflicts(`
      query A { box { ...Left ...Right } }
      query B { box { ...Right ...Left } }
      fragment Left on Box { ...Left ...Missing x: name }
      fragment Right on Box { ...Left x: label }
    `),
    ).toHaveLength(1);
  });

  it('does not cache incomplete response names for a cyclic fragment', () => {
    expect(
      conflicts(`
        query First { box { x: name ...A } }
        query Second { box { y: name ...B } }
        fragment A on Box { ...B ...Y }
        fragment B on Box { ...A }
        fragment Y on Box { y: count }
      `),
    ).toEqual([
      {
        message:
          'Fields with response name "y" conflict because they have incompatible return types.',
        coordinate: 'Box.name',
      },
    ]);
  });

  it('reports the merged group before the later parent’s independent fragment conflict', () => {
    expect(
      conflicts(`
        { box { x: name ...T } box { x: label ...T } }
        fragment T on Box { x: name }
      `),
    ).toEqual([
      {
        message:
          'Fields with response name "x" conflict because "name" and "label" are different fields.',
        coordinate: 'Box.name',
      },
      {
        message:
          'Fields with response name "x" conflict because "label" and "name" are different fields.',
        coordinate: 'Box.label',
      },
    ]);
  });

  it('checks a shared name separately when an earlier parent supplied that name', () => {
    expect(
      conflicts(`
        query First { box { x: label ...A ...B } }
        query Second { box { ...A ...B } }
        fragment A on Box { x: name }
        fragment B on Box { x: count }
      `).map(error => error.coordinate),
    ).toEqual(['Box.label', 'Box.name']);
  });

  it('keeps scopes 32 slots apart distinct and resets visitation between collections', () => {
    const fragments = Array.from(
      { length: 33 },
      (_, index) =>
        'fragment F' +
        index +
        ' on Box { ' +
        (index === 0 ? 'x: name' : index === 32 ? 'y: name ...F0' : 'name') +
        ' }',
    );
    expect(
      conflicts(`
      query A { box { ...F0 ...F32 y: label } }
      query B { box { ...F32 x: label } }
      ${fragments.join('\n')}
    `).map(error => error.message),
    ).toEqual([
      'Fields with response name "y" conflict because "name" and "label" are different fields.',
      'Fields with response name "x" conflict because "name" and "label" are different fields.',
    ]);
  });

  it('charges one selection and two signature units for each identical field', () => {
    const fields = 'echo '.repeat(166_666);
    expect(conflicts(`{ ${fields} }`)).toEqual([]);
    expect(conflicts(`{ ${fields} echo }`)).toEqual([{ message: 'Validation aborted.' }]);
  });

  it('does not charge a single field reached again through a cycle', () => {
    const document = parse('{ box { ...A } } fragment A on Box { name ...A }');
    expect(
      validate(schema, document, {
        rules: [specifiedRules.fieldSelectionMerging],
        admission: policy(Infinity, 0),
      }),
    ).toEqual([]);
  });

  it('accepts a consistent leaf through a fragment that spreads the next one twice', () => {
    let chain = '{ box { ...F0 } }';
    for (let index = 0; index < 30; index++) {
      chain += ` fragment F${index} on Box { ...F${index + 1} ...F${index + 1} }`;
    }
    chain += ' fragment F30 on Box { name }';
    expect(conflicts(chain)).toEqual([]);
  });

  it('compares a distant leaf through a deep authored spread chain', () => {
    const depth = 12_000;
    let source = '{ box { x: label ...F0 } }';
    for (let i = 0; i < depth; i++) source += ` fragment F${i} on Box { ...F${i + 1} }`;
    source += ` fragment F${depth} on Box { x: name }`;
    expect(conflicts(source)).toHaveLength(1);
  });

  it('walks deep merged child sets without consuming the call stack', () => {
    const depth = 3_000;
    let source = '{ box { ...A0 ...B0 } }';
    for (const name of ['A', 'B']) {
      for (let i = 0; i < depth; i++) {
        source += ` fragment ${name}${i} on Box { child { ...${name}${i + 1} } }`;
      }
      source += ` fragment ${name}${depth} on Box { x: ${name === 'A' ? 'name' : 'count'} }`;
    }
    expect(conflicts(source)).toHaveLength(1);
  });

  it('checks nested shapes beyond the oracle model’s recursion bound', () => {
    const depth = 12;
    const nested = (leaf: string) => 'child { '.repeat(depth) + leaf + ' }'.repeat(depth);
    expect(
      conflicts(`{ box { ${nested('x: name')} } box { ${nested('x: count')} } }`),
    ).toHaveLength(1);
  });
});

describe('field merge work on shared selections', () => {
  it.each(['x: name', 'x: child { name }'])(
    'checks a forwarding chain of %s in one group in either definition order',
    selection => {
      const count = 180;
      const definitions = Array.from({ length: count }, (_, i) => {
        const next = i + 1 === count ? '' : `...T${i + 1}`;
        return `fragment T${i} on Box { ${selection} ${next} }`;
      });
      for (const reverse of [false, true]) {
        if (reverse) definitions.reverse();
        const document = parse(`{ box { ...T0 } } ${definitions.join(' ')}`);
        const seen = vi.spyOn(Set.prototype, 'add');
        try {
          const errors = validate(schema, document, {
            rules: [specifiedRules.fieldSelectionMerging],
          });
          expect(errors).toEqual([]);
          expect(seen.mock.calls.length).toBeLessThan(count * 32);
        } finally {
          seen.mockRestore();
        }
      }
    },
  );

  it('keeps a suffix conflict when a different prefix already failed', () => {
    const definitions = [
      'fragment A on Box { x: label ...B }',
      'fragment B on Box { x: name ...C }',
      'fragment C on Box { x: label }',
    ];
    for (const reverse of [false, true]) {
      if (reverse) definitions.reverse();
      const errors = conflicts(`{ box { ...A } } ${definitions.join(' ')}`);
      expect(errors.map(error => error.coordinate).sort()).toEqual(['Box.label', 'Box.name']);
    }
  });

  it('cuts off cyclic child merges before enumerating every combination of ring positions', () => {
    const lengths = [3, 5, 7, 11];
    const roots = lengths.map(n => `...F${n}_0`).join(' ');
    const rings = lengths.flatMap(n =>
      Array.from(
        { length: n },
        (_, i) => `fragment F${n}_${i} on Box { child { ...F${n}_${(i + 1) % n} } }`,
      ),
    );
    expect(conflicts(`{ box { ${roots} } } ${rings.join(' ')}`)).toEqual([
      { message: 'Validation aborted.' },
    ]);
  });

  it('distinguishes different concrete paths with the same final shape', () => {
    const source = (last: string) => `{ pet {
      box { ...Common }
      ... on Dog { box { ...DogBox } }
      ... on Cat { box { ...CatBox } }
    } }
    fragment Common on Box { x: name }
    fragment DogBox on Box { x: name }
    fragment CatBox on Box { x: ${last} }`;
    expect(conflicts(source('name'), interfaceSchema)).toEqual([]);
    expect(conflicts(source('label'), interfaceSchema)).toEqual([
      {
        message:
          'Fields with response name "x" conflict because "name" and "label" are different fields.',
        coordinate: 'Box.name',
      },
    ]);
  });

  it('probes only the requested names after a wide fragment', () => {
    const fields = Array.from({ length: 800 }, (_, i) => `a${i}: name`);
    const parents = fields.map((field, i) => `b${i}: box { ...Wide ${field} }`);
    expect(
      conflicts(`{ ${parents.join(' ')} } fragment Wide on Box { ${fields.join(' ')} }`),
    ).toEqual([]);
  });

  it('classifies an interface leaf once across its concrete parents', () => {
    const count = 128;
    const types = Array.from({ length: count }, (_, i) => `type O${i} implements I { f: Int }`);
    const fields = Array.from({ length: count }, (_, i) => `... on O${i} { f }`);
    const against = schemaFromSDL(
      parseSchema(`type Query { q: I } interface I { f: Int } ${types.join(' ')}`),
    );
    const document = parse(`{ q { f ${fields.join(' ')} } }`);
    const filters = vi.spyOn(Array.prototype, 'filter');
    try {
      const errors = validate(against, document, { rules: [specifiedRules.fieldSelectionMerging] });
      const passes = filters.mock.contexts.filter(
        items => Array.isArray(items) && items.length === count + 1,
      );
      expect(errors).toEqual([]);
      expect(passes.length).toBeLessThan(4);
    } finally {
      filters.mockRestore();
    }
  });
});

describe('reuse within the field merge budget', () => {
  it('shares deep wrapper shapes across repeated concrete and abstract fields', () => {
    const depth = 64;
    const wrap = (type: string) => '['.repeat(depth) + type + ']'.repeat(depth);
    const against = schemaFromSDL(
      parseSchema(`
      type Query { pet: Pet }
      interface Pet { f: ${wrap('Pet')} }
      type Dog implements Pet { f: ${wrap('Dog')} }
      type Cat implements Pet { f: ${wrap('Cat')} g: ${wrap('Int')} }
    `),
    );
    const fields = Array.from({ length: 4_000 }, (_, i) => `x${i}: f { __typename }`).join(' ');
    expect(conflicts(`{ pet { ${fields} ... on Dog { ${fields} } } }`, against)).toEqual([]);
    expect(
      conflicts('{ pet { ... on Dog { f { __typename } } ... on Cat { f: g } } }', against),
    ).toEqual([
      {
        message:
          'Fields with response name "f" conflict because they have incompatible return types.',
        coordinate: 'Dog.f',
      },
    ]);
  });

  it('keeps wide lists and objects distinct and reusable when their hashes coincide', () => {
    const list = (i: number) => '[' + '0 '.repeat(32) + i + ' 0]';
    const object = (i: number) =>
      '{ ' + Array.from({ length: 32 }, (_, n) => `a${n}: 0`).join(' ') + ` b: ${i} c: 0 }`;
    const fields = Array.from(
      { length: 64 },
      (_, i) => `v${i}: echo(nums: ${list(i)}, filter: ${object(i)})`,
    );
    const doc = parse(`{ ${fields.join(' ')} ${fields.slice().reverse().join(' ')}
      list: echo(nums: ${list(2)}) list: echo(nums: ${list(3)})
      obj: echo(filter: ${object(4)}) obj: echo(filter: ${object(5)}) }`);
    const hash = vi.spyOn(Math, 'imul').mockReturnValue(0);
    const writes = vi.spyOn(Map.prototype, 'set');
    try {
      const errors = validate(schema, doc, { rules: [specifiedRules.fieldSelectionMerging] });
      expect(errors.map(error => error.message)).toEqual([
        'Fields with response name "list" conflict because they have different arguments.',
        'Fields with response name "obj" conflict because they have different arguments.',
      ]);
      const buckets = writes.mock.calls.filter(
        ([, value]) => Array.isArray(value) && value.length > 1 && value[0]?.key && value[0]?.id,
      );
      expect(buckets).toHaveLength(0);
    } finally {
      writes.mockRestore();
      hash.mockRestore();
    }
  });

  it('looks up only affected names on repeated mixed parents with wide fragments', () => {
    const fragments = ['F', 'G'].map(name => {
      const fields = Array.from({ length: 400 }, (_, i) => `${name}${i}: name`);
      return `fragment ${name} on Box { ${fields.join(' ')} }`;
    });
    const parents = Array.from({ length: 800 }, (_, i) => `b${i}: box { ...F ...G own${i}: name }`);
    const source = (extra = '') => `{ ${parents.join(' ')} ${extra} } ${fragments.join(' ')}`;
    const doc = parse(source());
    expect(validate(schema, doc)).toEqual([]);
    expect(
      validate(schema, doc, {
        rules: [specifiedRules.fieldSelectionMerging],
        admission: policy(Infinity, 0),
      }),
    ).toEqual([]);
    const issues = conflicts(source('last: box { ...F G1: label ...G F12: label F2: label }'));
    expect(issues.map(error => error.coordinate)).toEqual(['Box.name', 'Box.name', 'Box.label']);
    expect(issues[0].message).toContain('"F2"');
    expect(issues[1].message).toContain('"F12"');
    expect(issues[2].message).toContain('"G1"');
  });

  it('keeps child-only conflicts in order after a parent first supplied their name', () => {
    const padding = Array.from({ length: 40 }, (_, i) => `p${i}: name`).join(' ');
    const issues = conflicts(`
      query A { box { x: label ...F ...G } }
      query B { box { ...F y: label ...G } }
      fragment F on Box { y: name x: name ${padding} }
      fragment G on Box { x: count ${padding} }
    `);
    expect(issues.map(error => error.coordinate)).toEqual(['Box.label', 'Box.name', 'Box.name']);
    expect(issues[1].message).toContain('"y"');
    expect(issues[2].message).toContain('"x"');
  });
});
