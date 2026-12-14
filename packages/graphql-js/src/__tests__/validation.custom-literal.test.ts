import { expect, test, vi } from 'vitest';
import { buildSchema, GraphQLError, graphqlSync, GraphQLScalarType, Kind, parse, validate, ValuesOfCorrectTypeRule } from '../index';

const sdl = 'scalar Token\ninput Box { list: [Token!] }\ntype Query { single(value: Token): String, boxed(value: Box): String }';

const fixtures = [
  ['inline', '{ single(value: "bad") }', { line: 1, column: 17 }],
  ['input object and list', '{\n  boxed(value: {list: ["ok",\n    "bad"]})\n}', { line: 3, column: 5 }],
  ['input object as scalar', '{ single(value: {labels: ["bad"]}) }', { line: 1, column: 17 }],
  ['variable default', 'query Q($value: Token = "bad") { single(value: $value) }', { line: 1, column: 25 }],
] as const;

for (const [label, source, location] of fixtures) {
  test('matches validation diagnostics for a custom scalar ' + label, () => {
    for (const throws of [true, false]) {
      const schema = buildSchema(sdl);
      const token = schema.getType('Token') as GraphQLScalarType;
      token.parseLiteral = node => {
        if (node.kind === Kind.STRING && node.value === 'ok') return 'ok';
        if (throws) throw new Error('Token rejected');
      };
      const printed = label === 'input object as scalar' ? '{ labels: ["bad"] }' : '"bad"';
      const error = {
        message: throws
          ? 'Expected value of type "Token", but encountered error "Token rejected"; found: ' + printed + '.'
          : 'Expected value of type "Token", found: ' + printed + '.',
        locations: [location],
      };
      expect(validate(schema, parse(source), [ValuesOfCorrectTypeRule]).map(issue => issue.toJSON())).toEqual([error]);
      const resolve = vi.fn();
      expect(JSON.parse(JSON.stringify(graphqlSync({
        schema, source, rootValue: { single: resolve, boxed: resolve }, variableValues: { value: 'ok' },
      })))).toEqual({ errors: [error] });
      expect(resolve).not.toHaveBeenCalled();
    }
  });
}

test.each([
  ['{}', '{  }'],
  ['"""first\nsecond"""', '"""\nfirst\nsecond\n"""'],
  ['"""' + 'x'.repeat(71) + '"""', '"""\n' + 'x'.repeat(71) + '\n"""'],
  [String.raw`"\u001b"`, String.raw`"\u001B"`],
])('retains the compatibility rendering of rejected literal %s', (literal, printed) => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  token.parseLiteral = () => undefined;
  const [error] = validate(schema, parse('{ single(value: ' + literal + ') }'));
  expect(error.toJSON()).toEqual({
    message: 'Expected value of type "Token", found: ' + printed + '.',
    locations: [{ line: 1, column: 17 }],
  });
});

test('preserves an explicit GraphQLError and honors noLocation', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  const error = new GraphQLError('Invalid token');
  token.parseLiteral = () => { throw error; };
  expect(validate(schema, parse('{ single(value: "bad") }'))[0]).toBe(error);
  token.parseLiteral = () => undefined;
  const doc = parse('{ single(value: "bad") }', { noLocation: true });
  expect(validate(schema, doc)[0]?.toJSON()).toEqual({
    message: 'Expected value of type "Token", found: "bad".',
  });
});

test('keeps literal locations when a host rebuilds the validation error from nodes', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  token.parseLiteral = () => undefined;
  const query = '{ first: single(value: "😀") second: single(value: "bad") }';
  const errors = validate(schema, parse(query));
  expect(errors.map(error => error.locations)).toEqual([
    [{ line: 1, column: query.indexOf('"😀"') + 1 }],
    [{ line: 1, column: query.indexOf('"bad"') + 1 }],
  ]);
  for (const error of errors) {
    const hostError = new GraphQLError(error.message, { nodes: error.nodes });
    expect(hostError.toJSON()).toEqual(error.toJSON());
    const loc = error.nodes?.[0]?.loc;
    expect(loc && query.slice(loc.start, loc.end)).toMatch(/^".+"$/u);
  }
});

test('uses the validation result for arguments and variable defaults in a combined shim request', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  token.parseLiteral = vi.fn((node, variables) => {
    expect(variables).toBeUndefined();
    return node.kind === Kind.STRING ? node.value : undefined;
  });
  const result = graphqlSync({
    schema, source: 'query Q($v: Token = "a") { single(value: $v) boxed(value: {list: ["b", "c"]}) }',
    rootValue: {
      single({ value }: { value: string }) { return value; },
      boxed({ value }: { value: { list: readonly string[] } }) { return value.list.join('+'); },
    },
  });
  expect(result).toEqual({ data: { single: 'a', boxed: 'b+c' } });
  expect(token.parseLiteral).toHaveBeenCalledTimes(3);
});
