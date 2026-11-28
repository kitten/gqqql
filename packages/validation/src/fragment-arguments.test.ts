import { resolveFeatures } from '@gqqql/ast';
import { parseWithFragmentArguments } from '@gqqql/query-parser';
import { profileSchemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { describe, expect, it } from 'vitest';
import { specifiedRules, validate, type ValidationRule } from './index';

const schema = profileSchemaFromSDL(parseSchema(`
  directive @marker on VARIABLE_DEFINITION
  directive @check(if: Boolean!) on FRAGMENT_DEFINITION
  type Query { box: Box pet: Pet }
  type Box { value(n: Int): Int name: String }
  union Pet = Dog | Cat
  type Dog { box: Box }
  type Cat { box: Box }
`), resolveFeatures({ fragmentArguments: true }));

function messages(source: string, rule?: ValidationRule) {
  return validate(schema, parseWithFragmentArguments(source), rule && { rules: [rule] }).map(error => error.message);
}

describe('fragment arguments', () => {
  it('checks fragment-definition directive variables without counting them as fragment selection usages', () => {
    const source = `
      { box { ...F } }
      fragment F($flag: Boolean) on Box @check(if: $flag) { name }
    `;
    expect(messages(source, specifiedRules.allVariableUsesDefined)).toEqual([]);
    expect(messages(source, specifiedRules.allVariablesUsed)).toEqual(['Variable $flag is not used by fragment F.']);
    expect(messages(source, specifiedRules.allVariableUsagesAreAllowed)).toEqual([
      'Variable $flag is not compatible with its input position.',
    ]);
  });

  it('uses the operation variable in a fragment-definition directive when the fragment has no local by that name', () => {
    expect(messages(`
      query ($flag: Boolean!) { box { ...F(n: 1) } }
      fragment F($n: Int @marker) on Box @check(if: $flag) { value(n: $n) }
    `)).toEqual([]);
  });

  it('checks the location of directives on fragment variable definitions', () => {
    expect(messages(`
      { box { ...F(n: 1) } }
      fragment F($n: Int @check(if: true)) on Box { value(n: $n) }
    `, specifiedRules.directivesAreInValidLocations)).toEqual([
      'Directive @check is not allowed on VARIABLE_DEFINITION.',
    ]);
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
    expect(messages(`
      query ($n: Int) { box { ...F(n: $n) } }
      fragment F($n: Int! = 1) on Box { value(n: $n) }
    `)).toEqual([]);
    expect(messages(`
      query ($n: Int) { box { ...F(ns: [$n]) } }
      fragment F($ns: [Int!]! = []) on Box { name }
    `, specifiedRules.allVariableUsagesAreAllowed)).toEqual([
      'Variable $n is not compatible with its input position.',
    ]);
  });

  it('lets the input-type rule diagnose a spread argument with a non-input definition', () => {
    const source = `{ box { ...F(box: 1) } } fragment F($box: Box!) on Box { name }`;
    expect(messages(source, specifiedRules.valuesOfCorrectType)).toEqual([]);
    expect(messages(source, specifiedRules.variablesAreInputTypes)).toEqual([
      'Variable $box must name an input type defined by the schema.',
    ]);
  });
});
