// @ref LLP 0009#field-plans
import {
  Kind, type Directive, type Field, type Fragment, type Operation, type SelectionSet, type Value,
} from '@gqqql/ast';
import {
  getField, rootType, unwrapType, type Field as SchemaField, type NamedType, type Object as ObjectType, type Schema,
} from '@gqqql/schema';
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
  const operation = getOperation(document, operationName);
  let documents = plans.get(schema);
  if (!documents) plans.set(schema, documents = new WeakMap());
  let operations = documents.get(document);
  if (!operations) documents.set(document, operations = new WeakMap());
  const existing = operations.get(operation);
  if (existing) return existing;

  const root = rootType(schema, operation.operation);
  if (!root) throw requestProblem('The schema has no ' + operation.operation + ' root.');
  const fragments = new Map<string, Fragment>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Fragment && !fragments.has(definition.name)) fragments.set(definition.name, definition);
  }
  const scopes = { rest: new WeakMap<SelectionSet, ScopeIndex>() };
  const result: OperationPlan = { schema, document, operation, rootType: root, root: scopeFor(scopes, [operation.selectionSet]), fragments, scopes };
  operations.set(operation, result);
  return result;
}

function selections(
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
      list.push({
        field: {
          name: node.name, responseKey: node.alias ?? node.name, definition, parentType: type,
          namedReturnType: operation.schema.types.get(unwrapType(definition.type)),
          coordinate: node.name.startsWith('__') ? undefined : type.name + '.' + node.name,
          nullable: definition.type.kind !== Kind.NonNullType,
          node, children: node.selectionSet ? scopeFor(operation.scopes, [node.selectionSet]) : undefined,
        },
        directives: node.directives,
      });
    } else if (node.kind === Kind.InlineFragment) {
      list.push({ directives: node.directives, branch: {
        set: node.selectionSet, condition: node.typeCondition, fragment: undefined,
      } });
    } else {
      const fragment = operation.fragments.get(node.name);
      if (fragment) list.push({ directives: node.directives, branch: {
        set: fragment.selectionSet, condition: fragment.typeCondition, fragment: node.name,
      } });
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

function collect(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
  requireKnownFields = false,
  deferred?: DeferredSelection[],
): Map<string, FieldPlan[]> {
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
      const { set, condition, fragment } = item.branch;
      if (fragment !== undefined && visited.has(fragment)) continue;
      if (condition !== null && condition !== type.name &&
          !operation.schema.possibleTypes.get(condition)?.includes(type)) continue;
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
    return {
      ...first,
      mergedNodes,
      children: children ? scopeFor(operation.scopes, children) : undefined,
      ...(incremental && { streamSuppressed: true }),
    };
  });
}

export function collectFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
  requireKnownFields = false,
): readonly FieldPlan[] {
  return mergeGroups(operation, collect(operation, scope, type, variables, requireKnownFields));
}

export function collectIncrementalFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
): { readonly fields: readonly FieldPlan[]; readonly deferred: readonly DeferredSelection[] } {
  const deferred: DeferredSelection[] = [];
  const groups = collect(operation, scope, type, variables, false, deferred);
  const keys = new Set(groups.keys());
  const remaining: DeferredSelection[] = [];
  for (const selection of deferred) {
    const group = collect(operation, selection.scope, type, variables);
    if (!group.size) continue;
    for (const key of group.keys()) {
      if (keys.has(key)) {
        // Inline overlapping groups so each merged field resolves once, including
        // any sub-selections supplied only by a deferred fragment.
        return { fields: mergeGroups(operation, collect(operation, scope, type, variables), true), deferred: [] };
      }
      keys.add(key);
    }
    remaining.push(selection);
  }
  return { fields: mergeGroups(operation, groups, true), deferred: remaining };
}
