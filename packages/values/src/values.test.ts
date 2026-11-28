import { Kind } from '@gqqql/ast';
import { parse, parseType, parseValue } from '@gqqql/query-parser';
import { rootType, schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, it, vi } from 'vitest';
import {
  compileArgumentCoercion, compileInputCoercion, compileLeafResultCoercion, compileVariableCoercion,
  type CoercionOptions, type CoercionResult,
} from './index';

const schema = schemaFromSDL(parseSchema(`
  scalar Opaque
  enum Color { RED BLUE }
  input Point { x: Int!, y: Int = 2, next: Point }
  input Choice @oneOf { point: Point, color: Color }
  input Keys { constructor: Int, __proto__: Int }
  type Query {
    sample(n: Int! = 4, points: [Point!], list: [Int], strict: [Int!], choice: Choice): Int
    opaque(value: Opaque!): Opaque
    constants(point: Point = { x: 1 }, value: Opaque = "cached"): Opaque
  }
`));

function plans(source: string, options?: CoercionOptions) {
  const operation = parse(source).definitions[0];
  if (operation.kind !== Kind.Operation) throw new Error('Expected an operation');
  const selection = operation.selectionSet.selections[0];
  if (selection.kind !== Kind.Field) throw new Error('Expected a field');
  const field = rootType(schema, 'query')!.fieldMap.get(selection.name)!;
  return {
    variables: compileVariableCoercion(schema, operation.variables, options),
    arguments: compileArgumentCoercion(schema, field.arguments, selection.arguments, options),
  };
}

function value<T>(result: CoercionResult<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe('coercion plans', () => {
  it('uses the location default only for an omitted variable', () => {
    const plan = plans('query($n: Int) { sample(n: $n) }');
    expect(value(plan.arguments.coerce(value(plan.variables.coerce())))).toEqual({ n: 4 });
    expect(plan.arguments.coerce(value(plan.variables.coerce({ n: null })))).toMatchObject({
      ok: false, error: { extensions: { inputPath: ['n'] } },
    });
    expect(value(plan.arguments.coerce(value(plan.variables.coerce({ n: 7, unused: 123 }))))).toEqual({ n: 7 });
  });

  it('combines variable and input-field defaults inside recursive inputs', () => {
    const plan = plans('query($y: Int = 3) { sample(points: {x: 0, y: $y, next: { x: 1 }}) }');
    expect(value(plan.arguments.coerce(value(plan.variables.coerce())))).toEqual({
      n: 4, points: [{ x: 0, y: 3, next: { x: 1, y: 2 } }],
    });
    expect(value(plan.arguments.coerce(value(plan.variables.coerce({ y: null }))))).toEqual({
      n: 4, points: [{ x: 0, y: null, next: { x: 1, y: 2 } }],
    });
  });

  it('preserves list positions for absent variables and checks required elements', () => {
    const plan = plans('query($n: Int) { sample(list: [1, $n]) }');
    expect(value(plan.arguments.coerce(value(plan.variables.coerce()))).list).toEqual([1, null]);
    const strict = plans('query($n: Int) { sample(strict: [1, $n]) }');
    expect(strict.arguments.coerce(value(strict.variables.coerce()))).toMatchObject({
      ok: false, error: { extensions: { inputPath: ['strict', 1] } },
    });
    expect(value(compileInputCoercion(schema, parseType('[[Int]]')).coerceInput(3))).toEqual([[3]]);
  });

  it('checks OneOf before and after substitution', () => {
    const plan = plans('query($color: Color) { sample(choice: { color: $color }) }');
    for (const raw of [{}, { color: null }]) {
      expect(plan.arguments.coerce(value(plan.variables.coerce(raw)))).toMatchObject({
        ok: false, error: { extensions: { inputPath: ['choice', 'color'] } },
      });
    }
    expect(value(plan.arguments.coerce(value(plan.variables.coerce({ color: 'BLUE' })))).choice)
      .toEqual({ color: 'BLUE' });
    const input = compileInputCoercion(schema, parseType('Choice'));
    for (const raw of [{}, { color: null }, { color: 'RED', point: { x: 1 } }, { extra: 'RED' }]) {
      expect(input.coerceInput(raw).ok).toBe(false);
    }
    expect(input.coerceLiteral(parseValue('{ color: "RED" }')).ok).toBe(false);
    expect(input.coerceLiteral(parseValue('{ color: RED, color: BLUE }')).ok).toBe(false);
  });

  it('treats undefined OneOf entries as omitted without treating null as omitted', () => {
    const input = compileInputCoercion(schema, parseType('Choice'));
    expect(value(input.coerceInput({ color: 'RED', point: undefined, unknown: undefined })))
      .toEqual({ color: 'RED' });
    expect(input.coerceInput({ color: undefined, point: undefined }).ok).toBe(false);
    expect(input.coerceInput({ color: 'RED', point: null }).ok).toBe(false);
    expect(input.coerceInput({ color: 'RED', unknown: 1 }).ok).toBe(false);
  });

  it('reads only own input properties and retains GraphQL names used by JavaScript prototypes', () => {
    const input = compileInputCoercion(schema, parseType('Keys'));
    expect(value(input.coerceInput({}))).toEqual({});
    const keys = value(input.coerceInput(JSON.parse('{"constructor":1,"__proto__":2}')));
    expect(Object.getPrototypeOf(keys)).toBe(null);
    expect(Object.hasOwn(keys as object, '__proto__')).toBe(true);
    expect(value(plans('query($constructor: Int) { sample(n: $constructor) }').variables.coerce({})))
      .toEqual({});
  });

  it('preserves internal scalar values across variable substitution and keeps hook failures', () => {
    const internal = { value: 'parsed' };
    const cause = new Error('invalid opaque value');
    const coerceInput = vi.fn(() => internal);
    const coerceLiteral = vi.fn(() => { throw cause; });
    const options: CoercionOptions = { scalars: new Map([['Opaque', { coerceInput, coerceLiteral }]]) };
    const variable = plans('query($x: Opaque!) { opaque(value: $x) }', options);
    const variables = value(variable.variables.coerce({ x: 'raw' }));
    expect(value(variable.arguments.coerce(variables)).value).toBe(internal);
    expect(coerceInput).toHaveBeenCalledTimes(1);
    expect(coerceLiteral).toHaveBeenCalledTimes(0);
    expect(plans('{ opaque(value: "bad") }', options).arguments.coerce()).toMatchObject({
      ok: false, error: { cause },
    });
  });

  it('reuses constant and default coercion across evaluations', () => {
    const coerceLiteral = vi.fn(() => Symbol('internal'));
    const options = { scalars: new Map([['Opaque', { coerceLiteral }]]) };
    const plan = plans('{ constants }', options).arguments;
    const first = value(plan.coerce());
    expect(value(plan.coerce())).toBe(first);
    expect(first.point).toEqual({ x: 1, y: 2 });
    expect(Object.isFrozen(first.point)).toBe(true);
    expect(coerceLiteral).toHaveBeenCalledTimes(1);
  });

  it('reports errors for invalid input and result leaves', () => {
    expect(compileInputCoercion(schema, parseType('Int')).coerceInput(2147483648).ok).toBe(false);
    expect(compileInputCoercion(schema, parseType('String')).coerceInput('\ud800').ok).toBe(false);
    const id = compileInputCoercion(schema, parseType('ID'));
    expect(value(id.coerceLiteral(parseValue('9007199254740993')))).toBe('9007199254740993');
    expect(id.coerceLiteral(parseValue('4.0')).ok).toBe(false);
    const float = schema.types.get('Float');
    const color = schema.types.get('Color');
    const opaque = schema.types.get('Opaque');
    if (float?.kind !== Kind.ScalarType || color?.kind !== Kind.EnumType || opaque?.kind !== Kind.ScalarType) {
      throw new Error('Missing leaf types');
    }
    expect(compileLeafResultCoercion(float).coerce(Infinity).ok).toBe(false);
    expect(compileLeafResultCoercion(color).coerce('missing').ok).toBe(false);
    expect(value(compileLeafResultCoercion(color).coerce('RED'))).toBe('RED');
    const result = compileLeafResultCoercion(opaque, {
      scalars: new Map([['Opaque', { coerceResult: raw => ({ serialized: String(raw) }) }]]),
    });
    expect(value(result.coerce(7))).toEqual({ serialized: '7' });
  });
});
