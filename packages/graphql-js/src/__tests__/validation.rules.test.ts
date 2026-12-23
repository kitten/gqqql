import { expect, test, vi } from 'vitest';
import {
  BREAK,
  FieldsOnCorrectTypeRule,
  GraphQLInt,
  visit,
  GraphQLError,
  type GraphQLScalarType,
  buildSchema,
  parse,
  specifiedRules,
  validate,
  visitInParallel,
  KnownDirectivesRule,
  SingleFieldSubscriptionsRule,
  TypeInfo,
  type ASTVisitor,
  type ValidationRule,
  ValuesOfCorrectTypeRule,
  visitWithTypeInfo,
} from '../index';

test('checks shared subscription roots through both the specified and isolated rules', () => {
  const schema = buildSchema('type Query { q: Int } type Subscription { t: Int }');
  const operations = Array.from({ length: 6000 }, (_, i) => 'subscription S' + i + '{...A}').join(
    '\n',
  );
  const shared = operations + ' fragment A on Subscription {';
  const valid = parse(shared + '...B '.repeat(12000) + '} fragment B on Subscription { t }');
  expect(validate(schema, valid)).toEqual([]);

  const repeated = parse(shared + 't '.repeat(12000) + '}');
  expect(validate(schema, repeated, [SingleFieldSubscriptionsRule])).toEqual([]);
  expect(validate(schema, repeated)).toEqual([]);
});

test('keeps the canonical rule list frozen after a warm validation pass', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = parse('{ value }');
  const reject: ValidationRule = context => ({
    Field() {
      context.reportError(new GraphQLError('rejected'));
    },
  });
  expect(validate(schema, document)).toEqual([]);
  expect(validate(schema, document)).toEqual([]);
  expect(Object.isFrozen(specifiedRules)).toBe(true);
  expect(() => Array.prototype.push.call(specifiedRules, reject)).toThrow(TypeError);
  expect(validate(schema, document, [...specifiedRules, reject])[0].message).toBe('rejected');
});

test('reuses completed rules across copied lists and subsets on the same document and schema', () => {
  const schema = buildSchema('type Query { value: Int }');
  const other = buildSchema('type Query { different: Int }');
  const document = parse('{ value }');
  const makeRule = () =>
    vi.fn(function check() {
      return {};
    });
  const a = makeRule();
  const b = makeRule();
  const c = makeRule();
  expect(validate(schema, document, [a])).toEqual([]);
  expect(validate(schema, document)).toEqual([]);
  expect(validate(schema, document)).toEqual([]);
  expect(validate(other, document)).toHaveLength(1);
  expect(() => validate(schema, document, undefined, { maxErrors: -1 })).toThrow(RangeError);
  expect(validate(schema, document, [...specifiedRules, a, b])).toEqual([]);
  expect(validate(schema, document, [b, a, c])).toEqual([]);
  expect(validate(schema, document, [b])).toEqual([]);
  expect(validate(other, document, [a])).toEqual([]);
  expect(validate(schema, document, [a])).toEqual([]);
  expect(validate(schema, document, [a], { maxErrors: 0 })).toEqual([]);
  expect(() => validate(schema, document, [a], { maxErrors: 1.5 })).toThrow(RangeError);
  expect(a).toHaveBeenCalledTimes(2);
  expect(b).toHaveBeenCalledOnce();
  expect(c).toHaveBeenCalledOnce();
  expect(validate(schema, document, [a], { hideSuggestions: false })).toEqual([]);
  expect(validate(schema, document, [a], { hideSuggestions: false })).toEqual([]);
  expect(validate(schema, document, [a], { allowEmptySelectionSets: true })).toEqual([]);
  expect(validate(schema, document, [a])).toEqual([]);
  expect(a).toHaveBeenCalledTimes(5);
  const replacement = { ...document };
  validate(schema, replacement, [a]);
  expect(a).toHaveBeenCalledTimes(6);
  validate(schema, replacement, [a]);
  expect(a).toHaveBeenCalledTimes(7);
});

test('keeps independent completed custom checks on invalid inputs and retries failures', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = parse('{ missing }');
  const passed = vi.fn(() => ({}));
  const failed = vi.fn<ValidationRule>(context => ({
    Field() {
      context.reportError(new GraphQLError('rejected'));
    },
  }));
  expect(validate(schema, document, [])).toEqual([]);
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(
      validate(schema, document, [...specifiedRules, passed, failed]).map(error => error.message),
    ).toEqual(['Field missing is not defined on Query.', 'rejected']);
  }
  expect(passed).toHaveBeenCalledOnce();
  expect(failed).toHaveBeenCalledTimes(2);
  expect(
    validate(schema, document, [FieldsOnCorrectTypeRule, FieldsOnCorrectTypeRule]),
  ).toHaveLength(2);
});

test('never reuses interrupted, edited or throwing visitors as completed checks', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = parse('{ value }');
  const a = vi.fn(() => ({}));
  const stop = vi.fn(() => ({ Field: () => BREAK }));
  const edit = vi.fn(() => ({ Field: () => null }));
  const fail: ValidationRule = context => ({
    Field() {
      context.reportError(new GraphQLError('rejected'));
    },
  });
  const abort = () => {
    throw new Error('abort');
  };
  expect(validate(schema, document, [a, fail], { maxErrors: 0 })[0].message).toContain(
    'error limit',
  );
  expect(() => validate(schema, document, [a, abort])).toThrow('abort');
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(validate(schema, document, [a, edit])).toEqual([]);
    expect(validate(schema, document, [stop])).toEqual([]);
  }
  expect(a).toHaveBeenCalledTimes(4);
  expect(stop).toHaveBeenCalledTimes(2);
  expect(edit).toHaveBeenCalledTimes(2);
});

test('observes a changed scalar implementation behind an existing shim adapter', () => {
  const schema = buildSchema('scalar Token type Query { value(input: Token): Int }');
  const scalar = schema.getType('Token') as GraphQLScalarType;
  const document = parse('{ value(input: "ok") }');
  scalar.parseLiteral = () => 'ok';
  expect(validate(schema, document)).toEqual([]);
  scalar.parseLiteral = () => undefined;
  expect(validate(schema, document, [...specifiedRules])).toHaveLength(1);
});

test.each([BREAK, false])('never admits a nested interruption (%s) as a completed rule', signal => {
  const schema = buildSchema('type Query { value: Int }');
  const doc = parse('{ value }');
  const independent = vi.fn(() => ({}));
  let attempts = 0;
  const rule: ValidationRule = context =>
    visitInParallel([
      visitWithTypeInfo(
        new TypeInfo(schema),
        visitInParallel([
          {
            Field() {
              if (++attempts === 1) return signal;
              context.reportError(new GraphQLError('rejected'));
            },
          },
        ]),
      ),
    ]);
  expect(validate(schema, doc, [rule, independent])).toEqual([]);
  expect(validate(schema, doc, [independent, rule])[0]?.message).toBe('rejected');
  expect(independent).toHaveBeenCalledOnce();
});

test('runs custom-only rules without converting a foreign document', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = { ...parse('{ value }') };
  const convert = vi.spyOn(document.definitions, 'map');
  const field = vi.fn(() => undefined);
  try {
    expect(validate(schema, document, [() => ({ Field: field })])).toEqual([]);
    expect(field).toHaveBeenCalledOnce();
    expect(convert).not.toHaveBeenCalled();
    expect(() => validate(schema, document, [], { maxErrors: -1 })).toThrow(RangeError);
  } finally {
    convert.mockRestore();
  }
});

test('checks introspection in foreign trees and replacements introduced by custom rules', () => {
  const schema = buildSchema('type Query { value: Int }');
  const ordinary = structuredClone(parse('{ value }'));
  const deep = structuredClone(
    parse('{ __schema { types { fields { type { fields { type { fields { name } } } } } } } }'),
  );
  const replace: ValidationRule = () => ({ Document: () => deep });
  for (const options of [
    undefined,
    { hideSuggestions: false },
    { allowEmptySelectionSets: true },
  ]) {
    const parsed = parse('{value}');
    expect(validate(schema, parsed, undefined, options)).toEqual([]);
    expect(
      validate(schema, parsed, [...specifiedRules, replace], options).map(error => error.message),
    ).toEqual(['Maximum introspection depth exceeded']);
  }
  expect(validate(schema, ordinary)).toEqual([]);
  expect(
    validate(schema, ordinary, [...specifiedRules, replace]).map(error => error.message),
  ).toEqual(['Maximum introspection depth exceeded']);
  expect(validate(schema, deep).map(error => error.message)).toEqual([
    'Maximum introspection depth exceeded',
  ]);
});

test('preserves kind precedence and callback positions through visitor wrappers', () => {
  const schema = buildSchema('type Query { value: Int }');
  const document = parse('{ value }');
  const events: string[] = [];
  const visitor: ASTVisitor = {
    Field: {
      leave(node) {
        events.push('-' + node.name.value);
      },
    },
    enter: {
      Field() {
        throw new Error('shadowed enter');
      },
      Name(node, key, parent, path, ancestors) {
        expect(this).toBe(visitor);
        expect(key).toBe('name');
        expect(parent).toMatchObject({ kind: 'Field', name: node });
        expect(path).toEqual(['definitions', 0, 'selectionSet', 'selections', 0, 'name']);
        expect(ancestors[0]).toBe(document);
        events.push('+' + node.value);
      },
    },
    leave: {
      Field() {
        throw new Error('shadowed leave');
      },
    },
  };
  for (const wrapped of [
    visitor,
    visitInParallel([visitor]),
    visitWithTypeInfo(new TypeInfo(schema), visitor),
  ]) {
    visit(document, wrapped);
    expect(events.splice(0)).toEqual(['+value', '-value']);
  }
});

test('restores TypeInfo after nested inputs and skips generic leave for specific functions', () => {
  const schema = buildSchema('input I { a: Int = 4 } type Query { f(x: [I]): Int g: Int }');
  const info = new TypeInfo(schema, GraphQLInt);
  const leaves: string[] = [];
  visit(
    parse('{ f(x: [{a: 1}]) g }'),
    visitWithTypeInfo(info, {
      Field() {
        expect(info.getInputType()).toBeUndefined();
        expect(info.getDefaultValue()).toBeUndefined();
      },
      IntValue() {
        expect(info.getDefaultValue()).toBe(4);
        expect(info.getParentInputType()?.toString()).toBe('I');
      },
      leave(node) {
        leaves.push(node.kind);
      },
    }),
  );
  expect(leaves).not.toContain('Field');
  expect(leaves).not.toContain('IntValue');
  expect(info.getInputType()).toBe(GraphQLInt);
  expect(info.getFieldDef()).toBeUndefined();
});

test('retains lazy default coercion errors during type tracking on foreign documents', () => {
  const schema = buildSchema('scalar Token type Query { f(x: Token = "bad"): Int }');
  const scalar = schema.getType('Token') as GraphQLScalarType;
  scalar.parseLiteral = node => {
    if (node.kind === 'StringValue' && node.value === 'bad') throw new Error('invalid default');
    return 'ok';
  };
  const document = parse('{ f(x: "ok") }');
  expect(validate(schema, document)).toEqual([]);
  expect(() => validate(schema, structuredClone(document))).toThrow('invalid default');
});

test('keeps directive locations and input object checks with their public rules', () => {
  const schema = buildSchema('input I { required: Int! } type Query { f(i: I): Int }');
  const document = parse('query @skip(if: true) { f(i: { bad: 1 }) }');
  const messages = (rules: readonly ValidationRule[]) =>
    validate(schema, document, rules).map(error => error.message);
  expect(messages([KnownDirectivesRule])).toEqual(['Directive @skip is not allowed on QUERY.']);
  expect(messages([ValuesOfCorrectTypeRule])).toEqual(
    expect.arrayContaining([
      'Unknown input field bad.',
      'Required input field required is missing.',
    ]),
  );
  expect(
    messages(
      specifiedRules.filter(
        rule => rule !== KnownDirectivesRule && rule !== ValuesOfCorrectTypeRule,
      ),
    ),
  ).toEqual([]);
});
