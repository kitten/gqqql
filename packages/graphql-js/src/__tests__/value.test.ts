// @ref LLP 0011#variable-and-argument-adaptation
import { expect, test } from 'vitest';
import {
  astFromValue,
  buildSchema,
  executeSync,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLScalarType,
  parse,
  parseValue,
  print,
  valueFromAST,
  type GraphQLEnumType,
} from '../index';

test('adapts supplied enum paths without traversing omitted type chains or recursing through variables', () => {
  const count = 7000;
  const inputs = Array.from(
    { length: count },
    (_, i) => 'input I' + i + ' { next: I' + (i + 1) + ' }',
  );
  const nested = '['.repeat(count) + 'Int' + ']'.repeat(count);
  const schema = buildSchema(
    inputs.join(' ') +
      ' input I' +
      count +
      ' { color: Color } ' +
      'enum Color { RED } input Node { next: Node color: Color } type Query { value(unused: I0 node: Node list: ' +
      nested +
      '): Int }',
  );
  (schema.getType('Color') as GraphQLEnumType).getValue('RED')!.value = 7;
  let node: object = { color: 'RED' };
  for (let i = 0; i < count; i++) node = { next: node };
  schema.getQueryType()!.getFields().value.resolve = (_, args) => {
    let cursor = args.node;
    for (let i = 0; i < count; i++) cursor = cursor.next;
    return cursor.color;
  };
  const document = parse('query($n: Node) { value(unused: {} node: $n) }');
  expect(executeSync({ schema, document, variableValues: { n: node } })).toEqual({
    data: { value: 7 },
  });
});

test('preserves shared default subtrees within each live enum projection', () => {
  const levels = Array.from(
    { length: 20 },
    (_, i) => 'input I' + i + ' { left: I' + (i + 1) + ' = {} right: I' + (i + 1) + ' = {} }',
  );
  const schema = buildSchema(
    levels.join(' ') +
      ' input I20 { color: Color = RED } enum Color { RED } type Query { value(x: I0): Int }',
  );
  const red = (schema.getType('Color') as GraphQLEnumType).getValue('RED')!;
  red.value = 1;
  schema.getQueryType()!.getFields().value.resolve = (_, { x }) => {
    expect(x.left.left).toBe(x.right.left);
    for (let i = 0; i < levels.length; i++) x = x.left;
    red.value = 2;
    return x.color;
  };
  const document = parse('{ a: value(x: {}) b: value(x: {}) }');
  expect(executeSync({ schema, document })).toEqual({ data: { a: 1, b: 2 } });
});

test('projects mixed enum lists through nested wrappers and retains unchanged siblings', () => {
  const schema = buildSchema(
    'enum Color { RED BLUE } type Query { value(colors: [[Color]]): Boolean }',
  );
  const mapped = { red: true };
  (schema.getType('Color') as GraphQLEnumType).getValue('RED')!.value = mapped;
  schema.getQueryType()!.getFields().value.resolve = (_, { colors }, _context, info) => {
    expect(colors).toEqual([['BLUE'], ['BLUE', mapped, null, 'BLUE', mapped], null]);
    expect(colors[0]).toBe((info.variableValues.coerced.colors as unknown[])[0]);
    expect(colors[1][1]).toBe(mapped);
    return true;
  };
  const document = parse('query($colors: [[Color]]) { value(colors: $colors) }');
  const colors = [['BLUE'], ['BLUE', 'RED', null, 'BLUE', 'RED'], null];
  expect(executeSync({ schema, document, variableValues: { colors } })).toEqual({
    data: { value: true },
  });
  expect(colors[1]![1]).toBe('RED');
});

test('recognizes a back edge to the root of an unchecked composite input', () => {
  const schema = buildSchema(
    'scalar Opaque enum Color { RED } input Node { color: Color next: Node } type Query { value(node: Node): Boolean }',
  );
  const root: { color: string; next?: object } = { color: 'RED' };
  root.next = root;
  (schema.getType('Color') as GraphQLEnumType).getValue('RED')!.value = 1;
  (schema.getType('Opaque') as GraphQLScalarType).coerceInputValue = () => root;
  schema.getQueryType()!.getFields().value.resolve = (_, { node }) =>
    node.color === 1 && node.next === root;
  const document = parse('query($n: Opaque) { value(node: $n) }');
  expect(executeSync({ schema, document, variableValues: { n: true } })).toEqual({
    data: { value: true },
  });
});

test.each([0, 20])('projects shared objects by input type at depth %i', depth => {
  const schema = buildSchema(`
    scalar Opaque
    enum A { RED }
    enum B { RED }
    input Left { color: A }
    input Right { color: B }
    input Pair { left: Left right: Right again: Left next: Pair }
    type Query { value(pair: Pair): Boolean }
  `);
  (schema.getType('A') as GraphQLEnumType).getValue('RED')!.value = 1;
  (schema.getType('B') as GraphQLEnumType).getValue('RED')!.value = 2;
  const shared = { color: 'RED' };
  let input: object = { left: shared, right: shared, again: shared };
  for (let i = 0; i < depth; i++) input = { next: input };
  (schema.getType('Opaque') as GraphQLScalarType).coerceInputValue = () => input;
  schema.getQueryType()!.getFields().value.resolve = (_, { pair }) => {
    for (let i = 0; i < depth; i++) pair = pair.next;
    return pair.left.color === 1 && pair.right.color === 2 && pair.again === pair.left;
  };
  const document = parse('query($p: Opaque) { value(pair: $p) }');
  expect(executeSync({ schema, document, variableValues: { p: true } })).toEqual({
    data: { value: true },
  });
  expect(shared.color).toBe('RED');
});

test('uses the last supplied field before defaults and preserves required null checks', () => {
  const type = new GraphQLInputObjectType({
    name: 'I',
    fields: {
      x: { type: GraphQLInt, defaultValue: 3 },
      y: { type: GraphQLInt },
    },
  });
  for (const extra of ['', 'a: 1 b: 2 c: 3']) {
    expect(valueFromAST(parseValue('{x: 1 ' + extra + ' x: 2}'), type)).toEqual({ x: 2 });
    expect(valueFromAST(parseValue('{x: 1 ' + extra + ' x: $v}'), type)).toEqual({ x: 3 });
  }
  expect(print(astFromValue({ x: undefined, y: null }, type)!)).toBe('{y: null}');
  const required = new GraphQLNonNull(
    new GraphQLScalarType({ name: 'S', parseLiteral: () => null }),
  );
  expect(valueFromAST(parseValue('1'), required)).toBeUndefined();
  expect(valueFromAST(parseValue('$x'), required, { x: null })).toBeUndefined();
  expect(astFromValue(null, required)).toBeNull();
});

test('reads literal fields by index without consulting their iterator', () => {
  const type = new GraphQLInputObjectType({ name: 'I', fields: { x: { type: GraphQLInt } } });
  function literal(source: string, iterator: PropertyDescriptor) {
    const node = structuredClone(parseValue(source));
    if (node.kind !== 'ObjectValue') throw new Error('Expected an object');
    Object.defineProperty(node.fields, Symbol.iterator, iterator);
    return valueFromAST(node, type);
  }
  expect(
    literal('{x:2}', {
      get() {
        throw new Error('iterator unavailable');
      },
    }),
  ).toEqual({ x: 2 });
  expect(
    literal('{x:1 x:2}', {
      value(this: unknown[]) {
        return this.slice().reverse().values();
      },
    }),
  ).toEqual({ x: 2 });
});

test('reads a required list wrapper once in each conversion direction', () => {
  const list = new GraphQLList(GraphQLInt);
  const required = new GraphQLNonNull(list);
  let reads = 0;
  Object.defineProperty(required, 'ofType', {
    get() {
      reads++;
      return list;
    },
  });
  expect(valueFromAST(parseValue('[1]'), required)).toEqual([1]);
  expect(reads).toBe(1);
  reads = 0;
  expect(print(astFromValue([1], required)!)).toBe('[1]');
  expect(reads).toBe(1);
  expect(valueFromAST(parseValue('$v'), required, { v: null })).toBeUndefined();
});

test('reads a missing variable kind once for a list', () => {
  const list = new GraphQLList(GraphQLInt);
  const variable = structuredClone(parseValue('$v'));
  let reads = 0;
  Object.defineProperty(variable, 'kind', {
    get() {
      reads++;
      return 'Variable';
    },
  });
  expect(valueFromAST(variable, list)).toBeUndefined();
  expect(reads).toBe(1);
  expect(valueFromAST(parseValue('[$v]'), list)).toEqual([null]);
  expect(
    valueFromAST(parseValue('[$v]'), new GraphQLList(new GraphQLNonNull(GraphQLInt))),
  ).toBeUndefined();
});

test('uses only own input fields when reading and writing literals', () => {
  const parent = new GraphQLInputObjectType({
    name: 'Parent',
    fields: { p: { type: GraphQLInt, defaultValue: 4 } },
  });
  const child = new GraphQLInputObjectType({ name: 'Child', fields: { x: { type: GraphQLInt } } });
  const fields = Object.assign(Object.create(parent.getFields()), child.getFields());
  child.getFields = () => fields;
  expect(valueFromAST(parseValue('{ x: 2 }'), child)).toEqual({ x: 2 });
  expect(print(astFromValue({ x: 2, p: 6 }, child)!)).toBe('{x: 2}');
});

test('reads all own input field definitions upfront and evaluates omitted field types in astFromValue', () => {
  const boom = new GraphQLScalarType({
    name: 'Boom',
    serialize() {
      throw new Error('earlier serialize');
    },
  });
  const type = new GraphQLInputObjectType({
    name: 'Strict',
    fields: { x: { type: new GraphQLNonNull(boom) }, p: { type: GraphQLInt } },
  });
  Object.defineProperty(type.getFields(), 'p', {
    enumerable: true,
    get() {
      throw new Error('later field definition');
    },
  });
  expect(() => valueFromAST(parseValue('{}'), type)).toThrow('later field definition');
  expect(() => astFromValue({ x: 1 }, type)).toThrow('later field definition');

  const omitted = new GraphQLInputObjectType({
    name: 'Omitted',
    fields: { p: { type: GraphQLInt } },
  });
  Object.defineProperty(omitted.getFields().p, 'type', {
    get() {
      throw new Error('omitted field type');
    },
  });
  expect(() => astFromValue({}, omitted)).toThrow('omitted field type');
});
