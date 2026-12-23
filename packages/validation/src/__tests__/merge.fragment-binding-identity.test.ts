import { resolveFeatures } from '@gqqql/ast/internal';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, test, vi } from 'vitest';
import { specifiedRules, validate } from '../index';

const schema = profileSchemaFromSDL(
  parseSchema(`
  input Payload { numbers: [Int!] marker: Int }
  type Query { child: Query value(n: Int): Int data(input: Payload): Int }
`),
  resolveFeatures({ fragmentArguments: true }),
);
const mergeOnly = { rules: [specifiedRules.fieldSelectionMerging] };

interface InputCase {
  readonly name: string;
  readonly type: string;
  readonly field: string;
  readonly input: string;
  readonly equal: string;
  readonly different: string;
  readonly matchingVariables?: string;
  readonly conflictingVariables?: string;
}

const inputs: readonly InputCase[] = [
  {
    name: 'literal',
    type: 'Int',
    field: 'value(n: $input)',
    input: '11',
    equal: '11',
    different: '12',
  },
  {
    name: 'operation variable',
    type: 'Int',
    field: 'value(n: $input)',
    input: '$a',
    equal: '$a',
    different: '$b',
    matchingVariables: '($a: Int)',
    conflictingVariables: '($a: Int, $b: Int)',
  },
  {
    name: 'ordered list inside an unordered object',
    type: 'Payload',
    field: 'data(input: $input)',
    input: '{ numbers: [1, 2], marker: 3 }',
    equal: '{ marker: 3, numbers: [1, 2] }',
    different: '{ marker: 3, numbers: [2, 1] }',
  },
  {
    name: 'omitted default',
    type: 'Int = 11',
    field: 'value(n: $input)',
    input: '',
    equal: '',
    different: '11',
  },
];

function selection(depth: number, inner: string): string {
  for (let index = depth - 1; index >= 0; index--) inner = `key${index}: child { ${inner} }`;
  return inner;
}

function documentFor(
  input: InputCase,
  depth: number,
  forwardCount: number,
  reversed: boolean,
  matches: readonly boolean[],
): string {
  const entry = forwardCount ? 'Forward0' : 'Target';
  const spread = (value: string) => (value ? `...${entry}(input: ${value})` : `...${entry}`);
  const operations = matches.map((match, index) => {
    const variables = (match ? input.matchingVariables : input.conflictingVariables) ?? '';
    const branches = [`...Home(own: ${index})`, spread(match ? input.equal : input.different)];
    return `query Read${index}${variables} { ${(reversed ? branches.reverse() : branches).join(' ')} }`;
  });
  const forwards = Array.from({ length: forwardCount }, (_, index) => {
    const next = index + 1 === forwardCount ? 'Target' : `Forward${index + 1}`;
    return `fragment Forward${index}($input: ${input.type}) on Query { ...${next}(input: $input) }`;
  });
  return [
    ...operations,
    `fragment Home($own: Int) on Query { fromHome: value(n: $own) ${selection(depth, spread(input.input))} }`,
    `fragment Target($input: ${input.type}) on Query { ${input.field} ${selection(depth, input.field)} }`,
    ...forwards,
  ].join('\n');
}

const conflict = 'conflict because they have different arguments.';

test('preserves each operation’s first merged spread conflict in either order', () => {
  const a = 'query A { ...Early ...Late }';
  const b = 'query B { ...Late ...Early }';
  const definitions = `
    fragment Early on Query { child { ...F(n: 1) ...G(n: 1) } }
    fragment Late on Query { child { ...G(n: 2) ...F(n: 2) } }
    fragment F($n: Int) on Query { f: value(n: $n) }
    fragment G($n: Int) on Query { g: value(n: $n) }
  `;
  const f = { message: `Spreads of fragment F ${conflict}` };
  const g = { message: `Spreads of fragment G ${conflict}` };
  for (const options of [undefined, mergeOnly]) {
    const check = (queries: string) =>
      validate(schema, parseWithFragmentArguments(queries + definitions), options);
    expect(check(a)).toEqual([g]);
    expect(check(b)).toEqual([f]);
    expect(check(a + b)).toEqual([g, f]);
    expect(check(b + a)).toEqual([f, g]);
  }
});

test('exclusive shapes do not read spread arguments past a local conflict', () => {
  const pet = profileSchemaFromSDL(
    parseSchema(`
      type Query { pet: Pet value(n: Int): Int }
      union Pet = Dog | Cat
      type Dog { child: Query }
      type Cat { child: Query }
    `),
    resolveFeatures({ fragmentArguments: true }),
  );
  for (const other of ['', '... on Cat { child { value } }']) {
    const document = parseWithFragmentArguments(`
      { pet {
        ... on Dog { child { ...F(n: 1) ...F(n: 2) ...Later(n: "${'x'.repeat(500_000)}") } }
        ${other}
      } }
      fragment F($n: Int) on Query { value(n: $n) }
      fragment Later($n: String) on Query { value }
    `);
    expect(validate(pet, document, mergeOnly)).toEqual([
      { message: `Spreads of fragment F ${conflict}` },
    ]);
  }
});

function spreadChain(depth: number, fields = '', reverse = false, mismatch = false, twice = false) {
  const parts = [`query Q { ${fields} ...F0 }`];
  for (let i = 0; i < depth; i++) {
    const next = `...F${i + 1}`;
    parts.push(`fragment F${i} on Query { ${next} ${twice ? next : ''} }`);
  }
  parts.push(`fragment F${depth} on Query { ...V(n: 1) ${mismatch ? '...V(n: 2)' : ''} }`);
  parts.push('fragment V($n: Int) on Query { value(n: $n) }');
  return parseWithFragmentArguments((reverse ? parts.reverse() : parts).join(' '));
}

test.each([
  [false, false, false],
  [true, false, false],
  [false, true, false],
  [true, false, true],
  [true, true, true],
])(
  'does not replay spread identities per suffix (reversed: %s, conflicting: %s, repeated: %s)',
  (reverse, mismatch, twice) => {
    const depth = 160;
    const document = spreadChain(depth, '', reverse, mismatch, twice);
    const writes = vi.spyOn(Map.prototype, 'set');
    try {
      const issues = validate(schema, document, mergeOnly);
      const names = writes.mock.calls.filter(
        ([key]) => typeof key === 'string' && /^F\d+$/.test(key),
      );
      expect(issues).toEqual(mismatch ? [{ message: `Spreads of fragment V ${conflict}` }] : []);
      expect(names.length).toBeLessThan(depth * 16);
    } finally {
      writes.mockRestore();
    }
  },
);

test('compares a distant parameterized leaf through a deep spread chain', () => {
  expect(validate(schema, spreadChain(12_000, 'value(n: 1)'), mergeOnly)).toEqual([
    { message: `Fields with response name "value" ${conflict}`, coordinate: 'Query.value' },
  ]);
});

test('charges separate authored spread positions even when they share one AST node', () => {
  const document = parseWithFragmentArguments(`
    { ...U(s: "${'x'.repeat(250_000)}") ...U }
    fragment U($s: String) on Query { value }
  `);
  const root = document.definitions[0].selectionSet;
  const [spread] = root.selections;
  Object.assign(root, { selections: [spread, spread] });
  expect(validate(schema, document, mergeOnly)).toEqual([{ message: 'Validation aborted.' }]);
});

test('reuses mixed matching leaves with an unrelated substitution in the document', () => {
  const against = profileSchemaFromSDL(
    parseSchema('type Query { name: String label: String echo(s: String): String }'),
    resolveFeatures({ fragmentArguments: true }),
  );
  const document = (size: number) =>
    parseWithFragmentArguments(`
    query A { x: name y: label ...T }
    query B { x: name y: label ...T }
    query C { ...U(s: "${'x'.repeat(size)}") }
    fragment T on Query { x: name y: label }
    fragment U($s: String) on Query { echo(s: $s) }
  `);
  expect(validate(against, document(499_975), mergeOnly)).toEqual([]);
  expect(validate(against, document(499_976), mergeOnly)).toEqual([
    { message: 'Validation aborted.' },
  ]);
});

test('a matching operation cannot hide a later conflict at the same two fragment sites', () => {
  const input = inputs[0];
  expect(
    validate(schema, parseWithFragmentArguments(documentFor(input, 1, 0, false, [true, true]))),
  ).toEqual([]);
  const source = documentFor(input, 1, 0, false, [true, false]);
  expect(validate(schema, parseWithFragmentArguments(source))).toEqual([
    {
      message: `Fields with response name "value" ${conflict}`,
      coordinate: 'Query.value',
    },
  ]);
});

test('merged fragment homes preserve a reconstructed binding through forwarding callers', () => {
  const input = inputs[2];
  expect(
    validate(schema, parseWithFragmentArguments(documentFor(input, 3, 2, true, [true]))),
  ).toEqual([]);
  const source = documentFor(input, 3, 2, true, [true, false]);
  expect(validate(schema, parseWithFragmentArguments(source))).toEqual([
    {
      message: `Fields with response name "data" ${conflict}`,
      coordinate: 'Query.data',
    },
  ]);
});

test('different fragments stay distinct when they forward the same value', () => {
  const source = `
    query ($x: Int) { ...A(x: $x) ...B(x: $x) }
    fragment A($x: Int) on Query { ...C(x: $x) }
    fragment B($x: Int) on Query { ...C(x: $x) }
    fragment C($x: Int) on Query { value(n: $x) }
  `;
  expect(validate(schema, parseWithFragmentArguments(source), mergeOnly)).toEqual([
    { message: 'Spreads of fragment C conflict because they have different arguments.' },
  ]);
  const repeated = `
    query ($x: Int) { ...A(x: $x) ...A(x: $x) }
    fragment A($x: Int) on Query { ...C(x: $x) }
    fragment C($x: Int) on Query { value(n: $x) }
  `;
  expect(validate(schema, parseWithFragmentArguments(repeated), mergeOnly)).toEqual([]);
});

test('a referenced fragment variable carries the whole invoking substitution', () => {
  const source = (other: number) =>
    parseWithFragmentArguments(`
    { ...F(n: 1, m: 1) child { ...F(n: 1, m: ${other}) } }
    fragment F($n: Int, $m: Int) on Query {
      value(n: $n)
      other: value(n: $m)
      child { value(n: $n) }
    }
  `);
  expect(validate(schema, source(1), mergeOnly)).toEqual([]);
  expect(validate(schema, source(2), mergeOnly)).toEqual([
    { message: `Fields with response name "value" ${conflict}`, coordinate: 'Query.value' },
  ]);
});

test.each([
  'fragment A($n: Int) on Query { value(n: $n) ...A(n: 2) }',
  `fragment A($n: Int) on Query { value(n: $n) ...B(n: $n) }
   fragment B($n: Int) on Query { ...A(n: 2) }`,
])('aborts a standalone check that cannot bind a recursive spread in %s', definitions => {
  const document = parseWithFragmentArguments(definitions + ' query { value }');
  expect(validate(schema, document, mergeOnly)).toEqual([{ message: 'Validation aborted.' }]);
});

test('allows an acyclic invocation at the last available binding depth', () => {
  const document = parseWithFragmentArguments(`
    query ($n: Int) { ...A(n: $n) }
    fragment A($n: Int) on Query { ...B(n: $n) }
    fragment B($n: Int) on Query { value(n: $n) }
  `);
  expect(validate(schema, document, mergeOnly)).toEqual([]);
});

test('aborts recursive forwarding under merged child fields when a new binding is refused', () => {
  const source = `
    { ...A(n: 1) ...B(n: 1) }
    fragment A($n: Int) on Query { child { ...A(n: $n) } }
    fragment B($n: Int) on Query { child { ...B(n: $n) } }
  `;
  expect(validate(schema, parseWithFragmentArguments(source), mergeOnly)).toEqual([
    { message: 'Validation aborted.' },
  ]);
});

test('a spread conflict ends this walk but leaves an independent response set intact', () => {
  const source = `
    query First { ...F(n: 1) ...F(n: 2) ...Later(n: "${'x'.repeat(500_000)}") }
    query Second { value(n: 1) ...F(n: 1) }
    fragment F($n: Int) on Query { value(n: $n) }
    fragment Later($n: String) on Query { value }
  `;
  expect(validate(schema, parseWithFragmentArguments(source), mergeOnly)).toEqual([
    { message: `Spreads of fragment F ${conflict}` },
    { message: `Fields with response name "value" ${conflict}`, coordinate: 'Query.value' },
  ]);
});

test('a prefix spread conflict does not turn a valid cached tail into a conflict', () => {
  const source = `
    query First { ...F(n: 1) ...Tail }
    query Second { x: value(n: 1) ...Tail }
    fragment Tail on Query { x: value(n: 2) ...F(n: 2) }
    fragment F($n: Int) on Query { value(n: $n) }
  `;
  expect(validate(schema, parseWithFragmentArguments(source), mergeOnly)).toEqual([
    { message: `Spreads of fragment F ${conflict}` },
    { message: `Fields with response name "x" ${conflict}`, coordinate: 'Query.value' },
  ]);
});

test('matching a prefix spread does not remove that spread from the tail facts', () => {
  const source = `
    query First { ...F(n: 1) ...Tail }
    query Second { ...F(n: 2) ...Tail }
    fragment Tail on Query { ...F(n: 1) }
    fragment F($n: Int) on Query { value(n: $n) }
  `;
  expect(validate(schema, parseWithFragmentArguments(source), mergeOnly)).toEqual([
    { message: `Spreads of fragment F ${conflict}` },
  ]);
});

test('keeps the first exclusive-bucket spread conflict when another object is added', () => {
  const pet = profileSchemaFromSDL(
    parseSchema(`
      type Query { pet: Pet value(n: Int): Int }
      interface Pet { child: Box }
      type Dog implements Pet { child: Box }
      type Cat implements Pet { child: Box }
      type Box { value(n: Int): Int b: Int }
    `),
    resolveFeatures({ fragmentArguments: true }),
  );
  const body = `
    fragment F($n: Int) on Box { value(n: $n) }
    fragment G($n: Int) on Box { value(n: $n) }
  `;
  const base = `{ pet { child { ...F(n: 1) ...G(n: 1) } ... on Dog { child { ...G(n: 2) ...F(n: 2) } } } } ${body}`;
  const withCat = `{ pet { child { ...F(n: 1) ...G(n: 1) } ... on Dog { child { ...G(n: 2) ...F(n: 2) } } ... on Cat { child { b } } } } ${body}`;
  const without = validate(pet, parseWithFragmentArguments(base), mergeOnly);
  const withExtra = validate(pet, parseWithFragmentArguments(withCat), mergeOnly);
  expect(without[0]).toEqual({ message: `Spreads of fragment G ${conflict}` });
  expect(withExtra).toEqual(without);
});

test('finds merged spread conflicts in encounter order, independent of definition order', () => {
  const source = `
    { ...Early ...Late }
    fragment Late on Query { child { ...G(n: 2) ...F(n: 2) } }
    fragment Early on Query { child { ...F(n: 1) ...G(n: 1) } }
    fragment F($n: Int) on Query { f: value(n: $n) }
    fragment G($n: Int) on Query { g: value(n: $n) }
  `;
  expect(validate(schema, parseWithFragmentArguments(source), mergeOnly)).toEqual([
    { message: `Spreads of fragment G ${conflict}` },
  ]);
});

test('a doubling forwarding chain stays within the merge budget', () => {
  let body = 'query ($x: Int) { ...F0(x: $x) }';
  for (let index = 0; index < 24; index++) {
    body += ` fragment F${index}($x: Int) on Query { ...F${index + 1}(x: $x) ...F${index + 1}(x: $x) }`;
  }
  body += ' fragment F24($x: Int) on Query { value(n: $x) }';
  expect(validate(schema, parseWithFragmentArguments(body), mergeOnly)).toEqual([]);
});

test('generated cross-home bindings agree with lexical invocation equality', () => {
  const orders = [[true], [false], [true, true], [true, false], [false, true]];
  for (const input of inputs)
    for (const depth of [1, 2, 4])
      for (const forwards of [0, 1, 3]) {
        for (const reversed of [false, true])
          for (const order of orders) {
            const source = documentFor(input, depth, forwards, reversed, order);
            const document = parseWithFragmentArguments(source);
            const valid = order.every(Boolean);
            expect(validate(schema, document, mergeOnly).length === 0, source).toBe(valid);
            const errors = validate(schema, document);
            if (valid) expect(errors, source).toEqual([]);
            else
              expect(errors, source).toEqual([
                {
                  message: expect.stringContaining(conflict),
                  coordinate: input.field.startsWith('data(') ? 'Query.data' : 'Query.value',
                },
              ]);
          }
      }
});

test.each(['... on Query { ...F(n: 2) }', '...Forward'])(
  'enters %s before reading a later spread',
  nested => {
    const definitions = `
      fragment F($n: Int) on Query { value(n: $n) }
      fragment G($n: Int) on Query { value(n: $n) }
      fragment Forward on Query { ...F(n: 2) }
    `;
    for (const later of ['...G(n: 2)', `...G(n: "${'x'.repeat(500_000)}")`]) {
      const document = parseWithFragmentArguments(
        `{ ...F(n: 1) ...G(n: 1) ${nested} ${later} } ${definitions}`,
      );
      expect(validate(schema, document, mergeOnly)).toEqual([
        { message: `Spreads of fragment F ${conflict}` },
      ]);
    }
  },
);

test('stops exclusive shape replay after a merged spread conflict', () => {
  const pets = profileSchemaFromSDL(
    parseSchema(`
      type Query { pet: Pet value(n: Int): Int }
      interface Pet { child: Query }
      type Dog implements Pet { child: Query }
      type Cat implements Pet { child: Query }
    `),
    resolveFeatures({ fragmentArguments: true }),
  );
  const first = 'query A { pet { ...Common ...House(n: 2) } }';
  const other = 'query B { pet { ...Common ...House(n: 2) ... on Cat { child { value } } } }';
  for (const queries of [first, other, first + other]) {
    const document = parseWithFragmentArguments(`
      ${queries}
      fragment Common on Pet { child { ...F(n: 1) } }
      fragment House($n: Int) on Dog { child { ...F(n: $n) ...Later(s: "${'x'.repeat(250_000)}") } }
      fragment F($n: Int) on Query { value(n: $n) }
      fragment Later($s: String) on Query { other: value }
    `);
    expect(validate(pets, document, mergeOnly)).toEqual([
      { message: `Spreads of fragment F ${conflict}` },
    ]);
  }
});

test('orders response names by the first field even when it comes from a spread', () => {
  for (const extra of ['', '... on Query { value }']) {
    const document = parseWithFragmentArguments(`
      { ...Early y: child { ...G(n: 2) } x: child { ...F(n: 2) } ${extra} }
      fragment Early on Query { x: child { ...F(n: 1) } y: child { ...G(n: 1) } }
      fragment F($n: Int) on Query { value(n: $n) }
      fragment G($n: Int) on Query { value(n: $n) }
    `);
    expect(validate(schema, document, { ...mergeOnly, maxErrors: 1 })).toEqual([
      { message: `Spreads of fragment F ${conflict}` },
    ]);
  }
});

function forwardingDocument(depth: number, repeated: boolean, reversed: boolean, used: boolean) {
  const parts = [used ? 'query Q($n: Int) { ...T0(n: $n) }' : 'query Q { value }'];
  for (let i = 0; i < depth; i++) {
    const spread = `...T${i + 1}(n: $n)`;
    const selection = i === depth - 1 ? 'value(n: $n)' : repeated ? spread + ' ' + spread : spread;
    parts.push(`fragment T${i}($n: Int) on Query { ${selection} }`);
  }
  return parseWithFragmentArguments((reversed ? parts.reverse() : parts).join(' '));
}

test.each([
  [false, false, true],
  [true, false, true],
  [false, true, true],
  [true, true, false],
])('bounds forwarded local bindings (twice %s, reversed %s, used %s)', (twice, reversed, used) => {
  const depth = 80;
  const document = forwardingDocument(depth, twice, reversed, used);
  const writes = vi.spyOn(Map.prototype, 'set');
  try {
    expect(validate(schema, document, mergeOnly)).toEqual([]);
    const bindings = writes.mock.calls.filter(([, value]) => value?.locals instanceof Map);
    expect(bindings.length).toBeLessThanOrEqual(depth * 3);
  } finally {
    writes.mockRestore();
  }
});

test('validates long parameterized forwarding chains within the native budget', () => {
  for (const twice of [false, true]) {
    expect(validate(schema, forwardingDocument(1_000, twice, true, true))).toEqual([]);
  }
});

test('a pure forwarding chain still checks repeated calls and the terminal fields', () => {
  const document = parseWithFragmentArguments(`
    query Q { value }
    fragment A($n: Int) on Query { ...B(n: $n) ...B(n: $n) }
    fragment B($n: Int) on Query { ...C(n: $n) ...C(n: 2) }
    fragment C($n: Int) on Query { value(n: $n) value(n: 3) }
  `);
  expect(validate(schema, document, mergeOnly)).toEqual([
    { message: `Spreads of fragment C ${conflict}` },
    { message: `Fields with response name "value" ${conflict}`, coordinate: 'Query.value' },
  ]);
});

test('a pure forwarding cycle only reuses a substitution already known at the limit', () => {
  const definition = 'fragment A($n: Int) on Query { ...A(n: 1) }';
  expect(
    validate(schema, parseWithFragmentArguments('{ ...A(n: 1) } ' + definition), mergeOnly),
  ).toEqual([]);
  expect(
    validate(schema, parseWithFragmentArguments('{ value } ' + definition), mergeOnly),
  ).toEqual([{ message: 'Validation aborted.' }]);
});

test('a forwarding suffix conflict precedes an expensive later sibling', () => {
  const document = parseWithFragmentArguments(`
    query Q { value }
    fragment A($n: Int) on Query { ...B(n: $n) ...B(n: "${'x'.repeat(500_000)}") }
    fragment B($n: Int) on Query { ...C(n: $n) ...C(n: 2) }
    fragment C($n: Int) on Query { value(n: $n) }
  `);
  expect(validate(schema, document, mergeOnly)).toEqual([
    { message: `Spreads of fragment C ${conflict}` },
  ]);
});

test.each([false, true])(
  'charges repeated direct-field scans across bindings (spread first %s)',
  first => {
    const fields = Array.from({ length: 900 }, (_, i) => `a${i}: value(n: $n)`).join(' ');
    const operations = Array.from(
      { length: 900 },
      (_, i) => `query Q${i} { ...F(n: ${i}) child child }`,
    );
    const selections = first ? '...Tail ' + fields : fields + ' ...Tail';
    const check = (count: number) =>
      validate(
        schema,
        parseWithFragmentArguments(`
    ${operations.slice(0, count).join(' ')}
    fragment F($n: Int) on Query { child { ${selections} } }
    fragment Tail on Query { value }
  `),
        mergeOnly,
      );
    expect(check(2)).toEqual([]);
    expect(check(900)).toEqual([{ message: 'Validation aborted.' }]);
  },
);
