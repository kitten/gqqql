import { Kind } from '@gqqql/ast';
import type { Object as ObjectType } from '@gqqql/schema/internal';
import type { ValueMap } from '@gqqql/values';
import type { FieldPlan, OperationPlan } from './plan';
import type { FieldFailure, ObjectLoader, PromiseOrValue } from './resolver-values';

export type { PromiseOrValue } from './resolver-values';
export type Arguments<T extends object = Record<string, unknown>> = ValueMap<T>;
export type ResponsePath = readonly (string | number)[];

export interface ResolverField<TArgs extends object = Record<string, unknown>> extends FieldPlan {
  readonly schema: OperationPlan['schema'];
  readonly fragments: OperationPlan['fragments'];
  readonly args: Arguments<TArgs>;
  readonly signal: AbortSignal;
  readonly variables: Arguments;
  path(index?: number): ResponsePath;
  signalAt(index: number): AbortSignal;
}

export type FieldResolver<Parent = unknown, TArgs extends object = Record<string, unknown>, Context = unknown, Result = unknown> =
  (parent: Parent, args: Arguments<TArgs>, context: Context, field: ResolverField<TArgs>) => Result;
export type PlainFieldResolver<Parent = unknown, TArgs extends object = Record<string, unknown>, Context = unknown, Result = unknown> =
  (parent: Parent, args: Arguments<TArgs>, context: Context) => Result;
export type BatchResolver<Context = unknown, TArgs extends object = Record<string, unknown>, Parent = unknown, Result = unknown> =
  (field: ResolverField<TArgs>, parents: readonly Parent[], context: Context) => PromiseOrValue<readonly (Result | FieldFailure)[]>;
export type ResolverRegistry<T> = Readonly<Record<string, T | undefined>>;
export type AbstractResolver<Context = unknown, TArgs extends object = Record<string, unknown>> =
  (value: unknown, context: Context, field: ResolverField<TArgs>) => PromiseOrValue<string | null | undefined>;

export interface ResolverOptions<Context = unknown> {
  readonly context?: Context;
  readonly resolvers?: ResolverRegistry<FieldResolver<any, any, Context>>;
  readonly plainResolvers?: ResolverRegistry<PlainFieldResolver<any, any, Context>>;
  readonly fallbackResolver?: FieldResolver<any, any, Context>;
  readonly batchResolvers?: ResolverRegistry<BatchResolver<Context, any, any>>;
  readonly objectLoaders?: Readonly<Record<string, ObjectLoader<Context>>>;
  readonly abstractResolvers?: ResolverRegistry<AbstractResolver<Context, any>>;
  readonly signal?: AbortSignal;
}

export { createLoader, fieldFailure, isFieldFailure, isLazy, lazy, orderResults, pending, quiet, quietEntry, type FieldFailure, type LazyValue, type Loader, type LoaderHandle, type LoaderOptions, type LoaderSource, type ObjectLoader } from './resolver-values';

export function lookup<T>(registry: ResolverRegistry<T> | undefined, key: string): T | undefined {
  return registry && Object.hasOwn(registry, key) ? registry[key] : undefined;
}

export function hasObjectLoader<Context>(
  loaders: ResolverOptions<Context>['objectLoaders'], targets: FieldPlan['namedReturnType'] | readonly ObjectType[],
): boolean {
  if (!loaders || !targets) return false;
  if ('kind' in targets) return targets.kind === Kind.ObjectType && !!lookup(loaders, targets.name);
  for (const type of targets) if (lookup(loaders, type.name)) return true;
  return false;
}

export function readFieldProperty(parent: unknown, name: string): unknown {
  if (parent === null || (typeof parent !== 'object' && typeof parent !== 'function')) return undefined;
  return (parent as Record<string, unknown>)[name];
}

export function defaultField<Context>(parent: unknown, args: Arguments, context: Context, field: ResolverField): unknown {
  const property = readFieldProperty(parent, field.name);
  return typeof property === 'function' ? property.call(parent, args, context, field) : property;
}

export function message(cause: unknown): string {
  if (cause !== null && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return typeof cause === 'string' ? cause : 'A resolver raised an execution error.';
}
