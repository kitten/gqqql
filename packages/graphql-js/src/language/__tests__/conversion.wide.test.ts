import { expect, it } from 'vitest';
import { Kind as NativeKind } from '@gqqql/ast';
import { valueFromASTUntyped } from '../../schema/untyped';
import { nativeList, viewNativeNode } from '../conversion';
import {
  getOperationAST,
  Kind,
  parse,
  parseValue,
  toNativeDocument,
  toNativeNode,
  visit,
} from '../index';

it('projects wide selections as data entries and preserves field identity across visits', () => {
  const width = 4096;
  const document = parse('{' + 'x '.repeat(width) + '}');
  let count = 0;
  const result = visit(document, {
    Field() {
      count++;
    },
  });
  expect(result).toBe(document);
  expect(count).toBe(width);

  const { selections } = getOperationAST(document)!.selectionSet;
  const last = selections[width - 1];
  expect(Object.getOwnPropertyDescriptor(selections, width - 1)?.value).toBe(last);
  expect(viewNativeNode(toNativeNode(last))).toBe(last);

  const edited = visit(document, {
    Field(node) {
      if (node === last) return null;
    },
  });
  const remaining = getOperationAST(edited)!.selectionSet.selections;
  expect(remaining).toHaveLength(width - 1);
  expect(remaining[0]).toBe(selections[0]);
  expect(selections).toHaveLength(width);
});

it('links plain leaf records in either lookup order without copying identity into edits', () => {
  const document = parse('{ a alias: b }');
  const operation = toNativeDocument(document).definitions[0];
  if (operation.kind !== NativeKind.Operation) throw new Error('Expected an operation');
  const [first, second] = operation.selectionSet.selections;
  const keys = Reflect.ownKeys(second);
  const prior = viewNativeNode(first);
  const [a, b] = getOperationAST(document)!.selectionSet.selections;
  expect(a).toBe(prior);
  expect(toNativeNode(b)).toBe(second);
  expect(viewNativeNode(second)).toBe(b);
  expect(Object.getPrototypeOf(b)).toBe(Object.prototype);
  expect(Reflect.ownKeys(b)).toEqual(Reflect.ownKeys(prior));
  expect(Reflect.ownKeys(second)).toEqual(keys);
  if (b.kind !== Kind.FIELD) throw new Error('Expected a field');
  expect(b.alias?.value).toBe('alias');
  expect(toNativeNode({ ...b, name: { kind: Kind.NAME, value: 'c' } })).toMatchObject({
    name: 'c',
  });
});

it('reads wide lists with fresh variables and distinct views for repeated literals', () => {
  const width = 4096;
  const list = parseValue('[' + '1 '.repeat(width) + 'true true null null [$x]]');
  if (list.kind !== Kind.LIST) throw new Error('Expected a list');
  const prefix = [...Array<number>(width).fill(1), true, true, null, null];
  expect(valueFromASTUntyped(list, { x: 2 })).toEqual([...prefix, [2]]);
  expect(nativeList(list)).toHaveLength(width + 5);
  const { values } = list;
  expect(nativeList(list)).toBeUndefined();
  expect(valueFromASTUntyped(list, { x: 3 })).toEqual([...prefix, [3]]);
  expect(values[width]).not.toBe(values[width + 1]);
  expect(values[width + 2]).not.toBe(values[width + 3]);
  expect(list.values[width]).toBe(values[width]);
});

it('projects input object lists as data entries and preserves visitor identity and edits', () => {
  const width = 4096;
  const list = parseValue('[' + '{a:1 b:2} '.repeat(width) + ']');
  if (list.kind !== Kind.LIST) throw new Error('Expected a list');
  let count = 0;
  expect(
    visit(list, {
      IntValue() {
        count++;
      },
    }),
  ).toBe(list);
  expect(count).toBe(width * 2);
  const last = list.values[width - 1];
  if (last.kind !== Kind.OBJECT) throw new Error('Expected an object');
  const field = last.fields[1];
  expect(Object.getOwnPropertyDescriptor(list.values, width - 1)?.value).toBe(last);
  expect(Object.getOwnPropertyDescriptor(last.fields, 1)?.value).toBe(field);
  expect(Object.getOwnPropertyDescriptor(field, 'name')?.value).toBe(field.name);
  expect(Object.getOwnPropertyDescriptor(field, 'value')?.value).toBe(field.value);
  for (const view of [last, field, field.value]) {
    expect(viewNativeNode(toNativeNode(view))).toBe(view);
  }
  const edited = visit(list, {
    IntValue(node) {
      if (node === field.value) return { ...node, value: '3' };
    },
  });
  expect(edited.values[0]).toBe(list.values[0]);
  expect(valueFromASTUntyped(edited.values[width - 1])).toEqual({ a: 1, b: 3 });
  expect(valueFromASTUntyped(last)).toEqual({ a: 1, b: 2 });
});
