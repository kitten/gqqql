// @ref LLP 0018#before-execution
import { Kind, type Field, type SelectionSet } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import {
  getField,
  unwrapType,
  type Field as SchemaField,
  type NamedType,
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

// NOTE(@kitten): Adjacent objects preserve traversal order when a later group reports an input error.
function policyGroups(
  operation: OperationPlan,
  objects: readonly ObjectType[],
  deadline: DeadlineOptions[typeof operationDeadline],
) {
  const fields = new Map<string, readonly number[]>();
  const conditions = new Map<string, readonly number[]>();

  function boundaries(name: string, condition: boolean): readonly number[] {
    const index = condition ? conditions : fields;
    const known = index.get(name);
    if (known) return known;

    if (deadlinePassed(deadline)) throw inputDeadlineExceeded;

    const { schema } = operation;
    const changes: number[] = [];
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

    index.set(name, changes);
    return changes;
  }

  function ends(scope: SelectionScope): readonly number[] {
    const ends = new Set<number>();
    const sets = new Set<SelectionSet>(scope.sets);
    for (const set of sets) {
      for (const node of set.selections) {
        if (node.kind === Kind.Field) {
          for (const end of boundaries(node.name, false)) ends.add(end);
        } else {
          const fragment =
            node.kind === Kind.InlineFragment ? node : operation.fragments.get(node.name);
          if (!fragment) continue;
          sets.add(fragment.selectionSet);
          if (fragment.typeCondition) {
            for (const end of boundaries(fragment.typeCondition, true)) ends.add(end);
          }
        }
      }
    }
    if (objects.length) ends.add(objects.length);
    return Array.from(ends).sort((a, b) => a - b);
  }

  return { objects, ends };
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
  const groups = new Map<NamedType, ReturnType<typeof policyGroups>>();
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
        let group = groups.get(type);
        if (!group) {
          group = policyGroups(
            operation,
            operation.schema.possibleTypes.get(type.name) ?? [],
            deadline,
          );
          groups.set(type, group);
        }
        let start = 0;
        for (const end of group.ends(scope)) {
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
      if (root && !(scope instanceof RecipeScope)) coercion.rootFields = fields;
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
  }

  if (operation.bindings) operation.bindings.shared = undefined;
  if (!applied) return coercion;
  return {
    ...coercion,
    arguments(field) {
      const policy = field.coordinate && policies?.[field.coordinate];
      return policy && (policy.pagination || policy.bulkIds)
        ? check(field).result
        : coercion.arguments(field);
    },
  };
}
