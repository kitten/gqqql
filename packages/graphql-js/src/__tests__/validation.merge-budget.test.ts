import { expect, test, vi } from 'vitest';
import { fragmentArgumentsOption } from '@gqqql/ast';
import * as stock from 'graphql';
import {
  GraphQLError, MaxIntrospectionDepthRule, OverlappingFieldsCanBeMergedRule, TypeInfo, ValidationContext,
  buildSchema, getIntrospectionQuery, graphqlSync, parse, specifiedRules, validate, visit, visitWithTypeInfo,
  type ValidationRule,
} from '../index';

const sdl = 'type Query { f: Int g: Int v(n: Int): Int }';
const schema = buildSchema(sdl);
const reference = stock.buildSchema(sdl);
const aborted = [{ message: 'Validation aborted.' }];

function repeated(count: number, field = 'f'): string {
  return '{ ' + (field + ' ').repeat(count) + '}';
}

function spreadScopes(scopes: number, fields: string): string {
  let source = '{';
  for (let index = 0; index < scopes; index++) source += ' a' + index + ': __schema { __typename ...A }';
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

function expected(source: string, options?: { maxErrors?: number }): unknown[] {
  return json(stock.validate(reference, stock.parse(source), undefined, options));
}

test('aborts repeated response names at the pinned comparison budget', () => {
  for (const count of [707, 708]) {
    const source = repeated(count);
    const outcome = count === 707 ? [] : aborted;
    expect(expected(source)).toEqual(outcome);
    expect(json(validate(schema, parse(source)))).toEqual(outcome);
  }
});

test('aborts repeated fragment fields spread into many scopes', () => {
  const source = spreadScopes(100, '__typename '.repeat(1000));
  expect(expected(source)).toEqual(aborted);
  expect(json(validate(schema, parse(source)))).toEqual(aborted);
});

test('aborts flattening a wide fragment into many scopes', () => {
  const source = spreadScopes(800, distinct(800));
  expect(expected(source)).toEqual([]);
  expect(json(validate(schema, parse(source)))).toEqual(aborted);
});

test('aborts fragment-argument documents at the same budget', () => {
  const variable = ' fragment V($n: Int) on Query { v(n: $n) }';
  const scoped = (source: string) => parse(source.replace('{', '{ ...V(n: 1)') + variable, { [fragmentArgumentsOption]: true });
  expect(validate(schema, scoped(repeated(2)))).toEqual([]);
  let chain = '';
  for (let index = 0; index < 1200; index++) chain += ' fragment T' + index + ' on Query { ...T' + (index + 1) + ' }';
  for (const source of [
    repeated(800), spreadScopes(100, '__typename '.repeat(1000)), spreadScopes(800, distinct(800)),
    '{ ...T0 }' + chain + ' fragment T1200 on Query { f }',
  ]) {
    expect(json(validate(schema, scoped(source)))).toEqual(aborted);
  }
});

test('shares one merge budget across a document and renews it for each validation', () => {
  const within = parse(repeated(520));
  const across = 'query A ' + repeated(520) + ' query B ' + repeated(520, 'g');
  expect(expected(across)).toEqual(aborted);
  expect(json(validate(schema, parse(across)))).toEqual(aborted);
  for (let run = 0; run < 2; run++) expect(validate(schema, within)).toEqual([]);
});

test('returns only the merge abort for every rule selection', () => {
  const source = '{ missing ' + 'f '.repeat(800) + '}';
  const document = parse(source);
  const visited = vi.fn();
  const extra: ValidationRule = () => ({ Field: visited });
  expect(expected(source)).toEqual(aborted);
  for (const rules of [undefined, [OverlappingFieldsCanBeMergedRule], [...specifiedRules, extra]]) {
    expect(json(validate(schema, document, rules))).toEqual(aborted);
  }
  expect(visited).not.toHaveBeenCalled();
});

test('keeps the merge abort outside the error cap', () => {
  const source = repeated(800);
  expect(expected(source, { maxErrors: 0 })).toEqual(aborted);
  expect(json(validate(schema, parse(source), undefined, { maxErrors: 0 }))).toEqual(aborted);
  expect(JSON.parse(JSON.stringify(graphqlSync({ schema, source }))))
    .toEqual(JSON.parse(JSON.stringify(stock.graphqlSync({ schema: reference, source }))));
});

test('throws the merge abort from a directly invoked rule and reports it from a delegating rule', () => {
  const document = parse(repeated(800));
  const info = new TypeInfo(schema);
  const errors: GraphQLError[] = [];
  const context = new ValidationContext(schema, document, info, error => { errors.push(error); });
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
  expect(expected(introspection)).toEqual([]);
  expect(validate(schema, parse(introspection))).toEqual([]);

  const shared = spreadScopes(200, distinct(100));
  expect(expected(shared)).toEqual([]);
  expect(validate(schema, parse(shared))).toEqual([]);

  const conflict = '{ x: f x: g ' + 'f '.repeat(300) + '} fragment Unused on Query { f }';
  expect(expected(conflict)).toHaveLength(2);
  for (const rules of [undefined, [...specifiedRules]]) {
    expect(validate(schema, parse(conflict), rules).map(error => error.message)).toEqual([
      'Fields with response name "x" conflict because "f" and "g" are different fields.',
      'Fragment Unused is not used by an operation.',
    ]);
  }
  expect(validate(schema, parse(conflict), [OverlappingFieldsCanBeMergedRule]).map(error => error.message)).toEqual([
    'Fields with response name "x" conflict because "f" and "g" are different fields.',
  ]);
});

test('matches introspection depth errors for each root field', () => {
  const deep = 'fragment F on __Type { fields { type { fields { type { fields { name } } } } } }';
  const shallow = 'fragment F on __Type { fields { type { fields { name } } } }';
  for (const source of [
    '{ a: __schema { types { ...F } } b: __schema { types { ...F } } } ' + deep,
    '{ a: __schema { types { ...F } } b: __schema { types { fields { type { ...F } } } } c: __schema { types { ...F } } } ' + shallow,
    '{ b: __schema { types { fields { type { ...F } } } } a: __schema { types { ...F } } } ' + shallow,
    '{ a: __schema { types { ...F } } ...Q } fragment Q on Query { c: __schema { types { ...F } } } ' + deep,
    'query A { a: __schema { types { ...F } } } query B { b: __schema { types { ...F } } } ' + deep,
    '{ a: __type(name: "Query") { ...F } b: __type(name: "Query") { ...F } } ' + deep,
    '{ a: __schema { types { ...F } } b: __schema { types { ...F } } } fragment F on __Type { fields { type { ...F } } }',
  ]) {
    const rules = [stock.MaxIntrospectionDepthRule];
    const errors = stock.validate(reference, stock.parse(source), rules);
    expect(errors.length).toBeGreaterThan(0);
    const coordinate = source.includes('__type(') ? 'Query.__type' : 'Query.__schema';
    expect(json(validate(schema, parse(source), [MaxIntrospectionDepthRule]))).toEqual(
      errors.map(({ message }) => ({ message, extensions: { coordinate } })),
    );
  }
});

test('walks a fragment shared by admitted introspection roots once', () => {
  let roots = '';
  for (let index = 0; index < 50; index++) roots += ' a' + index + ': __schema { types { ...F } }';
  const document = parse('{' + roots + ' } fragment F on __Type { fields { ...G } } fragment G on __Field { type { name } }');
  const info = new TypeInfo(schema);
  const report = vi.fn();
  const context = new ValidationContext(schema, document, info, report);
  const fragment = vi.spyOn(context, 'getFragment');
  visit(document, visitWithTypeInfo(info, MaxIntrospectionDepthRule(context)));
  expect(report).not.toHaveBeenCalled();
  expect(fragment.mock.calls).toEqual([['F'], ['G']]);
});
