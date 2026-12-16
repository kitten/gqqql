import { resolveFeatures } from '@gqqql/ast/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { EMPTY_VALUES } from '@gqqql/values';
import { InputPlan } from '@gqqql/values/internal';
import { expect, test } from 'vitest';
import { createCoercion } from '../engine';
import { prepareFieldPolicies } from '../field-policies';
import { bindFragmentArguments, plan } from '../plan';

// @ref LLP 0018#before-execution
function nodeSchema(count: number, fragmentArguments = false) {
  const fields = '{ child: Node leaf: Int list(n: Int): [Node] }';
  const objects = Array.from(
    { length: count },
    (_, i) => 'type T' + i + ' implements Node ' + fields,
  );
  return profileSchemaFromSDL(
    parseSchema(['type Query { node: Node }', 'interface Node ' + fields, ...objects].join('\n')),
    resolveFeatures({ fragmentArguments }),
    { 'Node.list': { pagination: { sizeArgument: 'n' } } },
  );
}

test.each([
  ['plain', '{ node { child { leaf } } }', Infinity, false],
  ['zero page', '{ node { list(n: 0) { leaf } } }', 1000, false],
  [
    'bound',
    '{ ...F(show: true) } fragment F($show: Boolean!) on Query { node { child @include(if: $show) { leaf } } }',
    Infinity,
    true,
  ],
] as const)(
  'walks each abstract selection once across parent types (%s)',
  (_, source, ceiling, bound) => {
    const count = 8;
    const schema = nodeSchema(count, bound);
    const operation = bound
      ? bindFragmentArguments(
          plan(schema, parseWithFragmentArguments(source)),
          EMPTY_VALUES,
          new InputPlan(),
          true,
        )
      : plan(schema, parse(source));
    const possibleTypes = new Map(operation.schema.possibleTypes);
    let reads = 0;
    possibleTypes.set(
      'Node',
      new Proxy(possibleTypes.get('Node')!, {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key, receiver);
        },
      }),
    );
    const coercion = createCoercion(undefined, () => ({ ok: true, value: { n: 0 } }));
    const result = prepareFieldPolicies(
      { ...operation, schema: { ...operation.schema, possibleTypes } },
      EMPTY_VALUES,
      coercion,
      ceiling,
      undefined,
      true,
    );
    expect(result).toHaveProperty('arguments');
    expect(reads).toBe(2 * count);
  },
);

test('charges the abstract subtree at every parent and bounds unvalidated cycles', () => {
  const schema = nodeSchema(4);
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  const walk = (source: string, ceiling: number) =>
    prepareFieldPolicies(
      plan(schema, parse(source)),
      EMPTY_VALUES,
      coercion,
      ceiling,
      undefined,
      false,
    );
  const source = '{ node { child { leaf } } }';
  const cyclic = '{ node { ...F } } fragment F on Node { child { ...F } }';
  const limit = { extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } };
  expect(walk(source, 1 + 4 + 4 * 4)).toBe(coercion);
  expect(walk(source, 20)).toMatchObject(limit);
  expect(walk(cyclic, Infinity)).toBe(coercion);
  expect(walk(cyclic, 1000)).toMatchObject(limit);
});
