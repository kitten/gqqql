import { standardGrammar } from './integration';
// @ref LLP 0008#design-notes
import { EMPTY, Kind, requiresFragmentArguments, type Document, type ExecutableDefinition, type SelectionSet, type StringValue, type TypeSystemDefinition, type Value } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { print } from '@gqqql/printer';
import { schemaProfile, type Schema } from '@gqqql/schema/internal';
import { type ScalarHooks } from '@gqqql/values';
import { prepareLiteralCoercion } from '@gqqql/values/internal';
import { Next, compose, visit, visitAll } from '@gqqql/visitor';
import { createContext, type BuiltInValidationRule, type ValidationRule } from './context';
import { AdmissionRejection, comparisonBudget, type AdmissionPolicy } from './admission';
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
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
  /** @internal */
  readonly literalCoercion?: ReturnType<typeof prepareLiteralCoercion>['check'];
  /** @internal */
  readonly literalError?: (issue: ErrorRecord, literal: Value) => ErrorRecord;
  /** @internal */
  readonly compareFields?: () => void;
  /** @internal */
  readonly admission?: AdmissionPolicy;
  /** @internal */
  readonly [standardGrammar]?: true;
}

function printLiteralString({ value, block }: StringValue): string {
  if (!block) {
    return JSON.stringify(value).replace(/\\\\|\\u[\da-f]{4}|[\u007f-\u009f]/g, escape =>
      escape === '\\\\' ? escape : escape.length === 1
        ? '\\u' + escape.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()
        : '\\u' + escape.slice(2).toUpperCase(),
    );
  }
  const singleLine = !value.includes('\n');
  const multiline = !singleLine || value.length > 70 || /["\\]$/.test(value);
  const leadingBreak = !singleLine || (multiline && !/^[ \t]/.test(value));
  return '"""' + (leadingBreak ? '\n' : '') + value.replaceAll('"""', '\\"""') +
    (multiline ? '\n' : '') + '"""';
}

function printScalarLiteral(literal: Value): string {
  let parts: string[];
  const object = literal.kind === Kind.Object;
  if (object) parts = literal.fields.map(field => field.name + ': ' + printScalarLiteral(field.value));
  else if (literal.kind === Kind.List) parts = literal.items.map(printScalarLiteral);
  else return literal.kind === Kind.String ? printLiteralString(literal) : print(literal);
  const inline = parts.join(', ');
  const open = object ? '{' : '[';
  const close = object ? '}' : ']';
  if (!inline) return object ? '{  }' : '[]';
  const padding = object ? ' ' : '';
  if (inline.length + 2 + 2 * padding.length <= 80) return open + padding + inline + padding + close;
  return open + '\n  ' + parts.join('\n').replaceAll('\n', '\n  ') + '\n' + close;
}

function causeMessage(cause: unknown): string {
  if (cause !== null && typeof cause === 'object' && 'message' in cause &&
      typeof cause.message === 'string' && cause.message) return cause.message;
  return String(cause);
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
        checkFieldMerging(context.schema, document, context.report, context.fragmentArguments,
          comparisonBudget(context.mergeComparisonLimit) ?? context.compareFields);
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
        checkFieldMerging(context.schema, context.executableDocument, context.report, context.fragmentArguments,
          comparisonBudget(context.mergeComparisonLimit) ?? context.compareFields);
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

function schedule(routes: readonly RuleRoute[], fragmentFree: boolean) {
  if (fragmentFree) {
    routes = routes.filter(route => route !== registrations.fragmentNameUniqueness &&
      route !== registrations.fragmentsMustBeUsed && route !== registrations.fragmentSpreadsMustNotFormCycles);
  }
  const enter: number[][] = [];
  const leave: number[][] = [];
  for (const kind of Object.values(Kind)) {
    enter[kind] = [];
    leave[kind] = [];
  }
  for (let index = 0; index < routes.length; index++) {
    const route = routes[index];
    if (fragmentFree || route !== registrations.fieldSelectionMerging) {
      for (const kind of route.enter ?? EMPTY) enter[kind].push(index);
    }
    for (const kind of route.leave ?? EMPTY) leave[kind].push(index);
  }
  return { enter, leave, merge: routes.indexOf(registrations.fieldSelectionMerging), rules: routes.map(route =>
    !fragmentFree && route === registrations.fieldSelectionMerging ? route.rule : route.scheduledRule ?? route.rule) };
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
  const fragmentArguments = profile !== undefined && !options?.[standardGrammar] && requiresFragmentArguments(document);
  if (fragmentArguments && !profile.fragmentArguments) {
    return [{ message: 'Fragment arguments are disabled.' }];
  }
  let errors: ErrorRecord[] | undefined;
  let limit: symbol | undefined;
  function report(error: ErrorRecord) {
    const issues = errors ??= [];
    issues.push(Object.freeze(error));
    if (issues.length >= maxErrors) throw (limit ??= Symbol('validation error limit'));
  }
  const coerceLiteral = options?.literalCoercion ?? (options?.scalars?.size
    ? prepareLiteralCoercion(options.scalars).check : undefined);
  const checkScalarLiteral = coerceLiteral && ((name: string, literal: Value) => {
    const result = coerceLiteral(name, literal);
    if (!result || result.ok) return;
    const { cause } = result.error;
    const message = 'Expected value of type "' + name + '"' +
      (cause == null ? ', found' : ', but encountered error "' + causeMessage(cause) + '"; found') +
      ': ' + printScalarLiteral(literal) + '.';
    const issue = cause === undefined ? { message } : { message, cause };
    report(options?.literalError?.(issue, literal) ?? issue);
  });
  const { context, enter, leave, operations, admission } = createContext(schema, document, (message, coordinate) => {
    report(coordinate === undefined ? { message } : { message, coordinate });
  }, fragmentArguments, customRules === undefined, checkScalarLiteral, options?.compareFields, options?.admission);
  const defaults = profile?.incrementalDelivery
    ? (context.fragments.size ? incrementalSchedule : incrementalMergeGate)
    : (context.fragments.size ? standardSchedule : standardMergeGate);
  const rules = customRules ?? defaults.rules;
  try {
    const rulesInOrder = rules.map(rule => rule(context));
    const references = recordReferences(context, customRules === undefined && !fragmentArguments && operations > 1,
      customRules === undefined && context.fragments.size === 0);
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
          const indices = defaults.leave[node.kind];
          if (node.kind === Kind.Document && admission?.finish() === false) {
            for (const index of indices) if (index !== defaults.merge) rulesInOrder[index].leave!(node, defaultVisitInfo);
          } else {
            for (const index of indices) rulesInOrder[index].leave!(node, defaultVisitInfo);
          }
          leave.leave(node, defaultVisitInfo);
        },
      });
    }
  } catch (error) {
    if (error instanceof AdmissionRejection) return [error.issue];
    if (limit === undefined || error !== limit) throw error;
  }
  return errors ? Object.freeze(errors) : EMPTY;
}
