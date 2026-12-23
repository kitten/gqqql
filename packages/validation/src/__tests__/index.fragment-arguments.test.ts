import { fragmentArgumentsOption, resolveFeatures } from '@gqqql/ast/internal';
import { Kind, type SelectionSet } from '@gqqql/ast';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { profileSchemaFromSDL } from '@gqqql/schema/internal';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, it } from 'vitest';
import { specifiedRules, validate, type ValidationRule } from '../index';

const schema = profileSchemaFromSDL(
  parseSchema(`
  directive @marker on VARIABLE_DEFINITION
  directive @check(if: Boolean!) on FRAGMENT_DEFINITION
  type Query { box: Box pet: Pet }
  type Box { value(n: Int): Int name: String }
  union Pet = Dog | Cat
  type Dog { box: Box }
  type Cat { box: Box }
`),
  resolveFeatures({ [fragmentArgumentsOption]: true }),
);

function messages(source: string, rule?: ValidationRule) {
  return validate(schema, parseWithFragmentArguments(source), rule && { rules: [rule] }).map(
    error => error.message,
  );
}

describe('fragment arguments', () => {
  it.each(['value', '...F'])('compares deeply nested list arguments on %s', field => {
    for (const last of [1, 2]) {
      const document = parseWithFragmentArguments(`
        { box { ${field}(n: 1) ${field}(n: ${last}) } }
        fragment F($n: Int) on Box { value(n: $n) }
      `);
      const box = document.definitions[0].selectionSet.selections[0];
      if (box.kind !== Kind.Field) throw new Error('Expected box');
      for (const selection of box.selectionSet!.selections) {
        if (selection.kind === Kind.InlineFragment) throw new Error('Expected argument');
        const argument = selection.arguments[0];
        let value = argument.value;
        for (let i = 0; i < 12000; i++) value = { kind: Kind.List, items: [value] };
        Object.assign(argument, { value });
      }
      const errors = validate(schema, document, { rules: [specifiedRules.fieldSelectionMerging] });
      expect(errors).toHaveLength(last - 1);
      if (last === 2) expect(errors[0].message).toContain('different arguments');
    }
  });

  it.each([false, true])(
    'checks nested branches without unfolding each binding (paired: %s)',
    paired => {
      const recursiveSchema = profileSchemaFromSDL(
        parseSchema('type Query { value(a: Int, b: Int): Int child: Query }'),
        resolveFeatures({ [fragmentArgumentsOption]: true }),
      );
      const depth = 12;
      const fragments = (paired ? ['F', 'G'] : ['F']).flatMap(prefix =>
        Array.from(
          { length: depth + 1 },
          (_, i) => `
        fragment ${prefix}${i}($a: Int, $b: Int) on Query {
          ${prefix}: value(a: $a, b: $b)
          ${
            i < depth
              ? `
            left: child { ...${prefix}${i + 1}(a: $a, b: $b) }
            right: child { ...${prefix}${i + 1}(a: $b, b: $a) }
            ${!paired ? '' : prefix === 'F' ? 'extra: child { ...G0(a: 2, b: 1) }' : 'extra: child { ...H0 }'}
          `
              : ''
          }
        }`,
        ),
      );
      if (paired)
        for (let i = 0; i <= depth; i++) {
          const selections = i === depth ? '__typename' : `left: child { ...H${i + 1} }`;
          fragments.push(`fragment H${i} on Query { ${selections} }`);
        }
      const document = parseWithFragmentArguments(`
      { ...F0(a: 1, b: 2) ${paired ? '...G0(a: 2, b: 1)' : ''} }
      ${fragments.join('\n')}
    `);
      let reads = 0;
      const sets: SelectionSet[] = document.definitions.map(definition => definition.selectionSet);
      for (const set of sets) {
        const selections = set.selections;
        for (const selection of selections) {
          if (selection.kind !== Kind.FragmentSpread && selection.selectionSet)
            sets.push(selection.selectionSet);
        }
        Object.defineProperty(set, 'selections', { get: () => (reads++, selections) });
      }
      expect(
        validate(recursiveSchema, document, { rules: [specifiedRules.fieldSelectionMerging] }),
      ).toEqual([]);
      expect(reads).toBeLessThan(sets.length * 20);
    },
  );

  it('distinguishes an enclosing binding from a spread reached inside a merged child', () => {
    const recursiveSchema = profileSchemaFromSDL(
      parseSchema('type Query { value(n: Int): Int child: Query }'),
      resolveFeatures({ [fragmentArgumentsOption]: true }),
    );
    const fragment =
      'fragment F($n: Int) on Query { value(n: $n) child { child { value(n: $n) } } }';
    const query = (n: number) =>
      parseWithFragmentArguments(`
      { ...F(n: 1) child { child { ...F(n: ${n}) } } } ${fragment}
    `);
    const rule = { rules: [specifiedRules.fieldSelectionMerging] };
    expect(validate(recursiveSchema, query(1), rule)).toEqual([]);
    expect(validate(recursiveSchema, query(2), rule)).toMatchObject([
      { message: expect.stringMatching(/different arguments/), coordinate: 'Query.value' },
    ]);
  });

  it('stops a rejected response set before repeating conflicts in merged children', () => {
    const recursiveSchema = profileSchemaFromSDL(
      parseSchema('type Query { value(a: Int, b: Int): Int child: Query }'),
      resolveFeatures({ [fragmentArgumentsOption]: true }),
    );
    const depth = 12;
    const fragments = Array.from({ length: depth }, (_, i) => {
      const target = 'F' + (i + 1);
      return `fragment F${i}($a: Int, $b: Int) on Query {
        child { value } child { ...${target}(a: $a, b: $b) }
        child { ...${target}(a: $b, b: $a) }
        ...${target}(a: $b, b: $a)
      }`;
    });
    const document = parseWithFragmentArguments(`
      { ...F0(a: 1, b: 2) }
      ${fragments.join('\n')}
      fragment F${depth}($a: Int, $b: Int) on Query { child { value result: value(a: $a, b: $b) } }
    `);
    const errors = validate(recursiveSchema, document);
    expect(errors[0]?.message).toMatch(/Spreads of fragment F\d+ conflict/);
    expect(errors.length).toBeLessThanOrEqual(depth * 3);
    expect(validate(recursiveSchema, document, { maxErrors: 1 })).toEqual(errors.slice(0, 1));
  });

  it('checks fragment-definition directive variables without counting them as fragment selection usages', () => {
    const source = `
      { box { ...F } }
      fragment F($flag: Boolean) on Box @check(if: $flag) { name }
    `;
    expect(messages(source, specifiedRules.allVariableUsesDefined)).toEqual([]);
    expect(messages(source, specifiedRules.allVariablesUsed)).toEqual([
      'Variable $flag is not used by fragment F.',
    ]);
    expect(messages(source, specifiedRules.allVariableUsagesAreAllowed)).toEqual([
      'Variable $flag is not compatible with its input position.',
    ]);
  });

  it('uses the operation variable in a fragment-definition directive when the fragment has no local by that name', () => {
    expect(
      messages(`
      query ($flag: Boolean!) { box { ...F(n: 1) } }
      fragment F($n: Int @marker) on Box @check(if: $flag) { value(n: $n) }
    `),
    ).toEqual([]);
  });

  it('checks the location of directives on fragment variable definitions', () => {
    expect(
      messages(
        `
      { box { ...F(n: 1) } }
      fragment F($n: Int @check(if: true)) on Box { value(n: $n) }
    `,
        specifiedRules.directivesAreInValidLocations,
      ),
    ).toEqual(['Directive @check is not allowed on VARIABLE_DEFINITION.']);
  });

  it('checks fragment-local input positions when an operation reaches the fragment', () => {
    const fragment = 'fragment F($flag: Boolean) on Box { name @include(if: $flag) }';
    const rule = specifiedRules.allVariableUsagesAreAllowed;
    expect(messages(`{ box { name } } ${fragment}`, rule)).toEqual([]);
    expect(messages(`{ box { ...F } } ${fragment}`, rule)).toEqual([
      'Variable $flag is not compatible with its input position.',
    ]);
  });

  it('uses a fragment default for the argument itself and clears it for list entries', () => {
    expect(
      messages(`
      query ($n: Int) { box { ...F(n: $n) } }
      fragment F($n: Int! = 1) on Box { value(n: $n) }
    `),
    ).toEqual([]);
    expect(
      messages(
        `
      query ($n: Int) { box { ...F(ns: [$n]) } }
      fragment F($ns: [Int!]! = []) on Box { name }
    `,
        specifiedRules.allVariableUsagesAreAllowed,
      ),
    ).toEqual(['Variable $n is not compatible with its input position.']);
  });

  it('lets the input-type rule diagnose a spread argument with a non-input definition', () => {
    const source = `{ box { ...F(box: 1) } } fragment F($box: Box!) on Box { name }`;
    expect(messages(source, specifiedRules.valuesOfCorrectType)).toEqual([]);
    expect(messages(source)).toEqual([
      'Variable $box must name an input type defined by the schema.',
      'Variable $box is not used by fragment F.',
    ]);
    expect(messages(source, specifiedRules.variablesAreInputTypes)).toEqual([
      'Variable $box must name an input type defined by the schema.',
    ]);
  });

  it('compares spread arguments across merged child selections', () => {
    const fragment = 'fragment F($flag: Boolean!) on Box { name @include(if: $flag) }';
    expect(messages(`{ box { ...F(flag: true) } box { ...F(flag: false) } } ${fragment}`)).toEqual([
      'Spreads of fragment F conflict because they have different arguments.',
    ]);
    expect(messages(`{ box { ...F(flag: true) } box { ...F(flag: true) } } ${fragment}`)).toEqual(
      [],
    );
  });

  it('compares spread arguments in the same selection set regardless of inline fragment conditions', () => {
    expect(
      messages(`
      { pet { ... on Dog { ...F(flag: true) } ... on Cat { ...F(flag: false) } } }
      fragment F($flag: Boolean!) on Pet { __typename @include(if: $flag) }
    `),
    ).toEqual(['Spreads of fragment F conflict because they have different arguments.']);
  });

  it('checks only response shapes across child selections of exclusive field pairs', () => {
    expect(
      messages(`
      { pet { ... on Dog { box { ...F(flag: true) } } ... on Cat { box { ...F(flag: false) } } } }
      fragment F($flag: Boolean!) on Box { name @include(if: $flag) }
    `),
    ).toEqual([]);
  });

  it('compares spreads even when the target is undefined', () => {
    expect(
      messages('{ ...Missing(n: 1) ...Missing(n: 2) }', specifiedRules.fieldSelectionMerging),
    ).toEqual(['Spreads of fragment Missing conflict because they have different arguments.']);
  });

  it('indexes fragment variables for spread arguments, required inputs and local uses', () => {
    const names = Array.from({ length: 48 }, (_, i) => 'v' + i);
    const args = names.map(name => name + ':1').join(' ');
    const parameters = names.map(name => '$' + name + ':Int').join(' ');
    const uses = ('value(n:$' + names.at(-1) + ') ').repeat(names.length);
    const document = parseWithFragmentArguments(`
    { box { ...F(${args}) ${'...F '.repeat(names.length)} } }
    fragment F(${parameters}) on Box { ${uses} }
  `);
    let reads = 0;
    for (const variable of document.definitions[1].variables) {
      const { name, type } = variable;
      Object.defineProperties(variable, {
        name: { get: () => (reads++, name) },
        type: { get: () => (reads++, type) },
      });
    }
    const rules = [
      specifiedRules.requiredArguments,
      specifiedRules.argumentNames,
      specifiedRules.allVariableUsagesAreAllowed,
    ];
    expect(validate(schema, document, { rules })).toEqual([]);
    expect(reads).toBeLessThan(names.length * 20);
  });

  it('keeps same-name local and operation variables separate across shared fragments', () => {
    const document = parseWithFragmentArguments(`
    query A($v: Int) { box { ...G } }
    query B($v: Boolean) { box { ...G } }
    fragment G on Box { ...Local ...Outer }
    fragment Local($v: Boolean) on Box { value(n: $v) }
    fragment Outer on Box { value(n: $v) }
  `);
    const errors = validate(schema, document, {
      rules: [specifiedRules.allVariableUsagesAreAllowed],
    });
    expect(errors.map(error => error.coordinate)).toEqual(Array(3).fill('Box.value(n:)'));
  });
});
