import { Kind } from '@gqqql/ast';
import type { Object as ObjectType } from '@gqqql/schema/internal';
import { depthPlan } from './depth-plan';
import type { Coercion } from './engine';
import { returnedErrors, type ExecutionIntegrationOptions } from './integration';
import type { FieldPlan, OperationPlan } from './plan';
import { bail, canProjectArrays, project } from './projector';
import { lookup, type ResolverOptions } from './resolvers';

export function hasObjectLoader<Context>(
  loaders: ResolverOptions<Context>['objectLoaders'], targets: readonly ObjectType[] | undefined,
): boolean {
  if (loaders && targets) for (const type of targets) if (lookup(loaders, type.name)) return true;
  return false;
}

export function tryDepthCompletion<Context>(
  plan: OperationPlan, field: FieldPlan, value: unknown, options: ResolverOptions<Context>, coercion: Coercion,
): unknown {
  if (options.fallbackResolver || !canProjectArrays()) return;
  const { resolvers, plainResolvers, batchResolvers, objectLoaders } = options;
  try {
    if (resolvers || plainResolvers || batchResolvers) {
      const first = field.children?.sets[0].selections[0];
      const type = field.namedReturnType;
      if (type && first?.kind === Kind.Field) {
        const coordinate = type.name + '.' + first.name;
        if (resolvers && Object.hasOwn(resolvers, coordinate) ||
            plainResolvers && Object.hasOwn(plainResolvers, coordinate) ||
            batchResolvers && Object.hasOwn(batchResolvers, coordinate)) return;
      }
    }
    const program = depthPlan(plan, field);
    if (!program || hasObjectLoader(objectLoaders, program.targets)) return;
    if (resolvers || plainResolvers || batchResolvers) {
      for (const coordinate of program.coordinates) {
        if (resolvers && Object.hasOwn(resolvers, coordinate) ||
            plainResolvers && Object.hasOwn(plainResolvers, coordinate) ||
            batchResolvers && Object.hasOwn(batchResolvers, coordinate)) return;
      }
    }
    const result = project(program.output, value, coercion,
      (options as ExecutionIntegrationOptions<Context>)[returnedErrors] === true);
    return result === bail ? undefined : result;
  } catch {
    return undefined;
  }
}
