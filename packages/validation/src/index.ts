// @ref LLP 0008#design-notes
import { EMPTY, Kind, type Document, type ExecutableDefinition, type TypeSystemDefinition } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { withIncrementalDirectives, type Schema } from '@gqqql/schema';
import { Next, compose, visit } from '@gqqql/visitor';
import { createContext, type ValidationRule } from './context';
import { incrementalDelivery } from './incremental';
import { checkFieldMerging } from './merge';
import {
  allVariableUsagesAreAllowed, allVariableUsesDefined, allVariablesUsed, fragmentNameUniqueness,
  fragmentSpreadIsPossible, fragmentSpreadTargetDefined, fragmentSpreadTypeExistence,
  fragmentSpreadsMustNotFormCycles, fragmentsMustBeUsed, fragmentsOnCompositeTypes, recordReferences,
  singletonListVariableUsages, strictVariableUsages, variablesAreInputTypes,
} from './references';
import {
  argumentNames, argumentUniqueness, directivesAreDefined, directivesAreInValidLocations,
  directivesAreUniquePerLocation, executableDefinitions, fieldSelections, leafFieldSelections,
  loneAnonymousOperation, operationNameUniqueness, operationTypeExistence, requiredArguments,
  singleRootField, variableUniqueness,
} from './structure';
import { inputObjectFieldNames, inputObjectFieldUniqueness, inputObjectRequiredFields, valuesOfCorrectType } from './values';

export type { InputPosition, RuleContext, ValidationRule } from './context';
export { singletonListVariableUsages, strictVariableUsages };
export type ValidationDocument = Document<ExecutableDefinition | TypeSystemDefinition>;

export interface ValidationOptions {
  readonly rules?: readonly ValidationRule[];
  readonly maxErrors?: number;
  readonly incremental?: boolean;
}

const fieldSelectionMerging: ValidationRule = context => ({
  leave(node) {
    if (node.kind === Kind.Document) checkFieldMerging(context.schema, context.executableDocument, context.report);
    return Next;
  },
});

export const specifiedRules = Object.freeze({
  executableDefinitions,
  operationTypeExistence,
  operationNameUniqueness,
  loneAnonymousOperation,
  singleRootField,
  fieldSelections,
  fieldSelectionMerging,
  leafFieldSelections,
  argumentNames,
  argumentUniqueness,
  requiredArguments,
  fragmentNameUniqueness,
  fragmentSpreadTypeExistence,
  fragmentsOnCompositeTypes,
  fragmentsMustBeUsed,
  fragmentSpreadTargetDefined,
  fragmentSpreadsMustNotFormCycles,
  fragmentSpreadIsPossible,
  valuesOfCorrectType,
  inputObjectFieldNames,
  inputObjectFieldUniqueness,
  inputObjectRequiredFields,
  directivesAreDefined,
  directivesAreInValidLocations,
  directivesAreUniquePerLocation,
  variableUniqueness,
  variablesAreInputTypes,
  allVariableUsesDefined,
  allVariablesUsed,
  allVariableUsagesAreAllowed,
});

const defaultRules = Object.values(specifiedRules);
const incrementalRules = [...defaultRules, incrementalDelivery];

export function validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[] {
  const maxErrors = options?.maxErrors ?? Infinity;
  if (maxErrors !== Infinity && (!Number.isSafeInteger(maxErrors) || maxErrors < 0)) {
    throw new RangeError('maxErrors must be a non-negative integer.');
  }
  const rules = options?.rules ?? (options?.incremental ? incrementalRules : defaultRules);
  if (!maxErrors || !rules.length) return EMPTY;

  const errors: ErrorRecord[] = [];
  const limit = {};
  const activeSchema = options?.incremental ? withIncrementalDirectives(schema) : schema;
  const { context, enter, leave } = createContext(activeSchema, document, (message, coordinate) => {
    errors.push(Object.freeze({ message, ...(coordinate === undefined ? {} : { coordinate }) }));
    if (errors.length >= maxErrors) throw limit;
  });
  try {
    const rulesInOrder = rules.map(rule => rule(context));
    const references = recordReferences(context);
    if (references) rulesInOrder.unshift(references);
    visit(document, compose(enter, ...rulesInOrder, leave));
  } catch (error) {
    if (error !== limit) throw error;
  }
  return errors.length ? Object.freeze(errors) : EMPTY;
}
