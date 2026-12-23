// @ref LLP 0018#execution-and-delivery
import { Kind, type TypeRef } from '@gqqql/ast';
import { markSafeError, type ResponseError } from '@gqqql/errors';
import {
  responseLimits,
  type ExecutionIntegrationOptions,
  type ExpansionLimits,
} from './integration';
import { recipeKey, type RecipeScopeIndex } from './operation-recipe';
import type { FieldPlan, OperationPlan } from './plan';
import type { ResolverOptions } from './resolvers';

function limitError(name: string): ResponseError {
  return markSafeError(
    {
      message: 'GraphQL operation exceeds ' + name + '.',
      extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
    },
    { code: 'OPERATION_LIMIT_EXCEEDED' },
  );
}

const expansionError = limitError('maxNestedListExpansion');
const totalError = limitError('maxResponseNodes');

export function isList(type: TypeRef): boolean {
  return (type.kind === Kind.NonNullType ? type.type : type).kind === Kind.ListType;
}

export class ExpansionBudget {
  total: number;
  ordinary: number;
  private introspection: number;

  constructor(limits: ExpansionLimits) {
    this.total = limits.total;
    this.ordinary = limits.ordinary;
    this.introspection = limits.introspection;
  }

  reserve(field: FieldPlan, count: number, nested: number): ResponseError | undefined {
    if ((this.total -= count) < 0) return totalError;
    if (nested) {
      const remaining = field.parentType.name.startsWith('__')
        ? (this.introspection -= nested)
        : (this.ordinary -= nested);
      if (remaining < 0) return expansionError;
    }
  }

  projectionError(): ResponseError | undefined {
    if (this.total < 0) return totalError;
    if (this.ordinary < 0) return expansionError;
  }
}

export function expansionBudget<Context>(options: ResolverOptions<Context>, plan?: OperationPlan) {
  const limits = (options as ExecutionIntegrationOptions<Context>)[responseLimits];
  if (limits && limits.total === Infinity && plan) {
    const shape = (plan.scopes as RecipeScopeIndex)[recipeKey]?.program.expansion;
    if (shape === 'flat' || (shape === 'ordinary' && limits.ordinary === Infinity)) return;
  }
  return limits && new ExpansionBudget(limits);
}
