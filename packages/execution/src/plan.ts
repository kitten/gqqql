// @ref LLP 0009#field-plans
import {
  Kind, requiresFragmentArguments, type Directive, type Field, type Fragment, type FragmentSpread,
  type Operation, type SelectionSet, type Value,
} from '@gqqql/ast';
import {
  getField, rootType, schemaProfile, unwrapType, type Field as SchemaField, type NamedType, type Object as ObjectType, type Schema,
} from '@gqqql/schema/internal';
import { compileArgumentCoercion, type ArgumentCoercionPlan, type ScalarHooks, type ValueMap } from '@gqqql/values';
import type { ErrorRecord } from '@gqqql/errors';
import type { ValidationDocument } from '@gqqql/validation';
import { fieldRecord, recipeCompiledScope, RecipeScope, recipeKey, type RecipeScopeIndex } from './operation-recipe';
import { RequestScope, RequestScopeIndex } from './request-scope';
import { fieldShape, fieldShapes } from './request-field';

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

export interface ScopeIndex {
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

function scopeFor(index: ScopeIndex, sets: readonly SelectionSet[]): SelectionScope {
  const recipe = (index as RecipeScopeIndex)[recipeKey];
  if (recipe) {
    const baked = recipe.read(sets);
    if (baked) return baked;
  }
  const local = index instanceof RequestScopeIndex ? index : undefined;
  if (local && sets.length === 1) {
    const set = sets[0];
    let scope = local.singles.get(set);
    if (!scope) local.singles.set(set, scope = local.make(sets));
    return scope;
  }
  for (const set of sets) {
    let next = index.rest.get(set);
    if (!next) index.rest.set(set, next = { rest: new WeakMap() });
    index = next;
  }
  return index.scope ??= local ? local.make(sets) : { sets, concrete: new WeakMap() };
}

export function plan(schema: Schema, document: ValidationDocument, operationName?: string | null): OperationPlan {
  return planOperation(schema, document, getOperation(document, operationName));
}

export function planOperation(
  schema: Schema, document: ValidationDocument, operation: Operation, validated = false, indexed = false,
): OperationPlan {
  const profile = schemaProfile(schema);
  const hasFragmentArguments = (!validated || profile?.fragmentArguments === true) && requiresFragmentArguments(document);
  if (hasFragmentArguments && profile?.fragmentArguments !== true) {
    throw requestProblem('Fragment arguments are disabled.');
  }
  const root = rootType(schema, operation.operation);
  if (!root) throw requestProblem('The schema has no ' + operation.operation + ' root.');
  const fragments = new Map<string, Fragment>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment && !fragments.has(definition.name)) fragments.set(definition.name, definition);
  }
  const scopes = indexed && !hasFragmentArguments && operation.operation === 'query' ? new RequestScopeIndex() :
    { rest: new WeakMap<SelectionSet, ScopeIndex>() };
  const rootScope = scopes instanceof RequestScopeIndex
    ? { sets: [operation.selectionSet], concrete: new WeakMap() }
    : scopeFor(scopes, [operation.selectionSet]);
  return { schema, document, operation, rootType: root, root: rootScope, fragments, scopes, hasFragmentArguments };
}

function fieldPlan(
  operation: OperationPlan, type: ObjectType, node: Field, definition: SchemaField,
  shapes?: ReturnType<typeof fieldShapes>,
): FieldPlan {
  const shape = shapes && fieldShape(shapes, operation.schema, type, definition);
  const child = node.selectionSet ? scopeFor(operation.scopes, [node.selectionSet]) : undefined;
  return shape
    ? fieldRecord(node.name, node.alias ?? node.name, definition, type, shape.namedReturnType,
      shape.coordinate, shape.nullable, node, child)
    : fieldRecord(node.name, node.alias ?? node.name, definition, type, operation.schema.types.get(unwrapType(definition.type)),
      node.name.startsWith('__') ? undefined : type.name + '.' + node.name, definition.type.kind !== Kind.NonNullType,
      node, child);
}

export function appliesTo(schema: Schema, type: ObjectType, condition: string | null): boolean {
  return condition === null || condition === type.name || schema.possibleTypes.get(condition)?.includes(type) === true;
}

function selections(
  operation: OperationPlan, concrete: SelectionScope['concrete'], type: ObjectType, set: SelectionSet,
): readonly CompiledSelection[] {
  let sets = concrete.get(type);
  if (!sets) concrete.set(type, sets = new WeakMap());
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
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: ValueMap,
  requireKnownFields = false,
  deferred?: DeferredSelection[],
  incremental = deferred !== undefined,
): readonly FieldPlan[] {
  if (scope instanceof RecipeScope) {
    if (!incremental && !requireKnownFields) {
      const prepared = scope.fields(type);
      if (prepared) return prepared;
    }
    scope = { sets: scope.sets, concrete: recipeCompiledScope(operation, scope) };
  }
  const bindings = operation.bindings;
  const entries = bindings && entriesFor(bindings, scope);
  const fields: FieldPlan[] = [];
  let indexes: Map<string, number> | undefined;
  let duplicates: Map<number, FieldPlan[]> | undefined;
  let visited: Set<string> | undefined;
  let visitedDefers: Set<Directive> | undefined;
  let pending: { set: SelectionSet; variables: ValueMap; index: number; compiledIndex: number }[] | undefined;
  const local = scope instanceof RequestScope ? scope : undefined;
  const concrete = bindings ? undefined : (local ? local.compiled : scope.concrete)?.get(type);
  const shapes = local ? fieldShapes(operation.schema, type) : undefined;
  for (let entry = 0; entry < scope.sets.length; entry++) {
    let set = scope.sets[entry];
    let currentVariables = entries?.[entry].variables ?? variables;
    let nodes = set.selections;
    let compiled = concrete?.get(set);
    let index = 0;
    let compiledIndex = 0;
    if (bindings) {
      visited = undefined;
      visitedDefers = undefined;
    }
    for (;;) {
      if (index === nodes.length) {
        const parent = pending?.pop();
        if (!parent) break;
        ({ set, variables: currentVariables, index, compiledIndex } = parent);
        nodes = set.selections;
        compiled = concrete?.get(set);
        continue;
      }
      const node = nodes[index++];
      if (node.kind === Kind.Field) {
        let cached: CompiledSelection | undefined;
        if (compiled) {
          // NOTE(@kitten): The compiled cursor advances once for each raw field, including skipped fields.
          do { cached = compiled[compiledIndex++]; } while (cached && 'branch' in cached);
        }
        if (node.directives.length && !allows(node.directives, currentVariables)) continue;
        let field: FieldPlan | undefined;
        if (cached) {
          if ('field' in cached) field = cached.field;
        } else {
          const definition = getField(operation.schema, type, node.name);
          if (definition) field = fieldPlan(operation, type, node, definition, shapes);
        }
        if (!field) {
          if (requireKnownFields) throw requestProblem('A subscription root field is not defined by its schema.');
          continue;
        }
        if (bindings) {
          if (node.selectionSet) field = { ...field, children: boundScope(bindings, [
            { set: node.selectionSet, variables: currentVariables },
          ], field.coordinate) };
          bindings.fields.set(field, currentVariables);
        }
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
      if (node.directives.length && !allows(node.directives, currentVariables)) continue;
      const fragment = node.kind === Kind.FragmentSpread ? operation.fragments.get(node.name) : undefined;
      if (node.kind === Kind.FragmentSpread && (!fragment || visited?.has(node.name))) continue;
      const target = node.kind === Kind.InlineFragment ? node : fragment!;
      if (!appliesTo(operation.schema, type, target.typeCondition)) continue;
      const defer = deferred && node.directives.find(directive => directive.name === 'defer');
      const staged = defer && literal(defer.arguments.find(arg => arg.name === 'if')?.value, currentVariables) !== false;
      if (staged && visitedDefers?.has(defer)) continue;
      const nextVariables = bindings && node.kind === Kind.FragmentSpread
        ? fragmentVariables(operation, node, fragment!, currentVariables) : currentVariables;
      if (staged) {
        (visitedDefers ??= new Set()).add(defer);
        const label = defer.arguments.find(arg => arg.name === 'label')?.value;
        deferred.push({
          scope: bindings ? boundScope(bindings, [{ set: target.selectionSet, variables: nextVariables }], scope.coordinate) :
            scopeFor(operation.scopes, [target.selectionSet]),
          label: label?.kind === Kind.String ? label.value : undefined,
        });
      } else {
        if (node.kind === Kind.FragmentSpread) (visited ??= new Set()).add(node.name);
        (pending ??= []).push({ set, variables: currentVariables, index, compiledIndex });
        set = target.selectionSet;
        nodes = set.selections;
        compiled = concrete?.get(set);
        currentVariables = nextVariables;
        index = 0;
        compiledIndex = 0;
      }
    }
  }
  if (duplicates) for (const [slot, group] of duplicates) fields[slot] = mergeFields(operation, group, incremental);
  return fields;
}

function mergeFields(operation: OperationPlan, fields: readonly FieldPlan[], incremental: boolean): FieldPlan {
  const first = fields[0];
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
}

export function wideRootSchedule(operation: OperationPlan): readonly FieldPlan[] | undefined {
  const set = operation.operation.selectionSet;
  if (set.selections.length < 16 || operation.bindings) return undefined;
  const scope = operation.root;
  const concrete = scope instanceof RecipeScope ? recipeCompiledScope(operation, scope) : scope.concrete;
  const keys = new Set<string>();
  const fields: FieldPlan[] = [];
  for (const item of selections(operation, concrete, operation.rootType, set)) {
    if (!('field' in item) || item.directives.length !== 0 || keys.has(item.field.responseKey)) return undefined;
    keys.add(item.field.responseKey);
    fields.push(item.field);
  }
  if (fields.length !== set.selections.length) return undefined;
  return fields;
}

export function rootFieldSchedule(operation: OperationPlan): FieldPlan | undefined {
  if (operation.bindings) return undefined;
  const set = operation.operation.selectionSet;
  const node = set.selections[0];
  if (set.selections.length === 1 && node?.kind === Kind.Field && node.directives.length === 0) {
    const scope = operation.root;
    let concrete: SelectionScope['concrete'];
    if (scope instanceof RecipeScope) {
      const prepared = scope.fields(operation.rootType);
      if (prepared) return prepared[0];
      concrete = recipeCompiledScope(operation, scope);
    } else {
      concrete = scope.concrete;
    }
    const selected = selections(operation, concrete, operation.rootType, set)[0];
    if ('field' in selected) return selected.field;
  }
}

export function directScopeFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType,
): readonly FieldPlan[] | undefined {
  if (operation.bindings || scope.sets.length !== 1) return;
  const set = scope.sets[0];
  if (set.selections.some(item => item.kind !== Kind.Field || item.directives.length !== 0)) return;
  let concrete: SelectionScope['concrete'];
  if (scope instanceof RecipeScope) {
    const prepared = scope.fields(type);
    if (prepared) return prepared.length === set.selections.length ? prepared : undefined;
    concrete = recipeCompiledScope(operation, scope);
  } else {
    concrete = scope.concrete;
  }
  const keys = new Set<string>();
  const fields: FieldPlan[] = [];
  for (const item of selections(operation, concrete, type, set)) {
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
  return collect(operation, scope, type, variables, requireKnownFields);
}

export function collectIncrementalFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
): IncrementalSelection {
  const deferred: DeferredSelection[] = [];
  const fields = collect(operation, scope, type, variables, false, deferred);
  if (deferred.length === 0) return { fields, deferred };
  const keys = new Set(fields.map(field => field.responseKey));
  const remaining: DeferredSelection[] = [];
  for (const selection of deferred) {
    const group = collect(operation, selection.scope, type, variables);
    if (!group.length) continue;
    for (const { responseKey: key } of group) {
      if (keys.has(key)) {
        return { fields: collect(operation, scope, type, variables, false, undefined, true), deferred: [] };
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

interface FragmentBindings {
  readonly variables: ValueMap;
  readonly scalars: ReadonlyMap<string, ScalarHooks>;
  readonly scopes: WeakMap<SelectionScope, readonly ScopedSet[]>;
  readonly fields: WeakMap<FieldPlan, ValueMap>;
  readonly spreads: WeakMap<FragmentSpread, ArgumentCoercionPlan>;
  readonly prepared?: WeakMap<FragmentSpread, WeakMap<ValueMap, ValueMap>>;
}

export class FragmentArgumentError {
  constructor(readonly error: ErrorRecord) {}
}

export function bindFragmentArguments(
  operation: OperationPlan, variables: ValueMap, scalars: ReadonlyMap<string, ScalarHooks>,
  reuse = false,
): OperationPlan {
  return {
    ...operation,
    bindings: { variables, scalars, scopes: new WeakMap(), fields: new WeakMap(), spreads: new WeakMap(),
      ...(reuse && { prepared: new WeakMap() }) },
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
  let prepared = bindings.prepared?.get(spread);
  const reused = prepared?.get(caller);
  if (reused) return reused;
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
  Object.freeze(values);
  if (bindings.prepared) {
    if (!prepared) bindings.prepared.set(spread, prepared = new WeakMap());
    prepared.set(caller, values);
  }
  return values;
}
