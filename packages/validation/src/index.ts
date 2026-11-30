// @ref LLP 0008#design-notes
import { EMPTY, Kind, requiresFragmentArguments, type Document, type ExecutableDefinition, type SelectionSet, type TypeSystemDefinition } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { schemaProfile, type Schema } from '@gqqql/schema';
import { Next, compose, visit, visitAll } from '@gqqql/visitor';
import { createContext, type BuiltInValidationRule, type ValidationRule } from './context';
import { incrementalDelivery } from './incremental';
import { checkFieldMerging, mayMergeFields } from './merge';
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
  scheduledArgumentNames, singleRootField, variableUniqueness,
} from './structure';
import { inputObjectFieldNames, inputObjectFieldUniqueness, inputObjectRequiredFields, valuesOfCorrectType } from './values';

export type { InputPosition, RuleContext, ValidationRule } from './context';
export { singletonListVariableUsages, strictVariableUsages };
export type ValidationDocument = Document<ExecutableDefinition | TypeSystemDefinition>;

export interface ValidationOptions {
  readonly rules?: readonly ValidationRule[];
  readonly maxErrors?: number;
}

function selectionTreeMayMerge(set: SelectionSet): boolean {
  if (mayMergeFields(set)) return true;
  return set.selections.some(selection =>
    selection.kind === Kind.Field && selection.selectionSet !== null && selectionTreeMayMerge(selection.selectionSet));
}

const fieldSelectionMerging: BuiltInValidationRule = context => ({
  leave(node) {
    if (node.kind === Kind.Document) {
      const document = context.executableDocument;
      if (context.fragments.size || document.definitions.some(definition => selectionTreeMayMerge(definition.selectionSet))) {
        checkFieldMerging(context.schema, document, context.report, context.fragmentArguments);
      }
    }
    return Next;
  },
});

const scheduledFieldSelectionMerging: BuiltInValidationRule = context => {
  let needsMerge = false;
  return {
    enter(node) {
      if (!needsMerge && node.kind === Kind.SelectionSet) needsMerge = mayMergeFields(node);
      return Next;
    },
    leave(node) {
      if (needsMerge && node.kind === Kind.Document) {
        checkFieldMerging(context.schema, context.executableDocument, context.report, context.fragmentArguments);
      }
      return Next;
    },
  };
};

interface RuleRoute {
  readonly rule: BuiltInValidationRule;
  readonly scheduledRule?: BuiltInValidationRule;
  readonly enter?: readonly Kind[];
  readonly leave?: readonly Kind[];
}

const entering = (rule: BuiltInValidationRule, ...enter: Kind[]): RuleRoute => ({ rule, enter });
const leavingDocument = (rule: BuiltInValidationRule): RuleRoute => ({ rule, leave: [Kind.Document] });

const registrations = {
  executableDefinitions: entering(executableDefinitions, Kind.Document),
  operationTypeExistence: entering(operationTypeExistence, Kind.Operation),
  operationNameUniqueness: entering(operationNameUniqueness, Kind.Operation),
  loneAnonymousOperation: entering(loneAnonymousOperation, Kind.Document),
  singleRootField: entering(singleRootField, Kind.Operation),
  fieldSelections: entering(fieldSelections, Kind.Field),
  fieldSelectionMerging: {
    rule: fieldSelectionMerging,
    scheduledRule: scheduledFieldSelectionMerging,
    enter: [Kind.SelectionSet],
    leave: [Kind.Document],
  },
  leafFieldSelections: entering(leafFieldSelections, Kind.Field),
  argumentNames: { rule: argumentNames, scheduledRule: scheduledArgumentNames, enter: [Kind.Argument] },
  argumentUniqueness: entering(argumentUniqueness, Kind.Field, Kind.Directive, Kind.FragmentSpread),
  requiredArguments: entering(requiredArguments, Kind.Field, Kind.Directive, Kind.FragmentSpread),
  fragmentNameUniqueness: entering(fragmentNameUniqueness, Kind.Fragment),
  fragmentSpreadTypeExistence: entering(fragmentSpreadTypeExistence, Kind.Fragment, Kind.InlineFragment),
  fragmentsOnCompositeTypes: entering(fragmentsOnCompositeTypes, Kind.Fragment, Kind.InlineFragment),
  fragmentsMustBeUsed: leavingDocument(fragmentsMustBeUsed),
  fragmentSpreadTargetDefined: entering(fragmentSpreadTargetDefined, Kind.FragmentSpread),
  fragmentSpreadsMustNotFormCycles: leavingDocument(fragmentSpreadsMustNotFormCycles),
  fragmentSpreadIsPossible: entering(fragmentSpreadIsPossible, Kind.FragmentSpread, Kind.InlineFragment),
  valuesOfCorrectType: entering(valuesOfCorrectType, Kind.Int, Kind.Float, Kind.String, Kind.Boolean,
    Kind.Null, Kind.Enum, Kind.List, Kind.Object),
  inputObjectFieldNames: entering(inputObjectFieldNames, Kind.Object),
  inputObjectFieldUniqueness: entering(inputObjectFieldUniqueness, Kind.Object),
  inputObjectRequiredFields: entering(inputObjectRequiredFields, Kind.Object),
  directivesAreDefined: entering(directivesAreDefined, Kind.Directive),
  directivesAreInValidLocations: entering(directivesAreInValidLocations, Kind.Directive),
  directivesAreUniquePerLocation: entering(directivesAreUniquePerLocation, Kind.Operation, Kind.VariableDefinition,
    Kind.Field, Kind.Fragment, Kind.FragmentSpread, Kind.InlineFragment),
  variableUniqueness: entering(variableUniqueness, Kind.Operation, Kind.Fragment),
  variablesAreInputTypes: entering(variablesAreInputTypes, Kind.VariableDefinition),
  allVariableUsesDefined: leavingDocument(allVariableUsesDefined),
  allVariablesUsed: leavingDocument(allVariablesUsed),
  allVariableUsagesAreAllowed: leavingDocument(allVariableUsagesAreAllowed),
};

export const specifiedRules = Object.freeze(Object.fromEntries(
  Object.entries(registrations).map(([name, { rule }]) => [name, rule]),
)) as Readonly<Record<keyof typeof registrations, ValidationRule>>;

function schedule(routes: readonly RuleRoute[], useMergeGate: boolean) {
  const enter: number[][] = [];
  const leave: number[][] = [];
  for (const kind of Object.values(Kind)) {
    enter[kind] = [];
    leave[kind] = [];
  }
  for (let index = 0; index < routes.length; index++) {
    const route = routes[index];
    if (useMergeGate || route !== registrations.fieldSelectionMerging) {
      for (const kind of route.enter ?? EMPTY) enter[kind].push(index);
    }
    for (const kind of route.leave ?? EMPTY) leave[kind].push(index);
  }
  return { enter, leave, rules: routes.map(route =>
    !useMergeGate && route === registrations.fieldSelectionMerging ? route.rule : route.scheduledRule ?? route.rule) };
}

const standardRoutes = Object.values(registrations).filter(route =>
  route !== registrations.fieldSelections && route !== registrations.leafFieldSelections);
const incrementalRoutes = [...standardRoutes, entering(incrementalDelivery, Kind.Operation, Kind.Directive)];
const standardSchedule = schedule(standardRoutes, false);
const incrementalSchedule = schedule(incrementalRoutes, false);
const standardMergeGate = schedule(standardRoutes, true);
const incrementalMergeGate = schedule(incrementalRoutes, true);
const defaultVisitInfo = { path: EMPTY };

export function validate(schema: Schema, document: ValidationDocument, options?: ValidationOptions): readonly ErrorRecord[] {
  const maxErrors = options?.maxErrors ?? Infinity;
  if (maxErrors !== Infinity && (!Number.isSafeInteger(maxErrors) || maxErrors < 0)) {
    throw new RangeError('maxErrors must be a non-negative integer.');
  }
  const customRules = options?.rules;
  if (!maxErrors || customRules?.length === 0) return EMPTY;

  const profile = schemaProfile(schema);
  const fragmentArguments = profile !== undefined && requiresFragmentArguments(document);
  if (fragmentArguments && !profile.fragmentArguments) {
    return [{ message: 'Fragment arguments are disabled.' }];
  }
  const errors: ErrorRecord[] = [];
  const limit = {};
  const { context, enter, leave, operations } = createContext(schema, document, (message, coordinate) => {
    errors.push(Object.freeze({ message, ...(coordinate === undefined ? {} : { coordinate }) }));
    if (errors.length >= maxErrors) throw limit;
  }, fragmentArguments, customRules === undefined);
  const defaults = profile?.incrementalDelivery
    ? (context.fragments.size ? incrementalSchedule : incrementalMergeGate)
    : (context.fragments.size ? standardSchedule : standardMergeGate);
  const rules = customRules ?? defaults.rules;
  try {
    const rulesInOrder = rules.map(rule => rule(context));
    const references = recordReferences(context, customRules === undefined && !fragmentArguments && operations > 1);
    if (customRules) {
      if (references) rulesInOrder.unshift(references);
      visit(document, compose(enter, ...rulesInOrder, leave));
    } else {
      visitAll(document, {
        enter(node) {
          enter.enter(node, defaultVisitInfo);
          if (node.kind === Kind.Variable || node.kind === Kind.FragmentSpread) references?.enter(node, defaultVisitInfo);
          for (const index of defaults.enter[node.kind]) rulesInOrder[index].enter!(node, defaultVisitInfo);
        },
        leave(node) {
          for (const index of defaults.leave[node.kind]) rulesInOrder[index].leave!(node, defaultVisitInfo);
          leave.leave(node, defaultVisitInfo);
        },
      });
    }
  } catch (error) {
    if (error !== limit) throw error;
  }
  return errors.length ? Object.freeze(errors) : EMPTY;
}
