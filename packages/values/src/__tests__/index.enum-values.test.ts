import { Kind } from '@gqqql/ast';
import { parse, parseType, parseValue } from '@gqqql/query-parser';
import { rootType, schemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, it } from 'vitest';
import {
  compileArgumentCoercion,
  compileEnumValues,
  compileInputCoercion,
  compileLeafResultCoercion,
  compileVariableCoercion,
  type CoercionOptions,
} from '../index';

const schema = schemaFromSDL(
  parseSchema(`
  enum State { A B OTHER }
  input Filter { states: [State!]! = A, next: Filter }
  type Query { find(filter: Filter = {}): State }
`),
);

it('snapshots enum permutations for raw inputs, literals, already bound variables and results', () => {
  const members = new Map([
    ['A', 'B'],
    ['B', 'A'],
  ]);
  const enumValues = new Map([['State', members]]);
  const options = { enumValues };
  const type = schema.types.get('State')!;
  if (type.kind !== Kind.EnumType) throw new Error();
  const input = compileInputCoercion(schema, parseType('Filter'), options);
  const result = compileLeafResultCoercion(type, options);
  const operation = parse('query($s: State = B) { find(filter: { states: [A, $s, OTHER] }) }')
    .definitions[0];
  if (operation.kind !== Kind.Operation) throw new Error();
  const field = operation.selectionSet.selections[0];
  if (field.kind !== Kind.Field) throw new Error();
  const definitions = rootType(schema, 'query')!.fieldMap.get('find')!.arguments;
  const variables = compileVariableCoercion(schema, operation.variables, options);
  const args = compileArgumentCoercion(schema, definitions, field.arguments, options);
  const defaults = compileArgumentCoercion(schema, definitions, [], options);
  members.clear();
  enumValues.clear();

  expect(input.coerceInput({ next: { states: 'B' } })).toEqual({
    ok: true,
    value: { states: ['B'], next: { states: ['A'] } },
  });
  expect(input.coerceLiteral(parseValue('{states: [B, $s]}'), { s: 'B' })).toEqual({
    ok: true,
    value: { states: ['A', 'B'] },
  });
  expect(defaults.coerce()).toEqual({ ok: true, value: { filter: { states: ['B'] } } });
  const bound = variables.coerce();
  expect(bound).toEqual({ ok: true, value: { s: 'A' } });
  if (!bound.ok) throw new Error();
  expect(args.coerce(bound.value)).toEqual({
    ok: true,
    value: { filter: { states: ['B', 'A', 'OTHER'] } },
  });
  expect(variables.coerce({ s: 'A' })).toEqual({ ok: true, value: { s: 'B' } });
  expect(result.coerce('B')).toEqual({ ok: true, value: 'A' });
  expect(result.coerce('OTHER')).toEqual({ ok: true, value: 'OTHER' });
  expect(result.coerce(1).ok).toBe(false);
  expect(input.coerceLiteral(parseValue('{states: "A"}')).ok).toBe(false);
});

it('accepts empty internal strings and rejects public names displaced on output', () => {
  const options = { enumValues: new Map([['State', new Map([['A', '']])]]) };
  const type = schema.types.get('State')!;
  if (type.kind !== Kind.EnumType) throw new Error();
  const input = compileInputCoercion(schema, parseType('State'), options);
  const output = compileLeafResultCoercion(type, options);
  expect(input.coerceInput('A')).toEqual({ ok: true, value: '' });
  expect(input.coerceInput('').ok).toBe(false);
  expect(output.coerce('')).toEqual({ ok: true, value: 'A' });
  expect(output.coerce('A').ok).toBe(false);
});

it('rejects malformed, unknown and non-invertible mappings when compiling a plan', () => {
  const invalid: unknown[] = [
    null,
    {},
    new Map([['State', {}]]),
    new Map([[1, new Map()]]),
    new Map([['Missing', new Map()]]),
    new Map([['Query', new Map()]]),
    new Map([['String', new Map()]]),
    new Map([['__TypeKind', new Map()]]),
    ...[
      new Map([[1, 'x']]),
      new Map([['C', 'x']]),
      new Map([['A', 1]]),
      new Map([['A', 'B']]),
      new Map([
        ['A', 'x'],
        ['B', 'x'],
      ]),
      new Map([
        ['A', 'B'],
        ['B', 'B'],
      ]),
    ].map(members => new Map([['State', members]])),
  ];
  for (const enumValues of invalid) {
    const options = { enumValues } as CoercionOptions;
    expect(() => compileVariableCoercion(schema, [], options)).toThrow(TypeError);
    expect(() => compileArgumentCoercion(schema, [], [], options)).toThrow(TypeError);
  }
});

it('shares a compiled snapshot across plans only for its schema definitions', () => {
  const members = new Map([['A', 'active']]);
  const values = new Map([['State', members]]);
  const options = { enumValues: compileEnumValues(schema, values) };
  members.clear();
  values.clear();
  const type = schema.types.get('State')!;
  const other = schemaFromSDL(parseSchema('enum State { A B } type Query { state: State }'));
  const otherType = other.types.get('State')!;
  if (type.kind !== Kind.EnumType || otherType.kind !== Kind.EnumType) throw new Error();

  expect(compileInputCoercion(schema, parseType('State'), options).coerceInput('A')).toEqual({
    ok: true,
    value: 'active',
  });
  expect(compileLeafResultCoercion(type, options).coerce('active')).toEqual({
    ok: true,
    value: 'A',
  });
  expect(() => compileLeafResultCoercion(otherType, options)).toThrow(/different schema/);
  expect(() => compileVariableCoercion(other, [], options)).toThrow(/different schema/);
  expect(() => compileEnumValues(schema, new Map([['State', new Map([['A', 'B']])]]))).toThrow(
    /Ambiguous/,
  );
});
