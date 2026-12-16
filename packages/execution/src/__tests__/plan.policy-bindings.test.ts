import type { Field, FragmentSpread } from '@gqqql/ast';
import { resolveFeatures } from '@gqqql/ast/internal';
import { parseWithFragmentArguments as parse } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { InputPlan } from '@gqqql/values/internal';
import { expect, it, vi } from 'vitest';
import { createCoercion } from '../engine';
import { prepareFieldPolicies } from '../field-policies';
import { bindFragmentArguments, plan } from '../plan';

const schema = profileSchemaFromSDL(
  parseSchema(`
    type Query { node: Node }
    type Subscription { node: Node }
    type Node { a: Node b: Node echo(n: Int): Int list(n: Int): [Node] }
  `),
  resolveFeatures({ fragmentArguments: true }),
  { 'Node.list': { pagination: { sizeArgument: 'n' } } },
);

function prepare(source: string, inputs = new InputPlan()) {
  const document = parse(source);
  const variables = {};
  const operation = bindFragmentArguments(plan(schema, document), variables, inputs, true);
  const coercion = createCoercion(undefined, () => {
    throw new Error('unexpected policy');
  });
  expect(prepareFieldPolicies(operation, variables, coercion, Infinity, undefined, true)).toBe(
    coercion,
  );
  expect(operation.bindings!.shared).toBeUndefined();
  const prepared = operation.bindings!.prepared!;
  let callers = [variables];
  for (const definition of document.definitions.slice(0, -1)) {
    callers = callers.flatMap(caller =>
      definition.selectionSet.selections.map(field => {
        const spread = (field as Field).selectionSet!.selections[0] as FragmentSpread;
        return prepared.get(spread)!.get(caller)!;
      }),
    );
  }
  return callers;
}

it.each(['query', 'subscription'])('shares equal bindings after %s preparation', kind => {
  const callers = prepare(`
    ${kind} { node { ...A(n: 1) } }
    fragment A($n: Int) on Node { a { ...B(n: $n) } b { ...B(n: $n) } }
    fragment B($n: Int) on Node { a { ...C(n: $n) } b { ...C(n: $n) } }
    fragment C($n: Int) on Node { echo(n: $n) }
  `);
  expect(callers).toHaveLength(4);
  expect(new Set(callers).size).toBe(1);
  expect(InputPlan.variable(callers[0], 'n')).toBe(1);
});

it('shares repeated tuples across intervening values and distinguishes null from omission', () => {
  const callers = prepare(`
    {
      a: node { ...B(n: 1) }
      b: node { ...B(n: 2, m: null) }
      c: node { ...B(n: 2) }
      d: node { ...B(n: 1) }
      e: node { ...B(n: 2, m: null) }
    }
    fragment B($n: Int, $m: Int) on Node { echo(n: $n) other: echo(n: $m) }
  `);
  expect(
    callers.map(scope => [InputPlan.variable(scope, 'n'), InputPlan.variable(scope, 'm')]),
  ).toEqual([
    [1, undefined],
    [2, null],
    [2, undefined],
    [1, undefined],
    [2, null],
  ]);
  expect(new Set(callers).size).toBe(3);
});

it('distinguishes signed zero in the same argument slot', () => {
  const callers = prepare(`
    {
      a: node { ...B(n: -0) }
      b: node { ...B(n: 0) }
      c: node { ...B(n: 1) }
    }
    fragment B($n: Int) on Node { echo(n: $n) }
  `);
  expect(callers.map(scope => InputPlan.variable(scope, 'n'))).toEqual([-0, 0, 1]);
});

it('shares only the local record when scalar hooks can observe separate scopes', () => {
  const inputs = new InputPlan(new Map([['Token', { coerceLiteral: () => 1 }]]));
  const scopes = vi.spyOn(inputs, 'fragmentScope');
  const callers = prepare(
    `
    { a: node { ...B(n: 1) } b: node { ...B(n: 1) } }
    fragment B($n: Int) on Node { echo(n: $n) }
  `,
    inputs,
  );
  expect(callers[0]).not.toBe(callers[1]);
  expect(scopes.mock.calls[0][2]).toBe(scopes.mock.calls[1][2]);
});
