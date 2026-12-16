// @ref LLP 0018#before-execution
import { Kind, type Field, type SelectionSet } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import {
  getField,
  unwrapType,
  type Field as SchemaField,
  type NamedType,
  type Schema,
  type Object as ObjectType,
} from '@gqqql/schema/internal';
import { type CoercionResult, type ValueMap } from '@gqqql/values';
import {
  deadlinePassed,
  inputDeadlineExceeded,
  type DeadlineOptions,
  type operationDeadline,
} from './deadline';
import type { Coercion } from './engine';
import { RecipeScope } from './operation-recipe';
import {
  appliesTo,
  collectFields,
  FragmentArgumentError,
  rootFieldSchedule,
  scopedVariables,
  setScope,
  type FieldPlan,
  type OperationPlan,
  type SelectionScope,
} from './plan';

function inputIssue(message: string): ErrorRecord {
  return { message, extensions: { code: 'INPUT_LIMIT_EXCEEDED' } };
}

function costIssue(): ErrorRecord {
  return {
    message: 'GraphQL operation exceeds maxOperationCost.',
    extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
  };
}

interface AppliedField {
  readonly result: CoercionResult<ValueMap>;
  readonly pageSize?: number;
}

interface BindingIndex {
  readonly next: Map<object, BindingIndex>;
  totals?: Map<NamedType, number>;
}

function boundTotals(
  index: BindingIndex,
  operation: OperationPlan,
  scope: SelectionScope,
): Map<NamedType, number> {
  // NOTE(@kitten): Bound scopes are fresh views. Match ordered sets and binding identities.
  for (const { set, variables } of operation.bindings!.scopes.get(scope)!) {
    for (const key of [set, variables]) {
      let next = index.next.get(key);
      if (!next) index.next.set(key, (next = { next: new Map() }));
      index = next;
    }
  }
  return (index.totals ??= new Map());
}

function listDepth(field: SchemaField): number {
  let depth = 0;
  for (let type = field.type; type.kind !== Kind.NamedType; type = type.type) {
    if (type.kind === Kind.ListType) depth++;
  }
  return depth;
}

interface PolicyGroups {
  readonly objects: readonly ObjectType[];
  readonly fields: Map<string, readonly number[]>;
  readonly conditions: Map<string, readonly number[]>;
  readonly whole: readonly number[];
}

const groupsBySchema = new WeakMap<Schema, Map<NamedType, PolicyGroups>>();

function policyGroups(schema: Schema, type: NamedType): PolicyGroups {
  let types = groupsBySchema.get(schema);
  if (!types) groupsBySchema.set(schema, (types = new Map()));
  let groups = types.get(type);
  if (!groups) {
    const objects = schema.possibleTypes.get(type.name) ?? [];
    groups = {
      objects,
      fields: new Map(),
      conditions: new Map(),
      whole: objects.length ? [objects.length] : [],
    };
    types.set(type, groups);
  }
  return groups;
}

function boundaries(
  schema: Schema,
  groups: PolicyGroups,
  name: string,
  condition: boolean,
  deadline: DeadlineOptions[typeof operationDeadline],
): readonly number[] {
  const index = condition ? groups.conditions : groups.fields;
  const known = index.get(name);
  if (known) return known;
  if (deadlinePassed(deadline)) throw inputDeadlineExceeded;

  const { objects } = groups;
  const changes: number[] = [];
  let schemaName = condition ? schema.types.get(name)?.name : undefined;
  let previous: string | boolean | undefined;
  let previousDepth = 0;
  let previousPolicy: object | undefined;
  for (let i = 0; i < objects.length; i++) {
    const object = objects[i];
    if (condition) {
      const applies = appliesTo(schema, object, name);
      if (i && previous !== applies) changes.push(i);
      previous = applies;
    } else {
      const field = getField(schema, object, name);
      schemaName ??= field?.name;
      const result = field && unwrapType(field.type);
      const depth = field ? listDepth(field) : 0;
      const policy = schema.fieldPolicies?.[object.name + '.' + name];
      // NOTE(@kitten): Argument defaults belong to each concrete definition.
      const owner = policy && ('pagination' in policy || 'bulkIds' in policy) ? object : policy;
      if (i && (previous !== result || previousDepth !== depth || previousPolicy !== owner)) {
        changes.push(i);
      }
      previous = result;
      previousDepth = depth;
      previousPolicy = owner;
    }
  }

  if (changes.length) changes.push(objects.length);
  const ends = changes.length ? changes : groups.whole;
  if (schemaName) index.set(schemaName, ends);
  return ends;
}

// NOTE(@kitten): Adjacent objects preserve traversal order when a later group reports an input error.
function groupEnds(
  operation: OperationPlan,
  scope: SelectionScope,
  groups: PolicyGroups,
  deadline: DeadlineOptions[typeof operationDeadline],
): readonly number[] {
  let ends = groups.whole;
  let merged: Set<number> | undefined;
  let fragments: Set<SelectionSet> | undefined;
  let pending: SelectionSet[] | undefined;
  let i = 0;
  scan: while (ends.length < groups.objects.length && (i < scope.sets.length || pending?.length)) {
    const set = i < scope.sets.length ? scope.sets[i++] : pending!.pop()!;
    for (const node of set.selections) {
      let next: readonly number[];
      if (node.kind === Kind.Field) {
        next = boundaries(operation.schema, groups, node.name, false, deadline);
        if (next.length === groups.objects.length) return next;
      } else {
        const fragment =
          node.kind === Kind.InlineFragment ? node : operation.fragments.get(node.name);
        if (!fragment || fragments?.has(fragment.selectionSet)) continue;
        next = fragment.typeCondition
          ? boundaries(operation.schema, groups, fragment.typeCondition, true, deadline)
          : groups.whole;
        if (next.length === groups.objects.length) return next;
        (fragments ??= new Set()).add(fragment.selectionSet);
        (pending ??= []).push(fragment.selectionSet);
      }
      if (next === groups.whole || next === ends) continue;
      if (ends === groups.whole) ends = next;
      else {
        merged ??= new Set(ends);
        for (const end of next) merged.add(end);
        if (merged.size === groups.objects.length) break scan;
      }
    }
  }

  return merged ? Array.from(merged).sort((a, b) => a - b) : ends;
}

interface Visit {
  readonly scope: SelectionScope;
  readonly type: NamedType;
  readonly parent?: Visit;
  readonly size: number;
  readonly multiplier: number;
  readonly totals: Map<NamedType, number>;
  cost?: number;
}

export function prepareFieldPolicies(
  operation: OperationPlan,
  variables: ValueMap,
  coercion: Coercion,
  ceiling: number,
  deadline: DeadlineOptions[typeof operationDeadline],
  validated: boolean,
): Coercion | ErrorRecord {
  const policies = operation.schema.fieldPolicies;
  let applied: WeakMap<Field, WeakMap<SchemaField, WeakMap<ValueMap, AppliedField>>> | undefined;

  function check(field: FieldPlan): AppliedField {
    const bound = scopedVariables(operation, field, variables);
    applied ??= new WeakMap();
    let definitions = applied.get(field.node);
    if (!definitions) applied.set(field.node, (definitions = new WeakMap()));
    let bindings = definitions.get(field.definition);
    if (!bindings) definitions.set(field.definition, (bindings = new WeakMap()));
    const existing = bindings.get(bound);
    if (existing) return existing;

    const result = apply(field);
    bindings.set(bound, result);
    return result;
  }

  function apply(field: FieldPlan): AppliedField {
    const result = coercion.arguments(field);
    if (!result.ok) return { result };

    const policy = field.coordinate && policies?.[field.coordinate];
    if (!policy) return { result };
    if (policy.bulkIds) {
      const ids = result.value[policy.bulkIds.argument];
      if (Array.isArray(ids) && ids.length > (policy.bulkIds.maxIds ?? 50)) {
        return {
          result: { ok: false, error: inputIssue('The GraphQL bulk ID input is too large.') },
        };
      }
    }
    if (policy.pagination) {
      const { sizeArgument, defaultSize = 20, maxSize = 100 } = policy.pagination;
      const requested = result.value[sizeArgument] as number | null | undefined;
      if (requested != null && requested < 0) {
        return {
          result: { ok: false, error: inputIssue('The GraphQL page size must be non-negative.') },
        };
      }
      const value = requested ?? (defaultSize === Infinity ? undefined : defaultSize);
      if (value === undefined) {
        if (maxSize !== Infinity) {
          return {
            result: { ok: false, error: inputIssue('The GraphQL page size must be specified.') },
          };
        }
      } else {
        const pageSize = Math.min(value, maxSize);
        return {
          result:
            requested === pageSize
              ? result
              : { ok: true, value: { __proto__: null, ...result.value, [sizeArgument]: pageSize } },
          pageSize,
        };
      }
    }
    return { result };
  }

  let cost = 0;
  const checked = new Map<SelectionScope, Map<NamedType, number>>();
  const bindings = operation.bindings && { next: new Map<object, BindingIndex>() };
  // NOTE(@kitten): A validated set has the same checks in every merged scope. Below a zero multiplicity mark it checked as -1.
  const marks = validated && ceiling !== Infinity;
  const pending: Visit[] = [
    {
      scope: operation.root,
      type: operation.rootType,
      size: 1,
      multiplier: 1,
      totals: new Map(),
    },
  ];
  const fragmentBindings = operation.bindings;
  let hasPolicies = false;
  if (fragmentBindings) {
    fragmentBindings.prepared = new WeakMap();
    fragmentBindings.shared = new WeakMap();
  }
  try {
    while (pending.length) {
      const visit = pending[pending.length - 1];
      const { scope, type, multiplier, parent, size, totals } = visit;
      // NOTE(@kitten): Cache the cost per item. Charge each path in full, including shared subtrees.
      const unit = visit.cost ?? totals.get(type);
      if (unit !== undefined && (unit !== -1 || !multiplier)) {
        // NOTE(@kitten): A nested input error precedes a later sibling's cost failure.
        const peers = parent && parent.type.kind !== Kind.ObjectType ? size - 1 : 0;
        if (deadline !== undefined) {
          for (let i = 0; i < peers; i++) {
            if (deadlinePassed(deadline)) throw inputDeadlineExceeded;
          }
        }
        const remaining = visit.cost === undefined ? peers + 1 : peers;
        if (multiplier && remaining) {
          cost += multiplier * remaining * unit;
          if (cost > ceiling) return costIssue();
        }
        if (visit.cost !== undefined) totals.set(type, marks && !multiplier ? -1 : unit);
        if (parent && size && unit !== -1) parent.cost! += size * unit;
        pending.pop();
        continue;
      }
      visit.cost = 0;
      // NOTE(@kitten): An unvalidated cyclic scope reaches itself while open and costs without bound.
      totals.set(type, Infinity);
      // NOTE(@kitten): Memoize the sum over possible types before another parent expands the same abstract scope.
      if (type.kind !== Kind.ObjectType) {
        const group = policyGroups(operation.schema, type);
        let start = 0;
        for (const end of groupEnds(operation, scope, group, deadline)) {
          const size = end - start;
          pending.push({
            scope,
            type: group.objects[end - 1],
            parent: visit,
            size,
            multiplier,
            totals,
          });
          start = end;
        }
        continue;
      }
      if (deadlinePassed(deadline)) throw inputDeadlineExceeded;

      const root = scope === operation.root && type === operation.rootType;
      const single =
        root && operation.operation.operation === 'query' && rootFieldSchedule(operation);
      const fields = single ? [single] : collectFields(operation, scope, type, variables);
      if (
        root &&
        !(scope instanceof RecipeScope) &&
        operation.operation.operation !== 'subscription'
      ) {
        coercion.rootFields = fields;
      }
      for (const field of fields) {
        const policy = field.coordinate && policies?.[field.coordinate];
        const applied = policy && (policy.pagination || policy.bulkIds) ? check(field) : undefined;
        if (applied && !applied.result.ok) return applied.result.error;

        let page = 1;
        if (ceiling !== Infinity) {
          const lists = listDepth(field.definition);

          if (lists) {
            if (lists !== 1 || applied?.pageSize === undefined) return costIssue();
            page = applied.pageSize;
          }
          const weight = Math.max(1, page) * (policy ? (policy.costWeight ?? 1) : 1);
          visit.cost += weight;
          cost += multiplier * weight;
          if (cost > ceiling) return costIssue();
        }
        const { children, namedReturnType } = field;
        if (!children || !namedReturnType) continue;

        // NOTE(@kitten): Walk each merged set alone where no cost is charged. Each set, binding and type then opens once.
        const split =
          validated && children.sets.length > 1 && (ceiling === Infinity || !(multiplier * page));
        for (let index = 0; index < (split ? children.sets.length : 1); index++) {
          const next = split ? setScope(operation, children, index) : children;
          let costs = bindings ? boundTotals(bindings, operation, next) : checked.get(next);
          if (!costs) checked.set(next, (costs = new Map()));
          pending.push({
            scope: next,
            type: namedReturnType,
            parent: visit,
            size: page,
            multiplier: multiplier * page,
            totals: costs,
          });
        }
      }
    }
  } catch (cause) {
    if (!(cause instanceof FragmentArgumentError)) throw cause;
    return cause.error;
  } finally {
    if (fragmentBindings) {
      // NOTE(@kitten): Replace grown WeakMaps so V8 does not retain large empty ephemeron tables.
      const priorScopes = fragmentBindings.scopes;
      const priorFields = fragmentBindings.fields;
      const scopes: typeof priorScopes = new WeakMap();
      const fields: typeof priorFields = new WeakMap();
      let keptApplied: typeof applied;
      if (coercion.rootFields) {
        for (const field of coercion.rootFields) {
          const bound = priorFields.get(field);
          if (bound) fields.set(field, bound);
          if (field.children) {
            const entries = priorScopes.get(field.children);
            if (entries) scopes.set(field.children, entries);
          }
          const existing = applied
            ?.get(field.node)
            ?.get(field.definition)
            ?.get(bound ?? variables);
          if (existing) {
            keptApplied ??= new WeakMap();
            let definitions = keptApplied.get(field.node);
            if (!definitions) keptApplied.set(field.node, (definitions = new WeakMap()));
            let byBinding = definitions.get(field.definition);
            if (!byBinding) definitions.set(field.definition, (byBinding = new WeakMap()));
            byBinding.set(bound ?? variables, existing);
          }
        }
      }
      fragmentBindings.scopes = scopes;
      fragmentBindings.fields = fields;
      fragmentBindings.prepared = undefined;
      fragmentBindings.shared = undefined;
      hasPolicies = applied !== undefined;
      applied = keptApplied;
    }
  }

  if (!hasPolicies && !applied) return coercion;
  return {
    ...coercion,
    arguments(field) {
      const policy = field.coordinate && policies?.[field.coordinate];
      if (!policy || (!policy.pagination && !policy.bulkIds)) return coercion.arguments(field);
      if (fragmentBindings) {
        return (
          applied
            ?.get(field.node)
            ?.get(field.definition)
            ?.get(scopedVariables(operation, field, variables)) ?? apply(field)
        ).result;
      }
      return check(field).result;
    },
  };
}
