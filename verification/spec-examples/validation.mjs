import { expect } from 'vitest';
import { Kind } from '@gqqql/ast';
import { extendSchema, validateSchema } from '@gqqql/schema';
import { parseDocument, parseSchemaExtension } from '@gqqql/schema-parser';
import { specifiedRules, validate } from '@gqqql/validation';
import { buildSchema } from './runtime.mjs';

const rulesBySection = {
  '5.1.1': specifiedRules.executableDefinitions,
  '5.2.1.1': specifiedRules.operationTypeExistence,
  '5.2.2.1': specifiedRules.operationNameUniqueness,
  '5.2.3.1': specifiedRules.loneAnonymousOperation,
  '5.2.4.1': specifiedRules.singleRootField,
  '5.3.1': specifiedRules.fieldSelections,
  '5.3.2': specifiedRules.fieldSelectionMerging,
  '5.3.3': specifiedRules.leafFieldSelections,
  '5.4.1': specifiedRules.argumentNames,
  '5.4.3': specifiedRules.requiredArguments,
  '5.5.1.1': specifiedRules.fragmentNameUniqueness,
  '5.5.1.2': specifiedRules.fragmentSpreadTypeExistence,
  '5.5.1.3': specifiedRules.fragmentsOnCompositeTypes,
  '5.5.1.4': specifiedRules.fragmentsMustBeUsed,
  '5.5.2.1': specifiedRules.fragmentSpreadTargetDefined,
  '5.5.2.2': specifiedRules.fragmentSpreadsMustNotFormCycles,
  '5.5.2.3.1': specifiedRules.fragmentSpreadIsPossible,
  '5.5.2.3.2': specifiedRules.fragmentSpreadIsPossible,
  '5.5.2.3.3': specifiedRules.fragmentSpreadIsPossible,
  '5.5.2.3.4': specifiedRules.fragmentSpreadIsPossible,
  '5.6.1': specifiedRules.valuesOfCorrectType,
  '5.6.2': specifiedRules.inputObjectFieldNames,
  '5.6.3': specifiedRules.inputObjectFieldUniqueness,
  '5.7.2': specifiedRules.directivesAreInValidLocations,
  '5.7.3': specifiedRules.directivesAreUniquePerLocation,
  '5.8.1': specifiedRules.variableUniqueness,
  '5.8.2': specifiedRules.variablesAreInputTypes,
  '5.8.3': specifiedRules.allVariableUsesDefined,
  '5.8.4': specifiedRules.allVariablesUsed,
  '5.8.5': specifiedRules.allVariableUsagesAreAllowed,
};

function extend(schema, source) {
  const extended = extendSchema(schema, parseSchemaExtension(source));
  expect(validateSchema(extended)).toEqual([]);
  return extended;
}

let petSchema;
let extendedPetSchema;

function exampleSchema(section, lookup) {
  if (section === '5.2.1.1') return buildSchema(lookup(109));
  petSchema ??= buildSchema(lookup(107));
  if (section === '5.3.3') return extend(petSchema, lookup(137));
  if (section === '5.8.2') return extend(petSchema, lookup(180));
  if (section === '5.2.4.1') {
    return extend(petSchema, `
      type Subscription { newMessage: Message disallowedSecondRootField: Boolean }
      type Message { body: String sender: String }
    `);
  }
  if (section === '5.6.3' || section === '5.7.2' || section === '5.7.3') {
    return extend(petSchema, `
      extend type Query { field(arg: Input): Fields }
      input Input { field: Boolean }
      type Fields { subfieldA: Boolean subfieldB: Boolean }
    `);
  }
  extendedPetSchema ??= extend(petSchema, lookup(144));
  return extendedPetSchema;
}

export function checkValidationExample({ number, section, source, counterExample }, lookup) {
  if (number === 107 || number === 109) {
    buildSchema(source);
    return;
  }
  if (number === 137 || number === 144 || number === 180) {
    extend(buildSchema(lookup(107)), source);
    return;
  }

  let schema = exampleSchema(section, lookup);
  let document = parseDocument(source);
  if (number === 169) {
    const definitions = document.definitions.filter(node => node.kind === Kind.InterfaceType);
    expect(definitions.map(node => node.name)).toEqual(['Node', 'Resource']);
    const executable = document.definitions.filter(node => node.kind === Kind.Fragment);
    document = { ...document, definitions: executable };

    // The prose assumes a concrete object in the intersection. The formal
    // possible-object test also covers the case where that object is absent.
    const interfaces = extendSchema(schema, { kind: Kind.SchemaDocument, definitions });
    expect(validateSchema(interfaces)).toEqual([]);
    expect(validate(interfaces, document, { rules: [specifiedRules.fragmentSpreadIsPossible] })).toHaveLength(1);
    schema = extend(interfaces, 'type WebResource implements Node & Resource { id: ID! url: String }');
  }
  if (number === 198) {
    // This field is used by the counter-example and omitted from example 144.
    schema = extend(schema, 'extend type Arguments { nonNullBooleanListField(nonNullBooleanListArg: [Boolean]!): Boolean }');
  }

  // In this chapter, fragment-only examples illustrate individual rules.
  // Validate the rule under discussion even when the fragment is unreferenced
  // or the example also violates a second rule.
  const rule = rulesBySection[section];
  expect(rule).toBeTypeOf('function');
  expect(validate(schema, document, { rules: [rule] }).length > 0).toBe(counterExample);
}
