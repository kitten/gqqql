import { ruleCompletion, standardPass } from './integration';
// @ref LLP 0008#design-notes
import { EMPTY, Kind, requiresFragmentArguments, type Document, type ExecutableDefinition, type Node, type TypeSystemDefinition, type Value } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { print } from '@gqqql/printer';
import { schemaProfile, type Schema } from '@gqqql/schema/internal';
import { type ScalarHooks } from '@gqqql/values';
import { checkLiteral, inputPlan, type InputPlan, type InputSlot } from '@gqqql/values/internal';
import { Next, compose, visit, visitAll, visitorsOf, type Visitor } from '@gqqql/visitor';
import { configured, createContext, onDocumentEnd, type BuiltInRule, type Frame, type ValidationRule } from './context';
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


function inputSlot(inputs: InputPlan, frames: readonly Frame[], index: number): InputSlot | undefined {
  const { node, item } = frames[index];
  if (node.kind === Kind.VariableDefinition) return inputs.program(node);
  if (node.kind === Kind.Object) return inputSlot(inputs, frames, index - 1);
  let parent: InputSlot | undefined;
  if (node.kind === Kind.Argument) {
    const owner = frames[index - 1].node;
    if (owner.kind !== Kind.Field && owner.kind !== Kind.FragmentSpread) return;
    parent = inputs.program(owner);
  } else if (node.kind === Kind.List || node.kind === Kind.ObjectField) {
    parent = inputSlot(inputs, frames, index - 1);
  } else return;
  if (parent) return (parent.children ??= Object.create(null))[node.kind === Kind.List ? item! : node.name] ??= {};
}

export interface ValidationOptions {
  readonly rules?: readonly ValidationRule[];
  readonly maxErrors?: number;
  readonly scalars?: ReadonlyMap<string, ScalarHooks>;
  /** @internal */
  readonly [inputPlan]?: InputPlan;
  /** @internal */
  readonly maskLiteralErrors?: boolean;
  /** @internal */
  readonly literalError?: (issue: ErrorRecord, literal: Value) => ErrorRecord;
  /** @internal */
  readonly compareFields?: () => void;
  /** @internal */
  readonly admission?: AdmissionPolicy;
  /** @internal */
  readonly incrementalLabelLimit?: number;
  /** @internal */
  readonly variableListLimit?: number;
  /** @internal */
  readonly additionalRules?: readonly ValidationRule[];
  /** @internal */
  readonly [ruleCompletion]?: { standard: boolean; readonly rules: WeakSet<ValidationRule> };
}

// @ref LLP 0008#custom-scalar-literals
function printScalarLiteral(literal: Value): string {
  const limit = 1024;
  let text = '';
  function write(node: Value): void {
    if (node.kind === Kind.List || node.kind === Kind.Object) {
      const object = node.kind === Kind.Object;
      text += object ? '{' : '[';
      const length = object ? node.fields.length : node.items.length;
      for (let i = 0; i < length && text.length <= limit; i++) {
        if (i) text += ', ';
        if (object) text += node.fields[i].name.slice(0, limit) + ': ';
        if (text.length <= limit) write(object ? node.fields[i].value : node.items[i]);
      }
      if (text.length <= limit) text += object ? '}' : ']';
    } else {
      const leaf = node.kind === Kind.String && !node.block && node.value.length > limit
        ? { ...node, value: node.value.slice(0, limit) } : node;
      text += print(leaf).slice(0, limit + 1 - text.length);
    }
  }
  write(literal);
  if (text.length <= limit) return text;
  const last = text.charCodeAt(limit - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit) + '... (truncated)';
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

export const specifiedRules = Object.fromEntries(
  Object.entries(registrations).map(([name, rule]) => [name, configured(rule)]),
) as Readonly<Record<keyof typeof registrations, ValidationRule>>;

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
  const fragmentArguments = profile !== undefined && requiresFragmentArguments(document);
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
  function report(error: ErrorRecord, scalar = false) {
    if (active) pending?.delete(active);
    else if (!scalar) standardFailed = true;
    const issues = errors ??= [];
    issues.push(error);
    if (issues.length >= maxErrors) throw (limit ??= Symbol('validation error limit'));
  }
  const frames: Frame[] = [];
  const scalars = options?.scalars;
  const checkScalarLiteral = scalars?.size ? (name: string, literal: Value) => {
    const result = checkLiteral(name, scalars.get(name), literal);
    if (!result) return;
    if (result.ok) {
      const inputs = options?.[inputPlan];
      const slot = inputs && inputSlot(inputs, frames, frames.length - 2);
      if (slot) {
        slot.scalar = name;
        slot.result = result;
      }
      return;
    }
    if (options?.maskLiteralErrors && 'cause' in result.error) return report(result.error, true);
    const { cause } = result.error;
    const coordinate = context.frame.input?.coordinate ?? name;
    const message = 'Expected value of type "' + name + '"' +
      (cause == null ? ', found' : ', but encountered error "' + causeMessage(cause) + '"; found') +
      ': ' + printScalarLiteral(literal) + '.';
    const issue = 'cause' in result.error ? { message, coordinate, cause } : { message, coordinate };
    report(options?.literalError?.(issue, literal) ?? issue, true);
  } : undefined;
  const { context, enter, leave, operations, admission } = createContext(schema, document, (message, coordinate) => {
    report(coordinate === undefined ? { message } : { message, coordinate });
  }, fragmentArguments, standard, checkScalarLiteral, options, Boolean(customRules || extra), maxErrors, frames);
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
  return errors ?? (standard ? standardPass : EMPTY);
}
