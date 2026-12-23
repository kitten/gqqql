import { Kind } from '@gqqql/ast';
import { parseSchemaCoordinate } from '@gqqql/query-parser';
import { parseSchema } from '@gqqql/schema-parser';
import { expect, it } from 'vitest';
import {
  createSchemaPointer,
  getField,
  inputType,
  outputType,
  possibleTypes,
  resolveCoordinate,
  rootType,
  schemaFromSDL,
  typeRef,
} from '../index';

it('resolves public lookups through equivalent rebuilt graphs to a foreign schema pointer', () => {
  const base = schemaFromSDL(parseSchema('type Query { x: Int } input I { a: Int }'));
  const donor = schemaFromSDL(parseSchema('type Query { y(arg: I): String } input I { b: Int }'));
  const query = base.types.get('Query'),
    replacement = donor.types.get('Query');
  const input = base.types.get('I'),
    updated = donor.types.get('I');
  if (
    query?.kind !== Kind.ObjectType ||
    replacement?.kind !== Kind.ObjectType ||
    input?.kind !== Kind.InputObjectType ||
    updated?.kind !== Kind.InputObjectType
  )
    throw new Error('Expected Query and I');
  const stale = { ...query, fields: replacement.fields };
  const types = new Map(base.types)
    .set('Query', stale)
    .set('I', { ...input, fields: updated.fields });
  const copy = { ...base, types };
  const pointer = createSchemaPointer(copy, 'query');
  const root = rootType(copy, 'query')!;
  expect(pointer.current).toEqual(root);
  expect(possibleTypes(copy, 'Query')).toEqual([root]);
  expect(outputType(copy, typeRef('Query'))).toEqual(root);
  const field = pointer.selectField('y');
  expect(field?.name).toBe('y');
  expect(getField(copy, stale, 'y')).toEqual(field);
  expect(getField(copy, stale, 'x')).toBeUndefined();
  expect(getField(base, replacement, 'y')).toBeUndefined();
  expect(resolveCoordinate(copy, parseSchemaCoordinate('Query.y'))?.value).toEqual(field);
  expect(resolveCoordinate(copy, parseSchemaCoordinate('Query.y(arg:)'))?.value).toBe(
    field?.arguments[0],
  );
  const rebuilt = inputType(copy, typeRef('I'));
  expect(rebuilt?.kind === Kind.InputObjectType && rebuilt.fieldMap.has('b')).toBe(true);
  expect(resolveCoordinate(copy, parseSchemaCoordinate('I.b'))?.value).toBe(updated.fields[0]);
  expect(resolveCoordinate(copy, parseSchemaCoordinate('Query.x'))).toBeNull();
});
