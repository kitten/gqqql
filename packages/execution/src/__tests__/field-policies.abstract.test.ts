import type { Field } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parse } from '@gqqql/query-parser';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { EMPTY_VALUES } from '@gqqql/values';
import { InputPlan } from '@gqqql/values/internal';
import { expect, test, vi } from 'vitest';
import { ExecutionDeadline, inputDeadlineExceeded } from '../deadline';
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

test.each([Infinity, 1000])(
  'shares field collection across equivalent objects at ceiling %s',
  ceiling => {
    function reads(count: number) {
      const document = parse('{ node { child { leaf } } }');
      const node = document.definitions[0].selectionSet.selections[0] as Field;
      const child = node.selectionSet!.selections[0] as Field;
      const leaf = child.selectionSet!.selections[0];
      let names = 0;
      Object.defineProperty(leaf, 'name', {
        get() {
          names++;
          return 'leaf';
        },
      });
      const operation = plan(nodeSchema(count), document);
      const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
      names = 0;
      for (let request = 0; request < 2; request++) {
        expect(
          prepareFieldPolicies(operation, EMPTY_VALUES, coercion, ceiling, undefined, true),
        ).toBe(coercion);
      }
      return names;
    }
    expect(reads(24)).toBe(reads(4));
  },
);

test.each([
  ['plain', '{ node { child { child { child { child { leaf } } } } } }', Infinity, false],
  ['zero page', '{ node { list(n: 0) { leaf } } }', 1000, false],
  [
    'bound',
    '{ ...F(show: true) } fragment F($show: Boolean!) on Query { node { child @include(if: $show) { child { child { child { leaf } } } } } }',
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
    const indexed = { ...operation.schema, possibleTypes };
    const walk = () =>
      prepareFieldPolicies(
        { ...operation, schema: indexed },
        EMPTY_VALUES,
        coercion,
        ceiling,
        undefined,
        true,
      );
    expect(walk()).toHaveProperty('arguments');
    // NOTE(@kitten): Each distinct field inspects the objects once, then each group reads its representative.
    expect(reads).toBeLessThanOrEqual(4 * count);
    reads = 0;
    expect(walk()).toHaveProperty('arguments');
    expect(reads).toBeLessThanOrEqual(count + 1);
  },
);

test('shares schema boundaries across documents but checks each request’s arguments', () => {
  const schema = nodeSchema(3);
  function walk(n: number) {
    const operation = plan(schema, parse('query($n: Int) { node { list(n: $n) { leaf } } }'));
    const coercion = createCoercion(undefined, () => ({ ok: true, value: { n } }));
    return prepareFieldPolicies(operation, { n }, coercion, Infinity, undefined, true);
  }
  expect(walk(1)).toHaveProperty('arguments');
  expect(walk(-1)).toMatchObject({ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } });
  expect(walk(2)).toHaveProperty('arguments');
});

test('checks the deadline before indexing a new field and before charging each peer', async () => {
  const operation = plan(nodeSchema(3), parse('{ node { leaf } }'));
  const lookup = vi.spyOn(operation.schema.possibleTypes.get('Node')![0].fieldMap, 'get');
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  const deadline = new ExecutionDeadline(undefined, Infinity);
  const expired = vi.spyOn(deadline, 'expired');
  const walk = async (ceiling: number) =>
    prepareFieldPolicies(operation, EMPTY_VALUES, coercion, ceiling, deadline, true);

  expired.mockReturnValueOnce(false).mockReturnValue(true);
  await expect(walk(4)).rejects.toBe(inputDeadlineExceeded);
  expect(lookup).not.toHaveBeenCalled();

  expired.mockReturnValue(false);
  await expect(walk(4)).resolves.toBe(coercion);
  // NOTE(@kitten): With the field indexed, the root and representative precede both peers.
  let checks = 0;
  expired.mockImplementation(() => ++checks === 4);
  await expect(walk(2)).rejects.toBe(inputDeadlineExceeded);
});

test('checks concrete policy arguments in order before charging equivalent siblings', () => {
  const schema = nodeSchema(4);
  const calls: string[] = [];
  const coercion = createCoercion(undefined, field => {
    calls.push(field.parentType.name);
    return { ok: true, value: { n: field.parentType.name === 'T2' ? -1 : 0 } };
  });
  const operation = plan(schema, parse('{ node { child { list { leaf } } } }'));
  expect(prepareFieldPolicies(operation, EMPTY_VALUES, coercion, 3, undefined, true)).toMatchObject(
    {
      extensions: { code: 'INPUT_LIMIT_EXCEEDED' },
    },
  );
  expect(calls).toEqual(['T3', 'T2']);
});

test('stops indexing once combined conditions separate all objects', () => {
  const operation = plan(
    nodeSchema(3),
    parse('{ node { ... on T0 { a: leaf } ... on T2 { b: leaf } leaf } }'),
  );
  const middle = operation.schema.possibleTypes.get('Node')![1];
  const lookup = vi.spyOn(middle.fieldMap, 'get');
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  expect(prepareFieldPolicies(operation, EMPTY_VALUES, coercion, 6, undefined, true)).toBe(
    coercion,
  );
  expect(lookup.mock.calls).toEqual([['leaf']]);
});

test('separates fragment conditions and concrete cost overrides', () => {
  const schema = profileSchemaFromSDL(nodeSchema(5).document, resolveFeatures({}), {
    'T2.leaf': { costWeight: 4 },
  });
  const operation = plan(schema, parse('{ node { leaf ...F } } fragment F on T1 { extra: leaf }'));
  const coercion = createCoercion(undefined, () => ({ ok: true, value: EMPTY_VALUES }));
  const walk = (ceiling: number) =>
    prepareFieldPolicies(operation, EMPTY_VALUES, coercion, ceiling, undefined, true);
  expect(walk(10)).toBe(coercion);
  expect(walk(9)).toMatchObject({ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } });
});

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
