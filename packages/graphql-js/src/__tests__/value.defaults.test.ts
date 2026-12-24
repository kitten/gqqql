// @ref LLP 0011#variable-and-argument-adaptation
import { expect, test, vi } from 'vitest';
import {
  buildSchema,
  DirectiveLocation,
  executeSync,
  extendSchema,
  lexicographicSortSchema,
  GraphQLID,
  GraphQLError,
  getArgumentValues,
  introspectionFromSchema,
  getDirectiveValues,
  GraphQLBoolean,
  GraphQLDirective,
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLFloat,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLString,
  parse,
  parseConstValue,
  printSchema,
  validateSchema,
  type FieldNode,
  type GraphQLFieldConfig,
  type GraphQLFieldConfigArgumentMap,
  type OperationDefinitionNode,
} from '../index';

function field(source: string) {
  return (parse(source).definitions[0] as OperationDefinitionNode).selectionSet
    .selections[0] as FieldNode;
}

function queryWithFind(find: GraphQLFieldConfig<unknown, unknown>) {
  return new GraphQLObjectType({ name: 'Query', fields: { find } });
}

function tagWithArgs(args: GraphQLFieldConfigArgumentMap) {
  return new GraphQLDirective({ name: 'tag', locations: [DirectiveLocation.FIELD], args });
}

function introspectedDefault(schema: GraphQLSchema) {
  return introspectionFromSchema(schema).__schema.types.find(type => type.name === 'Query')!
    .fields![0].args![0].defaultValue!;
}

const shade = new GraphQLEnumType({ name: 'Shade', values: { DARK: { value: 7 } } });
const token = new GraphQLScalarType({
  name: 'Token',
  coerceInputValue: value => 'input:' + String(value),
  coerceInputLiteral: node => (node.kind === 'StringValue' ? 'literal:' + node.value : undefined),
  coerceOutputValue() {
    throw new Error('Expected an internal token');
  },
});
const args = {
  shade: { type: shade, default: { value: 'DARK' } },
  legacy: { type: shade, defaultValue: 7 },
  token: { type: token, default: { value: 'x' } },
  literal: { type: token, default: { literal: parseConstValue('"y"') } },
  n: { type: new GraphQLNonNull(GraphQLInt), default: { value: 0 } },
  flag: { type: GraphQLBoolean, default: { value: false } },
  text: { type: GraphQLString, default: { value: '' } },
  empty: { type: GraphQLString, default: { value: null } },
};
const expected = {
  shade: 7,
  legacy: 7,
  token: 'input:x',
  literal: 'literal:y',
  n: 0,
  flag: false,
  text: '',
  empty: null,
};

test('prints external defaults and resolves omitted arguments with the corresponding input hooks', () => {
  const resolve = vi.fn((_: unknown, _values: unknown) => 1);
  const query = queryWithFind({ type: GraphQLInt, args, resolve });
  const schema = new GraphQLSchema({ query });
  expect(printSchema(schema)).toContain('shade: Shade = DARK');
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({ data: { find: 1 } });
  expect(resolve.mock.calls[0][1]).toEqual(expected);
});

test('applies both default forms to omitted arguments and absent variables, preserving explicit null', () => {
  const tag = tagWithArgs(args);
  const query = queryWithFind({ type: GraphQLInt, args });
  const node = field('{ find(shade: $missing) @tag }');
  expect(getArgumentValues(query.getFields().find, node)).toEqual(expected);
  expect(getDirectiveValues(tag, node)).toEqual(expected);
  expect(getDirectiveValues(tag, field('{ find @tag(shade: null) }'))).toEqual({
    ...expected,
    shade: null,
  });
});

test('coerces nested external defaults and omitted input fields', () => {
  const filter = new GraphQLInputObjectType({
    name: 'Filter',
    fields: {
      shades: { type: new GraphQLList(shade) },
      token: args.token,
      literal: args.literal,
    },
  });
  const query = queryWithFind({
    type: GraphQLInt,
    args: {
      filter: { type: filter, default: { value: { shades: ['DARK'] } } },
    },
  });
  expect(printSchema(new GraphQLSchema({ query }))).toContain('shades: [DARK]');
  for (const source of ['{ find }', '{ find(filter: { shades: DARK }) }']) {
    expect(getArgumentValues(query.getFields().find, field(source))).toEqual({
      filter: { shades: [7], token: 'input:x', literal: 'literal:y' },
    });
  }
});

test('reads a lazy SDL default only when omitted and reuses its coerced value', () => {
  const schema = buildSchema('scalar Token type Query { find(key: Token = "x"): Int }');
  const scalar = schema.getType('Token') as GraphQLScalarType;
  const read = (scalar.parseLiteral = vi.fn(() => 'parsed'));
  const find = schema.getQueryType()!.getFields().find;
  expect(getArgumentValues(find, field('{ find(key: null) }'))).toEqual({ key: null });
  expect(read).not.toHaveBeenCalled();
  for (let i = 0; i < 2; i++)
    expect(getArgumentValues(find, field('{ find }'))).toEqual({ key: 'parsed' });
  expect(read).toHaveBeenCalledTimes(1);
});

test('keeps external inputs distinct when a scalar prints a shared literal', () => {
  const shared = parseConstValue('false');
  const scalar = new GraphQLScalarType({
    name: 'Flag',
    valueToLiteral: () => shared,
    coerceInputValue: value => String(value),
    coerceInputLiteral: () => 'literal',
  });
  const query = queryWithFind({
    type: GraphQLString,
    args: {
      first: { type: scalar, default: { value: false } },
      second: { type: scalar, default: { value: 0 } },
      third: { type: scalar, default: { literal: shared } },
    },
    resolve: (_, { first, second, third }) => [first, second, third].join(','),
  });
  const schema = new GraphQLSchema({ query });
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
    data: { find: 'false,0,literal' },
  });
});

test('keeps unprintable external inputs available to execution and standalone readers', () => {
  for (const [value, valueToLiteral] of [
    [Symbol('opaque'), undefined],
    ['x', () => undefined],
    [
      'y',
      () => {
        throw new Error('unprintable');
      },
    ],
  ] as const) {
    const type = new GraphQLScalarType({
      name: 'Opaque',
      valueToLiteral,
      coerceInputValue: input => String(input),
    });
    const query = queryWithFind({
      type: GraphQLString,
      args: { x: { type: new GraphQLNonNull(type), default: { value } } },
      resolve: (_, args) => args.x,
    });
    const schema = new GraphQLSchema({ query });
    expect(getArgumentValues(query.getFields().find, field('{ find }'))).toEqual({
      x: String(value),
    });
    expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
      data: { find: String(value) },
    });
    expect(() => printSchema(schema)).toThrow();
  }
});

test('omits undefined input members and accepts iterable list defaults', () => {
  const type = new GraphQLInputObjectType({
    name: 'Filter',
    fields: {
      optional: { type: shade },
      req: { type: new GraphQLNonNull(GraphQLInt) },
      shades: { type: new GraphQLList(shade) },
    },
  });
  const value = { optional: undefined, req: 1, shades: new Set(['DARK']) };
  const query = queryWithFind({
    type: GraphQLString,
    args: { x: { type, default: { value } } },
    resolve: (_, args) => JSON.stringify(args.x),
  });
  const schema = new GraphQLSchema({ query });
  const x = { req: 1, shades: [7] };
  expect(printSchema(schema)).toContain('req: 1, shades: [DARK]');
  expect(getArgumentValues(query.getFields().find, field('{ find }'))).toEqual({ x });
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
    data: { find: JSON.stringify(x) },
  });
});

test('keeps the sign of a negative zero default', () => {
  const query = queryWithFind({
    type: GraphQLBoolean,
    args: { x: { type: GraphQLFloat, default: { value: -0 } } },
    resolve: (_, args) => Object.is(args.x, -0),
  });
  expect(getArgumentValues(query.getFields().find, field('{ find }')).x).toBe(-0);
  expect(printSchema(new GraphQLSchema({ query }))).toContain('Float = 0');
  expect(
    executeSync({ schema: new GraphQLSchema({ query }), document: parse('{ find }') }),
  ).toEqual({ data: { find: true } });
});

test.each([{ value: 'x' }, { literal: parseConstValue('"x"') }])(
  'prefers and reuses a programmatic default %j',
  supplied => {
    let calls = 0;
    const type = new GraphQLScalarType({
      name: 'Count',
      coerceInputValue: () => ++calls,
      coerceInputLiteral: () => ++calls,
    });
    const args = { x: { type, default: supplied, defaultValue: 100 } };
    const query = queryWithFind({ type: GraphQLInt, args, resolve: (_, args) => args.x });
    const schema = new GraphQLSchema({ query });
    const find = query.getFields().find;
    for (let i = 0; i < 2; i++) {
      expect(getArgumentValues(find, field('{ find }'))).toEqual({ x: 1 });
      expect(executeSync({ schema, document: parse('{ find }') })).toEqual({ data: { find: 1 } });
    }
    expect(calls).toBe(2);
  },
);

test('retries failed default coercion and keeps supplied literals independent', () => {
  const read = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('unavailable');
    })
    .mockReturnValue('ok');
  const scalar = new GraphQLScalarType({ name: 'Token', coerceInputLiteral: read });
  const filter = new GraphQLInputObjectType({
    name: 'Filter',
    fields: { tokens: { type: new GraphQLList(scalar) } },
  });
  const query = queryWithFind({
    type: GraphQLString,
    args: { x: { type: filter, default: { literal: parseConstValue('{ tokens: ["x"] }') } } },
    resolve: (_, args) => args.x.tokens[0],
  });
  const find = query.getFields().find;
  expect(() => getArgumentValues(find, field('{ find }'))).toThrow('unavailable');
  expect(getArgumentValues(find, field('{ find }'))).toEqual({ x: { tokens: ['ok'] } });
  const schema = new GraphQLSchema({ query });
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({ data: { find: 'ok' } });
  expect(read).toHaveBeenCalledTimes(3);
  read.mockReturnValue('supplied');
  expect(executeSync({ schema, document: parse('{ find(x: { tokens: ["x"] }) }') })).toEqual({
    data: { find: 'supplied' },
  });
});

test.each([{}, { req: undefined }, { req: 1, unknown: 2 }])(
  'rejects an invalid external input object default %j',
  value => {
    const type = new GraphQLInputObjectType({
      name: 'Input',
      fields: { req: { type: new GraphQLNonNull(GraphQLInt) } },
    });
    const tag = tagWithArgs({ x: { type, default: { value } } });
    expect(() => getDirectiveValues(tag, field('{ find @tag }'))).toThrow(/default field/);
  },
);

test.each(['null', '[1, 2]'])('a scalar printed as %s remains a single runtime input', source => {
  const valueToLiteral = vi.fn(() => parseConstValue(source));
  const scalar = new GraphQLScalarType({
    name: 'Token',
    valueToLiteral,
    coerceInputValue: value => 'input:' + String(value),
    coerceInputLiteral: () => 'literal',
  });
  const query = queryWithFind({
    type: GraphQLString,
    args: {
      x: { type: new GraphQLList(new GraphQLNonNull(scalar)), default: { value: 'x' } },
    },
    resolve: (_, { x }) => JSON.stringify(x),
  });
  const schema = new GraphQLSchema({ query });
  expect(getArgumentValues(query.getFields().find, field('{ find }'))).toEqual({ x: ['input:x'] });
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
    data: { find: '["input:x"]' },
  });
  expect(valueToLiteral).not.toHaveBeenCalled();
  expect(printSchema(schema)).toContain('find(x: [Token!] = ' + source + ')');
  expect(valueToLiteral).toHaveBeenCalledTimes(1);
  expect(introspectedDefault(schema)).toBe(source);
});

test('reads a typed list default through its array iterator once per definition', () => {
  const iterate = vi.fn(function* () {
    yield 3;
  });
  Object.defineProperty(iterate, 'call', { value: null });
  const value = Object.assign([1, , 2], { [Symbol.iterator]: iterate });
  const args = { x: { type: new GraphQLList(GraphQLInt), default: { value } } };
  const query = queryWithFind({
    type: GraphQLString,
    args,
    resolve: (_, { x }) => JSON.stringify(x),
  });
  const tag = tagWithArgs(args);
  const schema = new GraphQLSchema({ query, directives: [tag] });
  const node = field('{ find @tag }');
  expect(getArgumentValues(query.getFields().find, node).x).toEqual([3]);
  expect(getDirectiveValues(tag, node)!.x).toEqual([3]);
  expect(executeSync({ schema, document: parse('{find}') }).data?.find).toBe('[3]');
  expect(printSchema(schema)).toContain('x: [Int] = [3]');
  expect(iterate).toHaveBeenCalledTimes(2);
});

test('treats an array without an iterator as a singleton candidate for an external list', () => {
  const value = Object.assign([1], { [Symbol.iterator]: undefined });
  const args = { x: { type: new GraphQLList(GraphQLInt), default: { value } } };
  const tag = tagWithArgs(args);
  expect(() => getDirectiveValues(tag, field('{ find @tag }'))).toThrow(GraphQLError);
  const query = queryWithFind({ type: GraphQLInt, args });
  expect(validateSchema(new GraphQLSchema({ query }))).toHaveLength(1);
});

test('keeps undefined nullable list items as null in defaults', () => {
  const args = { x: { type: new GraphQLList(GraphQLInt), default: { value: [1, undefined, 2] } } };
  const query = queryWithFind({
    type: GraphQLString,
    args,
    resolve: (_, { x }) => JSON.stringify(x),
  });
  const schema = new GraphQLSchema({ query });
  expect(getArgumentValues(query.getFields().find, field('{ find }'))).toEqual({ x: [1, null, 2] });
  expect(printSchema(schema)).toContain('= [1, null, 2]');
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
    data: { find: '[1,null,2]' },
  });
});

test('preserves internal legacy scalar identity without invoking input or output hooks', () => {
  const internal = { id: 1 };
  const input = vi.fn(() => 'converted');
  const output = vi.fn(() => 'external');
  const type = new GraphQLScalarType({
    name: 'Token',
    coerceInputLiteral: input,
    coerceOutputValue: output,
    valueToLiteral: () => parseConstValue('"wrong"'),
  });
  const query = queryWithFind({
    type: GraphQLBoolean,
    args: { x: { type, defaultValue: internal } },
    resolve: (_, a) => a.x === internal,
  });
  const schema = new GraphQLSchema({ query });
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({ data: { find: true } });
  expect(input).not.toHaveBeenCalled();
  expect(output).not.toHaveBeenCalled();
  expect(printSchema(schema)).toContain('= "external"');
});

test('rejects invalid defaults on standalone fields and directives', () => {
  const input = new GraphQLInputObjectType({
    name: 'Input',
    fields: { req: { type: new GraphQLNonNull(GraphQLInt) } },
  });
  const one = new GraphQLInputObjectType({
    name: 'One',
    isOneOf: true,
    fields: { a: { type: GraphQLInt }, b: { type: GraphQLInt } },
  });
  for (const x of [
    { type: input, default: { literal: parseConstValue('{}') } },
    { type: input, default: { literal: parseConstValue('{req:1, unknown:2}') } },
    { type: one, default: { literal: parseConstValue('{}') } },
    { type: one, default: { literal: parseConstValue('{a:1,b:2}') } },
    { type: one, default: { value: { a: null } } },
    { type: one, default: { value: { a: 1, b: 2 } } },
    { type: GraphQLFloat, default: { value: NaN } },
    { type: new GraphQLList(new GraphQLNonNull(GraphQLInt)), default: { value: [1, undefined] } },
  ]) {
    const args = { x };
    const tag = tagWithArgs(args);
    const query = queryWithFind({ type: GraphQLString, args });
    const node = field('{ find @tag }');
    expect(() => getArgumentValues(query.getFields().find, node)).toThrow();
    expect(() => getDirectiveValues(tag, node)).toThrow();
  }
});

test('validates SDL defaults separately and shares the first execution result with helpers', () => {
  const schema = buildSchema('scalar Token type Query { find(x: Token = "x"): Int }');
  const scalar = schema.getType('Token') as GraphQLScalarType;
  let calls = 0;
  scalar.coerceInputLiteral = () => ++calls;
  const find = schema.getQueryType()!.getFields().find;
  find.resolve = (_, { x }) => x;
  expect(validateSchema(schema)).toEqual([]);
  expect(calls).toBe(1);
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({ data: { find: 2 } });
  expect(getArgumentValues(find, field('{ find }'))).toEqual({ x: 2 });
  expect(calls).toBe(2);
});

test('passes the supplied literal to validation and execution without replacing it', () => {
  const literal = parseConstValue('"x"');
  const read = vi.fn((node: unknown) => (node === literal ? 'original' : 'copy'));
  const type = new GraphQLScalarType({ name: 'Token', coerceInputLiteral: read });
  const query = queryWithFind({
    type: GraphQLString,
    args: { x: { type, default: { literal } } },
    resolve: (_, { x }) => x,
  });
  const schema = new GraphQLSchema({ query });
  expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
    data: { find: 'original' },
  });
  expect(getArgumentValues(query.getFields().find, field('{ find }'))).toEqual({ x: 'original' });
  expect(read).toHaveBeenCalledTimes(2);
  for (const [node] of read.mock.calls) expect(node).toBe(literal);
});

test('reports invalid custom scalar defaults during schema validation', () => {
  const type = new GraphQLScalarType({ name: 'Token', coerceInputValue: () => undefined });
  const query = queryWithFind({
    type: GraphQLString,
    args: { x: { type, default: { value: 'x' } } },
  });
  const schema = new GraphQLSchema({ query });
  expect(validateSchema(schema)).toMatchObject([{ message: expect.stringContaining('Token') }]);
});

test('keeps legacy scalar defaults internal across extension, sorting and reconstruction', () => {
  const type = new GraphQLScalarType({
    name: 'Token',
    coerceInputLiteral: () => 'reparsed',
    coerceOutputValue: value => 'output:' + value,
  });
  const args = { x: { type, defaultValue: 'original' } };
  const query = queryWithFind({ type: GraphQLString, args, resolve: (_, { x }) => x });
  const extended = extendSchema(
    new GraphQLSchema({ query }),
    parse('extend type Query { extra: Int }'),
  );
  for (const view of [extended, lexicographicSortSchema(extended)]) {
    for (const schema of [view, new GraphQLSchema(view.toConfig())]) {
      const find = schema.getQueryType()!.getFields().find;
      expect(find.args[0].default).toBeUndefined();
      expect(getArgumentValues(find, field('{ find }'))).toEqual({ x: 'original' });
      expect(executeSync({ schema, document: parse('{ find }') })).toEqual({
        data: { find: 'original' },
      });
      expect(printSchema(schema)).toContain('Token = "output:original"');
    }
  }
});

test('keeps numeric ID spelling and explicit nullable undefined across default consumers', () => {
  const args = {
    id: { type: GraphQLID, default: { value: 1e21 } },
    absent: { type: GraphQLInt, default: { value: undefined } },
  };
  const query = queryWithFind({
    type: GraphQLString,
    args,
    resolve: (_, values) => JSON.stringify(values),
  });
  const tag = tagWithArgs(args);
  const schema = new GraphQLSchema({ query, directives: [tag] });
  const document = parse('{ find @tag }');
  const node = field('{ find @tag }');
  const expected = { id: '1e+21', absent: null };
  expect(getArgumentValues(query.getFields().find, node)).toEqual(expected);
  expect(getDirectiveValues(tag, node)).toEqual(expected);
  expect(validateSchema(schema)).toEqual([]);
  expect(executeSync({ schema, document })).toEqual({ data: { find: JSON.stringify(expected) } });
  expect(printSchema(schema)).toContain('id: ID = "1e+21", absent: Int = null');
});

test.each([GraphQLInt, GraphQLFloat])(
  'converts exact bigint defaults for %s and rejects lossy input',
  type => {
    const value = type === GraphQLInt ? -2147483648n : 2n ** 60n;
    const invalid = type === GraphQLInt ? 2147483648n : value + 1n;
    const x = { type, default: { value } };
    const query = queryWithFind({ type, args: { x }, resolve: (_, args) => args.x });
    const schema = new GraphQLSchema({ query });
    expect(type.coerceInputValue(value)).toBe(Number(value));
    expect(getArgumentValues(query.getFields().find, field('{find}')).x).toBe(Number(value));
    expect(getDirectiveValues(tagWithArgs({ x }), field('{find @tag}'))!.x).toBe(Number(value));
    expect(executeSync({ schema, document: parse('{find}') })).toEqual({
      data: { find: Number(value) },
    });
    expect(() =>
      getDirectiveValues(
        tagWithArgs({ x: { type, default: { value: invalid } } }),
        field('{find @tag}'),
      ),
    ).toThrow(GraphQLError);
  },
);
