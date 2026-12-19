// @ref LLP 0009#field-plans
import {
  Kind,
  type Directive,
  type Field,
  type Fragment,
  type FragmentSpread,
  type Operation,
  type SelectionSet,
  type Value,
} from '@gqqql/ast';
import { requiresFragmentArguments, requiresIncrementalDelivery } from '@gqqql/ast/internal';
import {
  getField,
  hasPossibleType,
  rootType,
  schemaForUse,
  schemaProfile,
  type Field as SchemaField,
  type NamedType,
  type Object as ObjectType,
  type Schema,
} from '@gqqql/schema/internal';
import { EMPTY_VALUES, type ValueMap } from '@gqqql/values';
import { InputPlan } from '@gqqql/values/internal';
import type { ErrorRecord } from '@gqqql/errors';
import type { ValidationDocument } from '@gqqql/validation';
import {
  fieldRecord,
  recipeCompiledScope,
  RecipeScope,
  recipeKey,
  type RecipeScopeIndex,
} from './operation-recipe';
import type { SelectionIndex } from './selection';
import { RequestScope, RequestScopeIndex } from './request-scope';
import { fieldShape, fieldShapes } from './request-field';

/** A problem selecting or preparing an operation for execution. */
export interface RequestProblem {
  readonly kind: 'execution-request';
  readonly message: string;
}

export function requestProblem(message: string): RequestProblem {
  return { kind: 'execution-request', message };
}

/** Checks for the `execution-request` marker on a thrown value. */
export function isRequestProblem(error: unknown): error is RequestProblem {
  return (
    typeof error === 'object' &&
    error !== null &&
    'kind' in error &&
    error.kind === 'execution-request'
  );
}

/** Selects the named operation or the only operation in a document. */
export function getOperation(
  document: ValidationDocument,
  operationName?: string | null,
): Operation {
  let operation: Operation | undefined;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation) continue;
    if (operationName != null) {
      if (definition.name === operationName) return definition;
    } else {
      if (operation) {
        throw requestProblem(
          'An operation name is required for a document with multiple operations.',
        );
      }
      operation = definition;
    }
  }
  if (operation) return operation;
  throw requestProblem(
    operationName == null ? 'The document has no operation.' : 'Unknown operation.',
  );
}

/** A selected field with its schema definition, response key and child selections. */
export interface FieldPlan {
  readonly name: string;
  readonly responseKey: string;
  readonly parentType: ObjectType;
  readonly definition: SchemaField;
  readonly namedReturnType: NamedType | undefined;
  readonly coordinate: string | undefined;
  readonly nullable: boolean;
  readonly node: Field;
  readonly mergedNodes?: readonly Field[];
  readonly children: SelectionScope | undefined;
}

export function streamSuppressed(field: FieldPlan): boolean | undefined {
  return (field as FieldPlan & { readonly streamSuppressed?: boolean }).streamSuppressed;
}

interface ScopeBranch {
  readonly set: SelectionSet;
  readonly condition: string | null;
  readonly fragment: string | undefined;
}

type CompiledSelection =
  | { readonly field: FieldPlan; readonly directives: readonly Directive[] }
  | { readonly unknownField: true; readonly directives: readonly Directive[] }
  | { readonly branch: ScopeBranch; readonly directives: readonly Directive[] };

/** Maps an ordered sequence of selection sets to its scope. */
export interface ScopeIndex {
  readonly rest: WeakMap<SelectionSet, ScopeIndex>;
  scope?: SelectionScope;
}

/** Selection sets grouped for evaluation against concrete object types. */
export interface SelectionScope {
  readonly sets: readonly SelectionSet[];
  readonly coordinate?: string;
  readonly concrete: WeakMap<ObjectType, WeakMap<SelectionSet, readonly CompiledSelection[]>>;
}

/** An operation with its schema, root selections and fragment definitions. */
export interface OperationPlan {
  readonly schema: Schema;
  readonly document: ValidationDocument;
  readonly operation: Operation;
  readonly rootType: ObjectType;
  readonly root: SelectionScope;
  readonly fragments: ReadonlyMap<string, Fragment>;
  readonly scopes: ScopeIndex;
  readonly hasFragmentArguments?: boolean;
  readonly delivery?: boolean;
  readonly bindings?: FragmentBindings;
}

function scopeFor(index: ScopeIndex, sets: readonly SelectionSet[]): SelectionScope {
  const recipe = (index as RecipeScopeIndex)[recipeKey];
  if (recipe) {
    const baked = recipe.program.read(sets);
    if (baked) return baked;
  }
  const local = index instanceof RequestScopeIndex ? index : undefined;
  if (local && sets.length === 1) {
    const set = sets[0];
    let scope = local.singles.get(set);
    if (!scope) local.singles.set(set, (scope = local.make(sets)));
    return scope;
  }
  for (const set of sets) {
    let next = index.rest.get(set);
    if (!next) index.rest.set(set, (next = { rest: new WeakMap() }));
    index = next;
  }

  return (index.scope ??= local ? local.make(sets) : { sets, concrete: new WeakMap() });
}

/** Builds a field selection plan for an operation without running resolvers. */
export function plan(
  schema: Schema,
  document: ValidationDocument,
  operationName?: string | null,
): OperationPlan {
  return planOperation(schemaForUse(schema), document, getOperation(document, operationName));
}

const emptyFragments: ReadonlyMap<string, Fragment> = new Map();

function reachableFeature(
  operation: Operation,
  fragments: ReadonlyMap<string, Fragment>,
  delivery: boolean,
): boolean {
  const seen = new Set<SelectionSet>();
  const pending = [operation.selectionSet];
  while (pending.length) {
    const set = pending.pop()!;
    if (seen.has(set)) continue;
    seen.add(set);
    for (const node of set.selections) {
      if (delivery && node.directives.some(d => d.name === 'defer' || d.name === 'stream')) {
        return true;
      }
      if (node.kind === Kind.FragmentSpread) {
        const fragment = fragments.get(node.name);
        if (!delivery && (node.arguments.length || fragment?.variables.length)) return true;
        if (fragment) pending.push(fragment.selectionSet);
      } else if (node.selectionSet) pending.push(node.selectionSet);
    }
  }
  return false;
}

export function planOperation(
  schema: Schema,
  document: ValidationDocument,
  operation: Operation,
  validated = false,
  indexed = false,
  checkDelivery = false,
): OperationPlan {
  const profile = schemaProfile(schema);
  let hasFragmentArguments =
    (!validated || profile?.fragmentArguments === true) && requiresFragmentArguments(document);
  if (hasFragmentArguments && profile?.fragmentArguments !== true) {
    throw requestProblem('Fragment arguments are disabled.');
  }

  const root = rootType(schema, operation.operation);
  if (!root) throw requestProblem('The schema has no ' + operation.operation + ' root.');

  let fragments: Map<string, Fragment> | undefined;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Fragment) continue;
    fragments ??= new Map();
    if (!fragments.has(definition.name)) fragments.set(definition.name, definition);
  }

  if (hasFragmentArguments && document.definitions.length > 1) {
    hasFragmentArguments = reachableFeature(operation, fragments ?? emptyFragments, false);
  }
  const delivery =
    checkDelivery &&
    requiresIncrementalDelivery(document) &&
    (document.definitions.length === 1 ||
      reachableFeature(operation, fragments ?? emptyFragments, true));
  const scopes =
    indexed && !delivery && !hasFragmentArguments && operation.operation === 'query'
      ? new RequestScopeIndex()
      : { rest: new WeakMap<SelectionSet, ScopeIndex>() };
  const rootScope =
    scopes instanceof RequestScopeIndex
      ? { sets: [operation.selectionSet], concrete: new WeakMap() }
      : scopeFor(scopes, [operation.selectionSet]);
  return {
    schema,
    document,
    operation,
    rootType: root,
    root: rootScope,
    fragments: fragments ?? emptyFragments,
    scopes,
    hasFragmentArguments,
    delivery,
  };
}

function fieldPlan(
  operation: OperationPlan,
  type: ObjectType,
  node: Field,
  definition: SchemaField,
  shapes = fieldShapes(operation.schema, type),
  variables?: ValueMap,
): FieldPlan {
  const { coordinate, namedReturnType, nullable } = fieldShape(
    shapes,
    operation.schema,
    type,
    definition,
  );
  const child = !node.selectionSet
    ? undefined
    : variables
      ? boundScope(operation.bindings!, [{ set: node.selectionSet, variables }], coordinate)
      : scopeFor(operation.scopes, [node.selectionSet]);
  return fieldRecord(
    node.name,
    node.alias ?? node.name,
    definition,
    type,
    namedReturnType,
    coordinate,
    nullable,
    node,
    child,
  );
}

export function appliesTo(schema: Schema, type: ObjectType, condition: string | null): boolean {
  return (
    condition === null ||
    condition === type.name ||
    hasPossibleType(schema.possibleTypes.get(condition), type)
  );
}

export function literal(
  value: Value | undefined,
  variables: Readonly<Record<string, unknown>>,
): unknown {
  if (!value) return undefined;
  return value.kind === Kind.Variable
    ? InputPlan.variable(variables, value.name)
    : value.kind === Kind.Boolean || value.kind === Kind.String
      ? value.value
      : undefined;
}

function allows(
  directives: readonly Directive[],
  variables: Readonly<Record<string, unknown>>,
  budget?: SelectionIndex,
): boolean {
  budget?.charge(directives.length);
  for (const directive of directives) {
    if (directive.name !== 'skip' && directive.name !== 'include') continue;
    budget?.charge(directive.arguments.length);
    let value: unknown;
    for (const arg of directive.arguments) {
      if (arg.name === 'if') {
        value = literal(arg.value, variables);
        break;
      }
    }
    if (directive.name === 'skip' ? value === true : value !== true) return false;
  }
  return true;
}

export interface DeferredSelection {
  readonly scope: SelectionScope;
  readonly label: string | undefined;
}

export interface IncrementalSelection {
  readonly fields: readonly FieldPlan[];
  readonly deferred: readonly DeferredSelection[];
}

class DirectSchedule extends WeakMap<SelectionSet, readonly CompiledSelection[]> {
  constructor(
    set: SelectionSet,
    readonly fields: readonly FieldPlan[],
  ) {
    super();
    this.set(set, []);
  }

  override get(set: SelectionSet): readonly CompiledSelection[] | undefined {
    let items = super.get(set);
    if (items?.length === 0) {
      this.set(
        set,
        (items = this.fields.map(field => ({ field, directives: field.node.directives }))),
      );
    }
    return items;
  }
}

export function collectFields(
  operation: OperationPlan,
  scope: SelectionScope,
  type: ObjectType,
  variables: ValueMap,
  requireKnownFields = false,
  deferred?: DeferredSelection[],
  incremental = deferred !== undefined,
  inspection?: SelectionIndex,
  prepareSiblings = false,
): readonly FieldPlan[] {
  let immediate = inspection?.fields.partition ? scope : undefined;
  inspection?.charge(scope.sets.length);
  if (scope instanceof RecipeScope) {
    if (!incremental && !requireKnownFields) {
      inspection?.charge(scope.groups.length);
      const prepared = scope.fields(type);
      if (prepared) return prepared;
      if (!inspection && scope.conditional && type === operation.rootType) {
        return scope.conditional.filter(
          field => !field.node.directives.length || allows(field.node.directives, variables),
        );
      }
    }
    scope = {
      sets: scope.sets,
      coordinate: scope.coordinate,
      concrete: recipeCompiledScope(operation, scope),
    };
  }
  const bindings = operation.bindings;
  const local = scope instanceof RequestScope ? scope : undefined;
  if (!bindings && scope.sets.length === 1) {
    const concrete = local ? local.compiled : scope.concrete;
    const scheduled = concrete?.get(type);
    if (scheduled instanceof DirectSchedule) return scheduled.fields;
  }
  const entries = bindings && entriesFor(bindings, scope);
  const fields: FieldPlan[] = [];
  let indexes: Map<string, number> | undefined;
  let duplicates: Map<number, FieldPlan[]> | undefined;
  let visited: Set<string> | undefined;
  let visitedDefers: Set<Directive> | undefined;
  let pending: { set: SelectionSet; variables: ValueMap; index: number }[] | undefined;
  const shapes = fieldShapes(operation.schema, type);
  for (let entry = 0; entry < scope.sets.length; entry++) {
    let set = scope.sets[entry];
    let currentVariables = entries?.[entry].variables ?? variables;
    let nodes = set.selections;
    inspection?.charge(nodes.length);
    let index = 0;
    if (bindings) {
      visited = undefined;
      visitedDefers = undefined;
    }
    for (;;) {
      if (index === nodes.length) {
        const parent = pending?.pop();
        if (!parent) break;
        ({ set, variables: currentVariables, index } = parent);
        nodes = set.selections;
        continue;
      }
      const node = nodes[index++];
      if (node.kind === Kind.Field) {
        if (
          !prepareSiblings &&
          node.directives.length &&
          !allows(node.directives, currentVariables, inspection)
        ) {
          continue;
        }

        const definition = getField(operation.schema, type, node.name);
        if (!definition) {
          if (requireKnownFields) {
            throw requestProblem(
              'Undefined subscription root field "' + type.name + '.' + node.name + '".',
            );
          }
          continue;
        }
        const field = fieldPlan(
          operation,
          type,
          node,
          definition,
          shapes,
          bindings && currentVariables,
        );
        bindings?.fields.set(field, currentVariables);
        const key = field.responseKey;
        let slot = 0;
        if (indexes) slot = indexes.get(key) ?? fields.length;
        else {
          while (slot < fields.length && fields[slot].responseKey !== key) slot++;
          if (slot === fields.length && slot === 8) {
            indexes = new Map();
            for (let i = 0; i < fields.length; i++) indexes.set(fields[i].responseKey, i);
          }
        }
        if (slot === fields.length) {
          indexes?.set(key, slot);
          fields.push(field);
        } else {
          duplicates ??= new Map();
          const group = duplicates.get(slot);
          if (group) group.push(field);
          else duplicates.set(slot, [fields[slot], field]);
        }
        continue;
      }
      if (node.directives.length && !allows(node.directives, currentVariables, inspection)) {
        continue;
      }

      const fragment =
        node.kind === Kind.FragmentSpread ? operation.fragments.get(node.name) : undefined;
      if (node.kind === Kind.FragmentSpread && (!fragment || visited?.has(node.name))) continue;

      const target = node.kind === Kind.InlineFragment ? node : fragment!;
      if (!appliesTo(operation.schema, type, target.typeCondition)) continue;

      const defer =
        (deferred || immediate) && node.directives.find(directive => directive.name === 'defer');
      if (defer) inspection?.charge(defer.arguments.length);
      const active =
        defer &&
        literal(defer.arguments.find(arg => arg.name === 'if')?.value, currentVariables) !== false;
      if (active) immediate = undefined;
      const staged = deferred && active;
      if (staged && visitedDefers?.has(defer)) continue;

      const nextVariables =
        bindings && node.kind === Kind.FragmentSpread
          ? inspection
            ? inspection.directiveVariables(bindings, node, fragment!, currentVariables)
            : fragmentVariables(operation, node, fragment!, currentVariables)
          : currentVariables;
      if (staged) {
        (visitedDefers ??= new Set()).add(defer);
        const label = defer.arguments.find(arg => arg.name === 'label')?.value;
        deferred.push({
          scope: bindings
            ? boundScope(
                bindings,
                [{ set: target.selectionSet, variables: nextVariables }],
                scope.coordinate,
              )
            : scopeFor(operation.scopes, [target.selectionSet]),
          label: label?.kind === Kind.String ? label.value : undefined,
        });
      } else {
        if (node.kind === Kind.FragmentSpread) (visited ??= new Set()).add(node.name);
        (pending ??= []).push({ set, variables: currentVariables, index });
        set = target.selectionSet;
        nodes = set.selections;
        inspection?.charge(nodes.length);
        currentVariables = nextVariables;
        index = 0;
      }
    }
  }

  if (duplicates) {
    for (const [slot, group] of duplicates) {
      fields[slot] = mergeFields(operation, group, incremental || !!immediate);
    }
  }
  if (immediate) inspection!.fields.storePartition(immediate, type, { fields, deferred: [] });
  return fields;
}

function mergeFields(
  operation: OperationPlan,
  fields: readonly FieldPlan[],
  incremental: boolean,
): FieldPlan {
  const first = fields[0];
  const mergedNodes = fields.map(field => field.node);
  const merged = {
    ...first,
    mergedNodes,
    children: first.children
      ? operation.bindings
        ? boundScope(
            operation.bindings,
            fields.flatMap(field =>
              field.children ? entriesFor(operation.bindings!, field.children) : [],
            ),
            first.coordinate,
          )
        : scopeFor(
            operation.scopes,
            mergedNodes.flatMap(node => (node.selectionSet ? [node.selectionSet] : [])),
          )
      : undefined,
    ...(incremental && { streamSuppressed: true }),
  };
  if (operation.bindings) {
    operation.bindings.fields.set(
      merged,
      scopedVariables(operation, first, operation.bindings.variables),
    );
  }
  return merged;
}

export function directScopeFields(
  operation: OperationPlan,
  scope: SelectionScope,
  type: ObjectType,
): readonly FieldPlan[] | undefined {
  if (operation.bindings || scope.sets.length !== 1) return;

  const set = scope.sets[0];
  for (const node of set.selections) {
    if (node.kind !== Kind.Field || node.directives.length) return;
  }

  if (scope instanceof RecipeScope) {
    const prepared = scope.fields(type);
    if (prepared) return prepared.length === set.selections.length ? prepared : undefined;
  }
  const concrete =
    scope instanceof RecipeScope ? recipeCompiledScope(operation, scope) : scope.concrete;
  const scheduled = concrete.get(type);
  if (scheduled instanceof DirectSchedule) return scheduled.fields;

  const fields = collectFields(operation, scope, type, EMPTY_VALUES);
  if (fields.length !== set.selections.length) return;
  concrete.set(type, new DirectSchedule(set, fields));
  return fields;
}

export function rootFieldSchedule(operation: OperationPlan): FieldPlan | undefined {
  if (operation.bindings) return;

  const set = operation.operation.selectionSet;
  const nodes = set.selections;
  const node = nodes[0];
  if (nodes.length !== 1 || node?.kind !== Kind.Field || node.directives.length) return;

  const scope = operation.root;
  const type = operation.rootType;
  if (scope instanceof RecipeScope) return scope.fields(type)?.[0];

  const concrete = scope.concrete;
  const scheduled = concrete.get(type);
  if (scheduled instanceof DirectSchedule) return scheduled.fields[0];

  const definition = getField(operation.schema, type, node.name);
  if (!definition) return;

  const field = fieldPlan(operation, type, node, definition);
  concrete.set(type, new DirectSchedule(set, [field]));
  return field;
}

export function collectIncrementalFields(
  operation: OperationPlan,
  scope: SelectionScope,
  type: ObjectType,
  variables: Readonly<Record<string, unknown>>,
): IncrementalSelection {
  const deferred: DeferredSelection[] = [];
  const fields = collectFields(operation, scope, type, variables, false, deferred);
  if (deferred.length === 0) return { fields, deferred };

  const keys = new Set(fields.map(field => field.responseKey));
  const remaining: DeferredSelection[] = [];
  for (const selection of deferred) {
    const group = collectFields(operation, selection.scope, type, variables);
    if (!group.length) continue;
    for (const { responseKey: key } of group) {
      if (keys.has(key)) {
        return {
          fields: collectFields(operation, scope, type, variables, false, undefined, true),
          deferred: [],
        };
      }
      keys.add(key);
    }
    remaining.push(selection);
  }

  return { fields, deferred: remaining };
}

interface ScopedSet {
  readonly set: SelectionSet;
  readonly variables: ValueMap;
}

/** Request variables and input bindings for fragment scopes and their fields. */
export interface FragmentBindings {
  readonly variables: ValueMap;
  readonly inputs: InputPlan;
  scopes: WeakMap<SelectionScope, readonly ScopedSet[]>;
  fields: WeakMap<FieldPlan, ValueMap>;
  prepared?: WeakMap<FragmentSpread, WeakMap<ValueMap, ValueMap>>;
  shared?: WeakMap<Fragment, SharedBinding>;
}

interface SharedBinding {
  readonly locals: ValueMap;
  scope?: ValueMap;
  branches?: Map<string, Map<unknown, SharedBinding>>;
}

const negativeZero = Symbol();

function sharedBinding(
  shared: WeakMap<Fragment, SharedBinding>,
  fragment: Fragment,
  locals: ValueMap,
): SharedBinding {
  const root = shared.get(fragment);
  if (!root) {
    const binding = { locals };
    shared.set(fragment, binding);
    return binding;
  }

  // NOTE(@kitten): Branch only on differing slots. Each child already matches through this slot.
  let binding: SharedBinding = root;
  for (const { name } of fragment.variables) {
    const value = locals[name];
    if (Object.is(value, binding.locals[name])) continue;

    const branches = (binding.branches ??= new Map<string, Map<unknown, SharedBinding>>());
    let children = branches.get(name);
    if (!children) branches.set(name, (children = new Map()));

    const key = Object.is(value, -0) ? negativeZero : value;
    const child = children.get(key);
    if (!child) {
      children.set(key, (binding = { locals }));
      break;
    }
    binding = child;
  }
  return binding;
}

export class FragmentArgumentError {
  constructor(readonly error: ErrorRecord) {}
}

export function bindFragmentArguments(
  operation: OperationPlan,
  variables: ValueMap,
  inputs: InputPlan,
): OperationPlan {
  return {
    ...operation,
    bindings: {
      variables,
      inputs,
      scopes: new WeakMap(),
      fields: new WeakMap(),
    },
  };
}

export function scopedVariables(
  operation: OperationPlan,
  field: FieldPlan,
  fallback: ValueMap,
): ValueMap {
  return operation.bindings?.fields.get(field) ?? fallback;
}

export function setScope(
  operation: OperationPlan,
  scope: SelectionScope,
  index: number,
): SelectionScope {
  return operation.bindings
    ? boundScope(
        operation.bindings,
        [entriesFor(operation.bindings, scope)[index]],
        scope.coordinate,
      )
    : scopeFor(operation.scopes, [scope.sets[index]]);
}

function entriesFor(bindings: FragmentBindings, scope: SelectionScope): readonly ScopedSet[] {
  return (
    bindings.scopes.get(scope) ?? scope.sets.map(set => ({ set, variables: bindings.variables }))
  );
}

function boundScope(
  bindings: FragmentBindings,
  entries: readonly ScopedSet[],
  coordinate?: string,
): SelectionScope {
  const scope = { sets: entries.map(entry => entry.set), concrete: new WeakMap(), coordinate };
  bindings.scopes.set(scope, entries);
  return scope;
}

function fragmentVariables(
  operation: OperationPlan,
  spread: FragmentSpread,
  fragment: Fragment,
  caller: ValueMap,
): ValueMap {
  const bindings = operation.bindings!;
  if (!fragment.variables.length) return bindings.variables;

  let prepared = bindings.prepared?.get(spread);
  const reused = prepared?.get(caller);
  if (reused) return reused;

  const plan = bindings.inputs.arguments(operation.schema, spread, fragment.variables);
  const result = plan.coerce(caller);
  if (!result.ok) throw new FragmentArgumentError(result.error);

  const shared = bindings.shared && sharedBinding(bindings.shared, fragment, result.value);
  const values =
    shared?.scope ??
    bindings.inputs.fragmentScope(
      fragment.variables,
      bindings.variables,
      shared?.locals ?? result.value,
    );
  if (shared) shared.scope = values;
  if (bindings.prepared) {
    if (!prepared) bindings.prepared.set(spread, (prepared = new WeakMap()));
    prepared.set(caller, values);
  }
  return values;
}
