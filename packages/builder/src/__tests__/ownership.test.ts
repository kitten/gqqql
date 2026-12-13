// @ref LLP 0019#builder-composition-and-native-bundle
import { expect, it } from 'vitest';
import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { createBuilder } from '../index';

it('copies caller literal ASTs before transferring generated schema ownership', () => {
  const t = createBuilder(),
    Q = t.objectRef<{}>()('Query');
  const literal = { kind: Kind.List, items: [{ kind: Kind.Int, value: '2' }] } as const;
  const query = t.object(Q, {
    fields: (f) => ({
      value: f.int({
        args: { values: t.arg({ type: [t.int], defaultLiteral: literal }) },
        resolve: (_, a) => a.values?.[0],
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(Object.isFrozen(literal)).toBe(false);
  expect(Object.isFrozen(literal.items)).toBe(false);
  (literal.items[0] as { value: string }).value = '9';
  expect(execute({ ...bundle, document: parse('{value}') })).toEqual({ data: { value: 2 } });
});

it('rejects borrowed object descriptions and deprecations without freezing them', () => {
  const t = createBuilder() as any;
  const external = { nested: { value: 'untouched' } };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ n: f.int() }),
    description: external,
  });
  expect(() => t.schema({ query, types: [] })).toThrow('Description must be a string');
  expect(Object.isFrozen(external)).toBe(false);
  expect(Object.isFrozen(external.nested)).toBe(false);
  expect(() =>
    t.object(t.objectRef()('Other'), {
      fields: (f: any) => ({ n: f.int({ deprecationReason: external }) }),
    }),
  ).toThrow('Deprecation reason must be a string');
  expect(Object.isFrozen(external)).toBe(false);
});

it('snapshots arbitrary caller constant metadata before freezing generated AST', () => {
  const t = createBuilder() as any;
  const extra = { nested: { value: 1 } };
  const literal = { kind: Kind.Int, value: '2', extra };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({
      n: f.int({
        args: { value: t.arg({ type: t.int, defaultLiteral: literal }) },
        resolve: (_: unknown, args: any) => args.value,
      }),
    }),
  });
  const bundle = t.schema({ query, types: [] });
  expect(Object.isFrozen(extra)).toBe(false);
  extra.nested.value = 9;
  const node = bundle.schema.source.definitions.find((d: any) => d.name === 'Query').fields[0]
    .arguments[0].defaultValue;
  expect(node.extra.nested.value).toBe(1);
  expect(Object.isFrozen(node.extra.nested)).toBe(true);
  expect(() => t.schema({ query, types: [], description: extra })).toThrow(
    'Description must be a string',
  );
  expect(Object.isFrozen(extra)).toBe(false);
});

it('does not interpret arbitrary literal metadata as applied schema directives', () => {
  const t = createBuilder({ features: { oneOf: false } }) as any;
  const literal = {
    kind: Kind.Int, value: '2',
    extra: { kind: Kind.Directive, name: 'oneOf', arguments: [] },
  };
  const query = t.object(t.objectRef()('Query'), {
    fields: (f: any) => ({ n: f.int({
      args: { n: t.arg({ type: t.int, defaultLiteral: literal }) },
      resolve: (_: unknown, a: any) => a.n,
    }) }),
  });
  expect(execute({ ...t.schema({ query, types: [] }), document: parse('{n}') }))
    .toEqual({ data: { n: 2 } });
});
