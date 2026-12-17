import { expect, test, vi } from 'vitest';
import { fragmentArgumentsOption } from '@gqqql/ast/internal';
import * as stock from 'graphql';
import {
  FieldsOnCorrectTypeRule,
  GraphQLError,
  MaxIntrospectionDepthRule,
  OverlappingFieldsCanBeMergedRule,
  TypeInfo,
  ValidationContext,
  buildSchema,
  getIntrospectionQuery,
  graphqlSync,
  parse,
  specifiedRules,
  validate,
  visit,
  visitWithTypeInfo,
  type ValidationRule,
} from '../index';
import { validationPasses } from '../language/conversion';

const sdl = 'type Query { f: Int g: Int v(n: Int): Int }';
const schema = buildSchema(sdl);
const reference = stock.buildSchema(sdl);
const aborted = [{ message: 'Validation aborted.' }];

function repeated(count: number, field = 'f'): string {
  return '{ ' + (field + ' ').repeat(count) + '}';
}

// NOTE(@kitten): Three work units per identical field cross the fixed merge fuse.
const exhaustiveFields = 166_667;
const exhaustiveSource = repeated(exhaustiveFields);
const exhaustiveDocument = parse(exhaustiveSource);

function spreadScopes(scopes: number, fields: string): string {
  let source = '{';
  for (let index = 0; index < scopes; index++)
    source += ' a' + index + ': __schema { __typename ...A }';
  return source + ' } fragment A on __Schema { ' + fields + ' }';
}

function distinct(count: number): string {
  let fields = '';
  for (let index = 0; index < count; index++) fields += 'b' + index + ': __typename ';
  return fields;
}

function json(errors: readonly { toJSON(): unknown }[]): unknown[] {
  return errors.map(error => error.toJSON());
}

function stockErrors(source: string, options?: { maxErrors?: number }): unknown[] {
  return json(stock.validate(reference, stock.parse(source), undefined, options));
}

test('accepts repeated response names above the old pair budget', () => {
  const source = repeated(4_000);
  expect(stockErrors(source)).toEqual(aborted);
  expect(json(validate(schema, parse(source)))).toEqual([]);
});

test('accepts a repeated fragment field spread into many scopes', () => {
  const source = spreadScopes(100, '__typename '.repeat(1000));
  expect(stockErrors(source)).toEqual(aborted);
  expect(json(validate(schema, parse(source)))).toEqual([]);
});

test('accepts flattening a wide fragment into many scopes', () => {
  const source = spreadScopes(800, distinct(800));
  expect(stockErrors(source)).toEqual([]);
  expect(json(validate(schema, parse(source)))).toEqual([]);
});

test('charges authored spread edges even when later scopes reuse the same spread list', () => {
  const against = buildSchema('type Query { child: Query f: Int }');
  const spreads = '...F '.repeat(800);
  const fields = Array.from({ length: 800 }, (_, i) => `a${i}: child { ${spreads} }`);
  const document = parse(`{ ${fields.join(' ')} } fragment F on Query { f }`);
  expect(json(validate(against, document, [OverlappingFieldsCanBeMergedRule]))).toEqual(aborted);
});

test('accepts fragment-argument documents that stay linear in the authored graph', () => {
  const variable = ' fragment V($n: Int) on Query { v(n: $n) }';
  const scoped = (source: string) =>
    parse(source.replace('{', '{ ...V(n: 1)') + variable, { [fragmentArgumentsOption]: true });
  expect(validate(schema, scoped(repeated(2)))).toEqual([]);
  let chain = '';
  for (let index = 0; index < 1200; index++)
    chain += ' fragment T' + index + ' on Query { ...T' + (index + 1) + ' }';
  for (const source of [
    repeated(800),
    spreadScopes(100, '__typename '.repeat(1000)),
    spreadScopes(800, distinct(800)),
    '{ ...T0 }' + chain + ' fragment T1200 on Query { f }',
  ]) {
    expect(json(validate(schema, scoped(source)))).toEqual([]);
  }
});

test('shares one merge budget across a document and renews it for each validation', () => {
  const count = Math.ceil(exhaustiveFields / 2);
  const first = 'query A ' + repeated(count);
  const second = 'query B ' + repeated(count, 'g');
  expect(validate(schema, parse(first))).toEqual([]);
  expect(json(validate(schema, parse(first + ' ' + second)))).toEqual(aborted);
  expect(validate(schema, parse(second))).toEqual([]);
});

test('returns only the merge abort for every rule selection', () => {
  const source = '{ missing ' + 'f '.repeat(exhaustiveFields) + '}';
  const document = parse(source);
  const visited = vi.fn();
  const extra: ValidationRule = () => ({ Field: visited });
  for (const rules of [undefined, [OverlappingFieldsCanBeMergedRule], [...specifiedRules, extra]]) {
    expect(json(validate(schema, document, rules))).toEqual(aborted);
  }
  expect(visited).not.toHaveBeenCalled();
});

test('keeps the merge abort outside the error cap', () => {
  const source = exhaustiveSource;
  expect(json(validate(schema, exhaustiveDocument, undefined, { maxErrors: 0 }))).toEqual(aborted);
  expect(JSON.parse(JSON.stringify(graphqlSync({ schema, source })))).toEqual({ errors: aborted });
});

test('throws the merge abort from a directly invoked rule and reports it from a delegating rule', () => {
  const document = exhaustiveDocument;
  const info = new TypeInfo(schema);
  const errors: GraphQLError[] = [];
  const context = new ValidationContext(schema, document, info, error => {
    errors.push(error);
  });
  let thrown: unknown;
  try {
    visit(document, visitWithTypeInfo(info, OverlappingFieldsCanBeMergedRule(context)));
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(GraphQLError);
  expect((thrown as GraphQLError).toJSON()).toEqual(aborted[0]);
  expect(errors).toEqual([]);

  const delegating: ValidationRule = inner => OverlappingFieldsCanBeMergedRule(inner);
  expect(json(validate(schema, document, [delegating], { maxErrors: 0 }))).toEqual(aborted);
});

test('keeps ordinary and conflicting documents below the merge budget', () => {
  const introspection = getIntrospectionQuery();
  expect(stockErrors(introspection)).toEqual([]);
  expect(validate(schema, parse(introspection))).toEqual([]);

  const shared = spreadScopes(200, distinct(100));
  expect(stockErrors(shared)).toEqual([]);
  expect(validate(schema, parse(shared))).toEqual([]);

  const conflict = '{ x: f x: g ' + 'f '.repeat(300) + '} fragment Unused on Query { f }';
  expect(stockErrors(conflict)).toHaveLength(2);
  for (const rules of [undefined, [...specifiedRules]]) {
    expect(validate(schema, parse(conflict), rules).map(error => error.message)).toEqual([
      'Fields with response name "x" conflict because "f" and "g" are different fields.',
      'Fragment Unused is not used by an operation.',
    ]);
  }
  expect(
    validate(schema, parse(conflict), [OverlappingFieldsCanBeMergedRule]).map(
      error => error.message,
    ),
  ).toEqual(['Fields with response name "x" conflict because "f" and "g" are different fields.']);
});

test('matches introspection depth errors for each root field', () => {
  const deep = 'fragment F on __Type { fields { type { fields { type { fields { name } } } } } }';
  const shallow = 'fragment F on __Type { fields { type { fields { name } } } }';
  for (const [count, source] of [
    [2, '{ a: __schema { types { ...F } } b: __schema { types { ...F } } } ' + deep],
    [
      1,
      '{ a: __schema { types { ...F } } b: __schema { types { fields { type { ...F } } } } c: __schema { types { ...F } } } ' +
        shallow,
    ],
    [
      1,
      '{ b: __schema { types { fields { type { ...F } } } } a: __schema { types { ...F } } } ' +
        shallow,
    ],
    [
      2,
      '{ a: __schema { types { ...F } } ...Q } fragment Q on Query { c: __schema { types { ...F } } } ' +
        deep,
    ],
    [
      2,
      'query A { a: __schema { types { ...F } } } query B { b: __schema { types { ...F } } } ' +
        deep,
    ],
    [2, '{ a: __type(name: "Query") { ...F } b: __type(name: "Query") { ...F } } ' + deep],
    [
      2,
      '{ a: __schema { types { ...F } } b: __schema { types { ...F } } } fragment F on __Type { fields { type { ...F } } }',
    ],
    [0, '{ __type(name: "Query") { possibleTypes { interfaces { name } } } }'],
    [1, '{ __type(name: "Query") { possibleTypes { interfaces { possibleTypes { name } } } } }'],
    [
      1,
      '{ __type(name: "Query") { inputFields { type { inputFields { type { inputFields { name } } } } } } }',
    ],
    [1, '{ __type(name: "Query") { fields { type { possibleTypes { interfaces { name } } } } } }'],
  ] as const) {
    const rules = [stock.MaxIntrospectionDepthRule];
    const errors = stock.validate(reference, stock.parse(source), rules);
    const message = 'Maximum introspection depth exceeded';
    expect(errors.map(error => error.message)).toEqual(Array(count).fill(message));
    const coordinate = source.includes('__type(') ? 'Query.__type' : 'Query.__schema';
    expect(json(validate(schema, parse(source), [MaxIntrospectionDepthRule]))).toEqual(
      Array(count).fill({ message, extensions: { coordinate } }),
    );
  }
});

test('walks a fragment shared by admitted introspection roots once', () => {
  let roots = '';
  for (let index = 0; index < 50; index++) roots += ' a' + index + ': __schema { types { ...F } }';
  const document = parse(
    '{' +
      roots +
      ' } fragment F on __Type { fields { ...G } } fragment G on __Field { type { name } }',
  );
  const info = new TypeInfo(schema);
  const report = vi.fn();
  const context = new ValidationContext(schema, document, info, report);
  const fragment = vi.spyOn(context, 'getFragment');
  visit(document, visitWithTypeInfo(info, MaxIntrospectionDepthRule(context)));
  expect(report).not.toHaveBeenCalled();
  expect(fragment.mock.calls).toEqual([['F'], ['G']]);
});

test('retains only completed rules across repeated merge aborts on the same root', () => {
  const document = exhaustiveDocument;
  const passes = validationPasses(document, schema)!;
  const merge = OverlappingFieldsCanBeMergedRule;
  const subset = FieldsOnCorrectTypeRule;
  for (let run = 0; run < 2; run++) {
    expect(json(validate(schema, document, [subset, merge]))).toEqual(aborted);
    expect(passes.has(merge)).toBe(false);
    expect(passes.has(subset)).toBe(false);
  }
  expect(validate(schema, document, [subset])).toEqual([]);
  expect(passes.has(subset)).toBe(true);
  expect(json(validate(schema, document))).toEqual(aborted);
  expect(passes.has(merge)).toBe(false);
  expect(passes.has(subset)).toBe(true);
  const delegate: ValidationRule = context => merge(context);
  for (let run = 0; run < 2; run++) {
    expect(json(validate(schema, document, [delegate]))).toEqual(aborted);
    expect(passes.has(delegate)).toBe(false);
  }
});

test('honors an earlier error cutoff and discards earlier diagnostics when merging aborts first', () => {
  const document = parse('{ missing ' + 'f '.repeat(exhaustiveFields) + '}');
  const rules = [FieldsOnCorrectTypeRule, OverlappingFieldsCanBeMergedRule];
  expect(json(validate(schema, document, rules, { maxErrors: 0 }))).toEqual([
    { message: 'Too many validation errors, error limit reached. Validation aborted.' },
  ]);
  expect(json(validate(schema, document, rules, { maxErrors: 1 }))).toEqual(aborted);
});

test('aborts when identical fields exhaust the native merge budget', () => {
  expect(json(validate(schema, exhaustiveDocument, [OverlappingFieldsCanBeMergedRule]))).toEqual(
    aborted,
  );
});

test('applies the fragment argument profile during direct rule invocation', () => {
  const source = '{ ...A(n: 1) ...A(n: 2) } fragment A($n: Int) on Query { v(n: $n) }';
  const document = parse(source, { [fragmentArgumentsOption]: true });
  const info = new TypeInfo(schema);
  const report = vi.fn();
  const context = new ValidationContext(schema, document, info, report);
  visit(document, visitWithTypeInfo(info, OverlappingFieldsCanBeMergedRule(context)));
  expect(report).toHaveBeenCalledWith(
    expect.objectContaining({
      message: 'Spreads of fragment A conflict because they have different arguments.',
    }),
  );
});

test('returns only the abort even after an earlier operation has reported an error', () => {
  const source = 'query First { missing } query Second ' + exhaustiveSource;
  expect(json(validate(schema, parse(source)))).toEqual(aborted);
});

test('leaves sibling custom visitors pending when a delegated merge interrupts traversal', () => {
  const document = exhaustiveDocument;
  const enter = vi.fn();
  const sibling: ValidationRule = () => ({ Document: { enter } });
  const delegate: ValidationRule = context => OverlappingFieldsCanBeMergedRule(context);
  expect(json(validate(schema, document, [sibling, delegate]))).toEqual(aborted);
  expect(validate(schema, document, [sibling])).toEqual([]);
  expect(validate(schema, document, [sibling])).toEqual([]);
  expect(enter).toHaveBeenCalledTimes(2);
});

test('charges each distinct spread argument tree once', () => {
  const fragment = ' fragment B($n: [Int]) on __Schema { types { name } }';
  const source = (count: number) => {
    let body = '{';
    for (let index = 0; index < count; index++) {
      body +=
        ' a' +
        index +
        ': __schema { __typename ...B(n: [' +
        index +
        ' ' +
        '1 '.repeat(1024) +
        ']) }';
    }
    return body + ' }' + fragment;
  };
  const check = (count: number) =>
    json(
      validate(schema, parse(source(count), { [fragmentArgumentsOption]: true }), [
        OverlappingFieldsCanBeMergedRule,
      ]),
    );
  expect(check(1)).toEqual([]);
  expect(check(500)).toEqual(aborted);
});

test('charges each field argument once, including reordered object fields', () => {
  const rules = [OverlappingFieldsCanBeMergedRule];
  const a = 'v(n: {a: [1 2 3 4] b: 5}) ';
  const b = 'v(n: {b: 5 a: [1 2 3 4]}) ';
  expect(validate(schema, parse('{' + a + b + '}'), rules)).toEqual([]);
  expect(validate(schema, parse('{' + a + b.replace('4', '6') + '}'), rules)).toHaveLength(1);
  expect(validate(schema, parse('{' + (a + b).repeat(190) + '}'), rules)).toEqual([]);
});

test.each([255, 256, 257, 70_000])(
  'retains the schema coordinate for a field of length %i',
  length => {
    const parent = 'Root'.repeat(100);
    const against = buildSchema(`schema { query: ${parent} } type ${parent} { value: Int }`);
    const field = 'x'.repeat(length);
    const document = parse('{ ' + field + ' }');
    const excerpt = length > 256 ? field.slice(0, 256) + '... (truncated)' : field;
    expect(validate(against, document, [FieldsOnCorrectTypeRule])).toMatchObject([
      {
        message: 'Field ' + excerpt + ' is not defined on ' + parent + '.',
        extensions: { coordinate: parent },
      },
    ]);
  },
);

test.each([1, 300, Infinity])(
  'matches direct and delegated field errors above the native text budget with maxErrors %s',
  maxErrors => {
    const document = parse('{ ' + ('x'.repeat(250) + ' ').repeat(300) + '}');
    const delegate: ValidationRule = context => FieldsOnCorrectTypeRule(context);
    const direct = validate(schema, document, [FieldsOnCorrectTypeRule], { maxErrors });
    const delegated = validate(schema, document, [delegate], { maxErrors });
    expect(direct).toHaveLength(maxErrors === 1 ? 2 : 300);
    expect(delegated).toHaveLength(direct.length);
    expect(json(delegated)).toEqual(json(direct));
  },
);
