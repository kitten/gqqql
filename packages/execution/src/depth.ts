import { Kind } from '@gqqql/ast';
import { depthPlan } from './depth-plan';
import type { Coercion } from './engine';
import type { FieldPlan, OperationPlan } from './plan';
import {
  bail,
  canProjectArrays,
  project,
  ProjectionFlags,
  type ProjectionBudget,
} from './projector';
import { hasObjectLoader, type ResolverOptions } from './resolvers';

export function tryDepthCompletion<Context>(
  plan: OperationPlan,
  field: FieldPlan,
  value: unknown,
  options: ResolverOptions<Context>,
  coercion: Coercion,
  returnedErrors: boolean,
  asyncLists: boolean,
  expansion?: ProjectionBudget,
): unknown {
  if (options.fallbackResolver || !canProjectArrays()) return;
  const { resolvers, plainResolvers, batchResolvers, objectLoaders } = options;
  try {
    if (resolvers || plainResolvers || batchResolvers) {
      const first = field.children?.sets[0].selections[0];
      const type = field.namedReturnType;
      if (type && first?.kind === Kind.Field) {
        const coordinate = type.name + '.' + first.name;
        if (
          (resolvers && Object.hasOwn(resolvers, coordinate)) ||
          (plainResolvers && Object.hasOwn(plainResolvers, coordinate)) ||
          (batchResolvers && Object.hasOwn(batchResolvers, coordinate))
        ) {
          return;
        }
      }
    }
    const program = depthPlan(plan, field);
    if (!program || hasObjectLoader(objectLoaders, program.targets)) return;
    if (resolvers || plainResolvers || batchResolvers) {
      for (const coordinate of program.coordinates) {
        if (
          (resolvers && Object.hasOwn(resolvers, coordinate)) ||
          (plainResolvers && Object.hasOwn(plainResolvers, coordinate)) ||
          (batchResolvers && Object.hasOwn(batchResolvers, coordinate))
        ) {
          return;
        }
      }
    }
    const budget = expansion && { ordinary: expansion.ordinary, total: expansion.total };
    const result = project(
      program.output,
      value,
      (returnedErrors ? ProjectionFlags.ReturnedErrors : 0) |
        (asyncLists ? ProjectionFlags.AsyncLists : 0),
      budget,
      coercion.enums,
    );
    if (expansion && budget && (result !== bail || budget.ordinary < 0 || budget.total < 0)) {
      expansion.total = budget.total;
      expansion.ordinary = budget.ordinary;
    }
    return result === bail ? undefined : result;
  } catch {
    return undefined;
  }
}
