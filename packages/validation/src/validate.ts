import { ruleCompletion, standardGrammar } from './integration';
// @ref LLP 0008#design-notes
import { EMPTY, Kind, requiresFragmentArguments, type Document, type ExecutableDefinition, type Node, type StringValue, type TypeSystemDefinition, type Value } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { print } from '@gqqql/printer';
import { schemaProfile, type Schema } from '@gqqql/schema/internal';
import { type ScalarHooks } from '@gqqql/values';
import { prepareLiteralCoercion } from '@gqqql/values/internal';
import { Next, compose, visit, visitAll, visitorsOf, type Visitor } from '@gqqql/visitor';
import { configured, createContext, onDocumentEnd, type BuiltInRule, type RuleContext, type ValidationRule } from './context';
import { AdmissionRejection, type AdmissionPolicy } from './admission';
import { incrementalDelivery } from './incremental';
import { groupBuiltInRules, indexRules } from './rules';
import { createMerging, mayMergeFields } from './merge';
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
  readonly additionalRules?: readonly ValidationRule[];
  /** @internal */
  readonly [ruleCompletion]?: { standard: boolean; readonly rules: WeakSet<ValidationRule> };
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

const fieldSelectionMerging = onDocumentEnd(context => {
  context.merging = true;
  return () => {
    if (context.merging && context.merging !== true) context.merging.finish();
  };
});

const registrations = {
  executableDefinitions, operationTypeExistence, operationNameUniqueness, loneAnonymousOperation, singleRootField,
  fieldSelections, fieldSelectionMerging, leafFieldSelections, argumentNames, argumentUniqueness, requiredArguments,
  fragmentNameUniqueness, fragmentSpreadTypeExistence, fragmentsOnCompositeTypes, fragmentsMustBeUsed,
  fragmentSpreadTargetDefined, fragmentSpreadsMustNotFormCycles, fragmentSpreadIsPossible, valuesOfCorrectType,
  inputObjectFieldNames, inputObjectFieldUniqueness, inputObjectRequiredFields, directivesAreDefined,
  directivesAreInValidLocations, directivesAreUniquePerLocation, variableUniqueness, variablesAreInputTypes,
  allVariableUsesDefined, allVariablesUsed, allVariableUsagesAreAllowed,
};

export const specifiedRules = Object.freeze(Object.fromEntries(
  Object.entries(registrations).map(([name, rule]) => [name, configured(rule)]),
)) as Readonly<Record<keyof typeof registrations, ValidationRule>>;

const specifiedFactories = Object.values(specifiedRules);
const configuredSpecified = groupBuiltInRules(specifiedFactories);

function matchesSpecified(rules: readonly ValidationRule[]): boolean {
  if (rules.length !== specifiedFactories.length) return false;
  for (let i = 0; i < rules.length; i++) if (rules[i] !== specifiedFactories[i]) return false;
  return true;
}

function schedule(routes: readonly BuiltInRule[], fragmentFree: boolean) {
  const rules = fragmentFree ? routes.filter(rule => rule !== fragmentNameUniqueness &&
    rule !== fragmentsMustBeUsed && rule !== fragmentSpreadsMustNotFormCycles) : routes;
  return indexRules(rules);
}

const standardRoutes = Object.values(registrations).filter(rule => rule !== fieldSelections && rule !== leafFieldSelections);
const incrementalRoutes = [...standardRoutes, incrementalDelivery];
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
  const extra = options?.additionalRules;
  const proof = options?.[ruleCompletion];
  const standard = !customRules && !proof?.standard;
  let active: ValidationRule | undefined;
  let standardFailed = false;
  let pending: Set<ValidationRule> | undefined;
  let errors: ErrorRecord[] | undefined;
  let limit: symbol | undefined;
  function report(error: ErrorRecord) {
    if (active) pending?.delete(active);
    else standardFailed = true;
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
  }, fragmentArguments, standard, checkScalarLiteral, options?.compareFields, options?.admission,
  Boolean(customRules || extra), maxErrors);
  const defaults = profile?.incrementalDelivery
    ? (context.fragments.size ? incrementalSchedule : incrementalMergeGate)
    : (context.fragments.size ? standardSchedule : standardMergeGate);
  try {
    const checks = standard ? defaults.rules.map(rule => rule.prepare(context)) : undefined;
    let visitors = customRules && (matchesSpecified(customRules)
      ? [configuredSpecified(context)] : customRules.map(rule => rule(context)));
    if (extra) {
      visitors ??= [];
      pending = new Set(extra);
      for (const rule of pending) {
        if (proof?.rules.has(rule) || specifiedFactories.includes(rule)) continue;
        active = rule;
        const visitor = rule(context);
        active = undefined;
        if (!proof) visitors.push(visitor);
        else for (const part of visitorsOf(visitor)) {
          const track = (hook: Visitor['enter']): Visitor['enter'] => hook && ((node, info) => {
            active = rule;
            const flow = hook.call(part, node, info);
            if (flow !== Next) pending!.delete(rule);
            active = undefined;
            return flow;
          });
          visitors.push({ enter: track(part.enter), leave: track(part.leave) });
        }
      }
    }
    const references = recordReferences(context, !fragmentArguments && operations > 1, !context.fragments.size, admission?.summaries);
    function start(node: Node) {
      enter.enter(node, defaultVisitInfo);
      if (node.kind === Kind.Variable || node.kind === Kind.FragmentSpread) references?.enter(node, defaultVisitInfo);
      if (context.merging === true && node.kind === Kind.SelectionSet && (context.fragments.size || mayMergeFields(node))) {
        context.merging = createMerging(context);
      }
      if (context.merging && context.merging !== true) context.merging.enter(node);
      if (checks) for (const index of defaults.enter[node.kind]) checks[index](node);
      return Next;
    }
    function finish(node: Node) {
      if (context.merging && context.merging !== true) context.merging.leave(node);
      if (checks && node.kind === Kind.Document) {
        if (admission?.finish() === false) context.merging = undefined;
        for (const index of defaults.leave) checks[index](node);
      }
      return Next;
    }
    if (visitors) visit(document, compose({ enter: start, leave: finish }, ...visitors, leave));
    else visitAll(document, { enter: start, leave(node) {
      finish(node);
      leave.leave(node, defaultVisitInfo);
    } });
    if (proof && !limit) {
      if (standard && !standardFailed) proof.standard = true;
      if (pending) for (const rule of pending) {
        if (proof.standard || !specifiedFactories.includes(rule)) proof.rules.add(rule);
      }
    }
  } catch (error) {
    if (error instanceof AdmissionRejection) return [error.issue];
    if (limit === undefined || error !== limit) throw error;
  }
  return errors ? Object.freeze(errors) : EMPTY;
}
