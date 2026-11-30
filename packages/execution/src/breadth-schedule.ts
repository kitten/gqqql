// @ref LLP 0009#field-plans
import { Kind, type SelectionSet } from '@gqqql/ast';
import type { Object as ObjectType } from '@gqqql/schema';
import { collectFields, selections, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';

const fixedSchedules = new WeakMap<
  NonNullable<ReturnType<SelectionScope['concrete']['get']>>, readonly FieldPlan[] | null
>();

function hasVariableSelection(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType,
): boolean {
  const pending = scope.sets.slice();
  const visited = new Set<SelectionSet>();
  while (pending.length) {
    const set = pending.pop()!;
    if (visited.has(set)) continue;
    visited.add(set);
    for (const item of selections(operation, scope, type, set)) {
      for (const directive of item.directives) {
        if ((directive.name === 'include' || directive.name === 'skip') &&
          directive.arguments.find(arg => arg.name === 'if')?.value?.kind === Kind.Variable) return true;
      }
      if ('branch' in item) pending.push(item.branch.set);
    }
  }
  return false;
}

const collectedPlans = new WeakSet<OperationPlan>();

export function fieldCollectorFor(operation: OperationPlan): typeof collectFields {
  if (operation.bindings) return collectFields;
  if (collectedPlans.has(operation)) return collectFixedFields;
  collectedPlans.add(operation);
  return collectFields;
}

export function fixedFieldsFor(scope: SelectionScope, type: ObjectType): readonly FieldPlan[] | undefined {
  const concrete = scope.concrete.get(type);
  return concrete && (fixedSchedules.get(concrete) ?? undefined);
}

export function collectFixedFields(
  operation: OperationPlan, scope: SelectionScope, type: ObjectType, variables: Readonly<Record<string, unknown>>,
): readonly FieldPlan[] {
  const concrete = scope.concrete.get(type);
  if (concrete) {
    const fixed = fixedSchedules.get(concrete);
    if (fixed) return fixed;
    if (fixed === undefined) {
      const fields = collectFields(operation, scope, type, variables);
      fixedSchedules.set(concrete, hasVariableSelection(operation, scope, type) ? null : fields);
      return fields;
    }
  }
  return collectFields(operation, scope, type, variables);
}
