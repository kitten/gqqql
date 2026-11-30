// @ref LLP 0009#field-plans
import {
  Kind, requiresFragmentArguments, type Directive, type Field, type Fragment, type FragmentSpread,
  type Operation, type SelectionSet, type Value,
} from '@gqqql/ast';
import {
  getField, rootType, schemaProfile, unwrapType, type Field as SchemaField, type NamedType, type Object as ObjectType, type Schema,
} from '@gqqql/schema';
import { compileArgumentCoercion, type ArgumentCoercionPlan, type ScalarHooks, type ValueMap } from '@gqqql/values';
import type { ErrorRecord } from '@gqqql/errors';
import type { ValidationDocument } from '@gqqql/validation';

export interface RequestProblem {
  readonly kind: 'execution-request';
  readonly message: string;
}

export function requestProblem(message: string): RequestProblem {
  return { kind: 'execution-request', message };
}

export function isRequestProblem(error: unknown): error is RequestProblem {
  return typeof error === 'object' && error !== null && 'kind' in error && error.kind === 'execution-request';
}

export function getOperation(document: ValidationDocument, operationName?: string | null): Operation {
  let operation: Operation | undefined;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation) continue;
    if (operationName != null) {
      if (definition.name === operationName) return definition;
    } else {
      if (operation) throw requestProblem('An operation name is required for a document with multiple operations.');
      operation = definition;
    }
  }
  if (operation) return operation;
  throw requestProblem(operationName == null ? 'The document has no operation.' : 'Unknown operation ' + operationName + '.');
}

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
  readonly streamSuppressed?: boolean;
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

interface ScopeIndex {
  readonly rest: WeakMap<SelectionSet, ScopeIndex>;
  scope?: SelectionScope;
}

export interface SelectionScope {
  readonly sets: readonly SelectionSet[];
  readonly coordinate?: string;
  readonly concrete: WeakMap<ObjectType, WeakMap<SelectionSet, readonly CompiledSelection[]>>;
}

export interface OperationPlan {
  readonly schema: Schema;
  readonly document: ValidationDocument;
  readonly operation: Operation;
  readonly rootType: ObjectType;
  readonly root: SelectionScope;
  readonly fragments: ReadonlyMap<string, Fragment>;
  readonly scopes: ScopeIndex;
  readonly hasFragmentArguments?: boolean;
  readonly bindings?: FragmentBindings;
}

const plans = new WeakMap<Schema, WeakMap<ValidationDocument, WeakMap<Operation, OperationPlan>>>();

function scopeFor(index: ScopeIndex, sets: readonly SelectionSet[]): SelectionScope {
  for (const set of sets) {
    let next = index.rest.get(set);
    if (!next) index.rest.set(set, next = { rest: new WeakMap() });
    index = next;
  }
  return index.scope ??= { sets, concrete: new WeakMap() };
}

export function plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan {
  return planOperation(schema, document, getOperation(document, operationName));
}

export function planOperation(schema: Schema, document: ValidationDocument, operation: Operation): OperationPlan {
  let documents = plans.get(schema);
  if (!documents) plans.set(schema, documents = new WeakMap());
  let operations = documents.get(document);
  if (!operations) documents.set(document, operations = new WeakMap());
  const existing = operations.get(operation);
  if (existing) return existing;

  const profile = schemaProfile(schema);
  const hasFragmentArguments = requiresFragmentArguments(document);
  if (hasFragmentArguments && profile?.fragmentArguments !== true) {
    throw requestProblem('Fragment arguments are disabled.');
  }
  const root = rootType(schema, operation.operation);
  if (!root) throw requestProblem('The schema has no ' + operation.operation + ' root.');
  const fragments = new Map<string, Fragment>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment && !fragments.has(definition.name)) fragments.set(definition.name, definition);
  }
  const scopes = { rest: new WeakMap<SelectionSet, ScopeIndex>() };
  const result: OperationPlan = { schema, document, operation, rootType: root, root: scopeFor(scopes, [operation.selectionSet]), fragments, scopes, hasFragmentArguments };
  operations.set(operation, result);
  return result;
}

function fieldPlan(operation: OperationPlan, type: ObjectType, node: Field, definition: SchemaField): FieldPlan {
  return {
    name: node.name, responseKey: node.alias ?? node.name, definition, parentType: type,
    namedReturnType: operation.schema.types.get(unwrapType(definition.type)),
    coordinate: node.name.startsWith('__') ? undefined : type.name + '.' + node.name,
    nullable: definition.type.kind !== Kind.NonNullType,
    node, children: node.selectionSet ? scopeFor(operation.scopes, [node.selectionSet]) : undefined,
  };
}

function appliesTo(schema: Schema, type: ObjectType, condition: string | null): boolean {
  return condition === null || condition === type.name || schema.possibleTypes.get(condition)?.includes(type) === true;
}

export function selections(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, set: SelectionSet,
): readonly CompiledSelection[] {
  let sets = scope.concrete.get(type);
  if (!sets) scope.concrete.set(type, sets = new WeakMap());
  const previous = sets.get(set);
  if (previous) return previous;
  const list: CompiledSelection[] = [];
  for (const node of set.selections) {
    if (node.kind === Kind.Field) {
      const definition = getField(operation.schema, type, node.name);
      if (!definition) {
        list.push({ unknownField: true, directives: node.directives });
        continue;
      }
      list.push({ field: fieldPlan(operation, type, node, definition), directives: node.directives });
    } else if (node.kind === Kind.InlineFragment) {
      if (appliesTo(operation.schema, type, node.typeCondition)) {
        list.push({ directives: node.directives, branch: {
          set: node.selectionSet, condition: node.typeCondition, fragment: undefined,
        } });
      }
    } else {
      const fragment = operation.fragments.get(node.name);
      if (fragment && appliesTo(operation.schema, type, fragment.typeCondition)) {
        list.push({ directives: node.directives, branch: {
          set: fragment.selectionSet, condition: fragment.typeCondition, fragment: node.name,
        } });
      }
    }
  }
  sets.set(set, list);
  return list;
}

export function literal(value: Value | undefined, variables: Readonly<Record<string, unknown>>): unknown {
  if (!value) return undefined;
  return value.kind === Kind.Variable ? (Object.hasOwn(variables, value.name) ? variables[value.name] : undefined) :
    value.kind === Kind.Boolean || value.kind === Kind.String ? value.value : undefined;
}

function allows(directives: readonly Directive[], variables: Readonly<Record<string, unknown>>): boolean {
  for (const directive of directives) {
    if (directive.name !== 'skip' && directive.name !== 'include') continue;
    const value = literal(directive.arguments.find(arg => arg.name === 'if')?.value, variables);
    if (directive.name === 'skip' ? value === true : value !== true) return false;
  }
  return true;
}

export interface DeferredSelection {
  readonly scope: SelectionScope;
  readonly label: string | undefined;
}

interface IncrementalSelection {
  readonly fields: readonly FieldPlan[];
  readonly deferred: readonly DeferredSelection[];
}

function collect(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
  requireKnownFields = false,
  deferred?: DeferredSelection[],
): Map<string, FieldPlan[]> {
  if (operation.bindings) return collectScoped(operation, scope, type, requireKnownFields, deferred);
  const groups = new Map<string, FieldPlan[]>();
  const visited = new Set<string>();
  const visitedDefers = deferred && new Set<Directive>();
  const pending = scope.sets.map(set => ({ selected: selections(operation, scope, type, set), index: 0 })).reverse();
  while (pending.length) {
    const current = pending[pending.length - 1];
    if (current.index === current.selected.length) { pending.pop(); continue; }
    const item = current.selected[current.index++];
    if (!allows(item.directives, variables)) continue;
    if ('field' in item) {
      const match = groups.get(item.field.responseKey);
      if (match) match.push(item.field);
      else groups.set(item.field.responseKey, [item.field]);
    } else if ('unknownField' in item) {
      if (requireKnownFields) throw requestProblem('A subscription root field is not defined by its schema.');
    } else {
      const { set, fragment } = item.branch;
      if (fragment !== undefined && visited.has(fragment)) continue;
      const defer = deferred && item.directives.find(directive => directive.name === 'defer');
      if (defer && literal(defer.arguments.find(arg => arg.name === 'if')?.value, variables) !== false) {
        if (visitedDefers!.has(defer)) continue;
        visitedDefers!.add(defer);
        const label = defer.arguments.find(arg => arg.name === 'label')?.value;
        deferred!.push({
          scope: scopeFor(operation.scopes, [set]),
          label: label?.kind === Kind.String ? label.value : undefined,
        });
        continue;
      }
      if (fragment !== undefined) visited.add(fragment);
      pending.push({ selected: selections(operation, scope, type, set), index: 0 });
    }
  }

  return groups;
}

function mergeGroups(
  operation: OperationPlan, groups: Map<string, FieldPlan[]>, incremental = false,
): readonly FieldPlan[] {
  return Array.from(groups.values(), fields => {
    const first = fields[0];
    if (fields.length === 1) return first;
    const mergedNodes = fields.map(field => field.node);
    const children = first.children ? mergedNodes.flatMap(node => node.selectionSet ? [node.selectionSet] : []) : undefined;
    const merged = {
      ...first,
      mergedNodes,
      children: children ? (operation.bindings ? boundScope(operation.bindings, fields.flatMap(field =>
        field.children ? entriesFor(operation.bindings!, field.children) : []), first.coordinate) :
        scopeFor(operation.scopes, children)) : undefined,
      ...(incremental && { streamSuppressed: true }),
    };
    if (operation.bindings) {
      operation.bindings.fields.set(merged, scopedVariables(operation, first, operation.bindings.variables));
    }
    return merged;
  });
}

const rootSchedules = new WeakMap<OperationPlan, FieldPlan | null>();
const wideRootSchedules = new WeakMap<OperationPlan, readonly FieldPlan[] | null>();
const seenWideRoots = new WeakSet<OperationPlan>();

export function wideRootSchedule(operation: OperationPlan): readonly FieldPlan[] | undefined {
  const set = operation.operation.selectionSet;
  if (set.selections.length < 16 || operation.bindings) return undefined;
  const cached = wideRootSchedules.get(operation);
  if (cached !== undefined) return cached ?? undefined;
  if (!seenWideRoots.has(operation)) {
    seenWideRoots.add(operation);
    return undefined;
  }
  wideRootSchedules.set(operation, null);
  const keys = new Set<string>();
  const fields: FieldPlan[] = [];
  for (const item of selections(operation, operation.root, operation.rootType, set)) {
    if (!('field' in item) || item.directives.length !== 0 || keys.has(item.field.responseKey)) return undefined;
    keys.add(item.field.responseKey);
    fields.push(item.field);
  }
  if (fields.length !== set.selections.length) return undefined;
  wideRootSchedules.set(operation, fields);
  return fields;
}

export function rootFieldSchedule(operation: OperationPlan): FieldPlan | undefined {
  if (operation.bindings) return undefined;
  const cached = rootSchedules.get(operation);
  if (cached !== undefined) return cached ?? undefined;
  const set = operation.operation.selectionSet;
  const node = set.selections[0];
  let field: FieldPlan | null = null;
  if (set.selections.length === 1 && node?.kind === Kind.Field && node.directives.length === 0) {
    const selected = selections(operation, operation.root, operation.rootType, set)[0];
    if ('field' in selected) field = selected.field;
  }
  rootSchedules.set(operation, field);
  return field ?? undefined;
}

export function directScopeFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType,
): readonly FieldPlan[] | undefined {
  if (operation.bindings || scope.sets.length !== 1) return;
  const set = scope.sets[0];
  if (set.selections.some(item => item.kind !== Kind.Field || item.directives.length !== 0)) return;
  const keys = new Set<string>();
  const fields: FieldPlan[] = [];
  for (const item of selections(operation, scope, type, set)) {
    if (!('field' in item) || keys.has(item.field.responseKey)) return;
    keys.add(item.field.responseKey);
    fields.push(item.field);
  }
  if (fields.length === set.selections.length) return fields;
}

export function collectFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
  requireKnownFields = false,
): readonly FieldPlan[] {
  return mergeGroups(operation, collect(operation, scope, type, variables, requireKnownFields));
}

const inlineOverlaps = new WeakMap<SelectionScope, WeakMap<ObjectType, IncrementalSelection>>();

export function collectIncrementalFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
): IncrementalSelection {
  const inline = inlineOverlaps.get(scope)?.get(type);
  if (inline) return inline;
  const deferred: DeferredSelection[] = [];
  const groups = collect(operation, scope, type, variables, false, deferred);
  if (deferred.length === 0) return { fields: mergeGroups(operation, groups, true), deferred };
  const keys = deferred.length > 1 ? new Set(groups.keys()) : undefined;
  const remaining: DeferredSelection[] = [];
  for (const selection of deferred) {
    const group = collect(operation, selection.scope, type, variables);
    if (!group.size) continue;
    for (const key of group.keys()) {
      if (keys ? keys.has(key) : groups.has(key)) {
        const selection = { fields: mergeGroups(operation, collect(operation, scope, type, variables), true), deferred: [] };
        if (!operation.bindings && operation.operation.variables.length === 0) {
          let types = inlineOverlaps.get(scope);
          if (!types) inlineOverlaps.set(scope, types = new WeakMap());
          types.set(type, selection);
        }
        return selection;
      }
      keys?.add(key);
    }
    remaining.push(selection);
  }
  return { fields: mergeGroups(operation, groups, true), deferred: remaining };
}


interface ScopedSet {
  readonly set: SelectionSet;
  readonly variables: ValueMap;
}

interface FragmentBindings {
  readonly variables: ValueMap;
  readonly scalars: ReadonlyMap<string, ScalarHooks>;
  readonly scopes: WeakMap<SelectionScope, readonly ScopedSet[]>;
  readonly fields: WeakMap<FieldPlan, ValueMap>;
  readonly spreads: WeakMap<FragmentSpread, ArgumentCoercionPlan>;
}

export class FragmentArgumentError {
  constructor(readonly error: ErrorRecord) {}
}

export function bindFragmentArguments(
  operation: OperationPlan, variables: ValueMap, scalars: ReadonlyMap<string, ScalarHooks>,
): OperationPlan {
  return {
    ...operation,
    bindings: { variables, scalars, scopes: new WeakMap(), fields: new WeakMap(), spreads: new WeakMap() },
  };
}

export function scopedVariables(operation: OperationPlan, field: FieldPlan, fallback: ValueMap): ValueMap {
  return operation.bindings?.fields.get(field) ?? fallback;
}

function entriesFor(bindings: FragmentBindings, scope: SelectionScope): readonly ScopedSet[] {
  return bindings.scopes.get(scope) ?? scope.sets.map(set => ({ set, variables: bindings.variables }));
}

function boundScope(
  bindings: FragmentBindings, entries: readonly ScopedSet[], coordinate?: string,
): SelectionScope {
  const scope = { sets: entries.map(entry => entry.set), concrete: new WeakMap(), coordinate };
  bindings.scopes.set(scope, entries);
  return scope;
}

function fragmentVariables(
  operation: OperationPlan, spread: FragmentSpread, fragment: Fragment, caller: ValueMap,
): ValueMap {
  const bindings = operation.bindings!;
  if (!fragment.variables.length) return bindings.variables;
  let plan = bindings.spreads.get(spread);
  if (!plan) {
    plan = compileArgumentCoercion(operation.schema, fragment.variables, spread.arguments, { scalars: bindings.scalars });
    bindings.spreads.set(spread, plan);
  }
  const result = plan.coerce(caller);
  if (!result.ok) throw new FragmentArgumentError(result.error);
  const values = Object.assign(Object.create(null), bindings.variables);
  for (const { name } of fragment.variables) {
    if (Object.hasOwn(result.value, name)) values[name] = result.value[name];
    else delete values[name];
  }
  return Object.freeze(values);
}

function collectScoped(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, requireKnownFields: boolean,
  deferred?: DeferredSelection[],
): Map<string, FieldPlan[]> {
  const bindings = operation.bindings!;
  const groups = new Map<string, FieldPlan[]>();
  for (const entry of entriesFor(bindings, scope)) {
    const visited = new Set<string>();
    const visitedDefers = deferred && new Set<Directive>();
    const pending = [{ ...entry, index: 0 }];
    while (pending.length) {
      const current = pending[pending.length - 1];
      if (current.index === current.set.selections.length) { pending.pop(); continue; }
      const node = current.set.selections[current.index++];
      if (!allows(node.directives, current.variables)) continue;
      if (node.kind === Kind.Field) {
        const definition = getField(operation.schema, type, node.name);
        if (!definition) {
          if (requireKnownFields) throw requestProblem('A subscription root field is not defined by its schema.');
          continue;
        }
        const field = fieldPlan(operation, type, node, definition);
        const scoped = node.selectionSet ? { ...field, children: boundScope(bindings, [
          { set: node.selectionSet, variables: current.variables },
        ], field.coordinate) } : field;
        bindings.fields.set(scoped, current.variables);
        const match = groups.get(scoped.responseKey);
        if (match) match.push(scoped);
        else groups.set(scoped.responseKey, [scoped]);
        continue;
      }

      const fragment = node.kind === Kind.FragmentSpread ? operation.fragments.get(node.name) : undefined;
      if (node.kind === Kind.FragmentSpread && (!fragment || visited.has(node.name))) continue;
      const target = node.kind === Kind.InlineFragment ? node : fragment!;
      if (!appliesTo(operation.schema, type, target.typeCondition)) continue;

      const defer = deferred && node.directives.find(directive => directive.name === 'defer');
      const staged = defer && literal(defer.arguments.find(arg => arg.name === 'if')?.value, current.variables) !== false;
      if (staged && visitedDefers!.has(defer)) continue;
      const variables = node.kind === Kind.FragmentSpread
        ? fragmentVariables(operation, node, fragment!, current.variables) : current.variables;
      const entry = { set: target.selectionSet, variables };
      if (staged) {
        visitedDefers!.add(defer);
        const label = defer.arguments.find(arg => arg.name === 'label')?.value;
        deferred!.push({
          scope: boundScope(bindings, [entry], scope.coordinate),
          label: label?.kind === Kind.String ? label.value : undefined,
        });
      } else {
        if (node.kind === Kind.FragmentSpread) visited.add(node.name);
        pending.push({ ...entry, index: 0 });
      }
    }
  }
  return groups;
}
