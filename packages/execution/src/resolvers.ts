import type { ValueMap } from '@gqqql/values';
import type { FieldPlan } from './plan';
import { pending, type FieldFailure, type ObjectLoader, type PromiseOrValue } from './resolver-values';

export type { PromiseOrValue } from './resolver-values';
export type Arguments<T extends object = Record<string, unknown>> = ValueMap<T>;
export type ResponsePath = readonly (string | number)[];

export interface ResolverField<TArgs extends object = Record<string, unknown>> extends FieldPlan {
  readonly args: Arguments<TArgs>;
  readonly signal: AbortSignal;
  readonly variables: Arguments;
  path(index?: number): ResponsePath;
  signalAt(index: number): AbortSignal;
}

export type FieldResolver<Context = unknown, TArgs extends object = Record<string, unknown>, Parent = unknown, Result = unknown> =
  (parent: Parent, args: Arguments<TArgs>, context: Context, field: ResolverField<TArgs>) => Result;
export type PlainFieldResolver<Context = unknown, TArgs extends object = Record<string, unknown>, Parent = unknown, Result = unknown> =
  (parent: Parent, args: Arguments<TArgs>, context: Context) => Result;
export type BatchResolver<Context = unknown, TArgs extends object = Record<string, unknown>, Parent = unknown, Result = unknown> =
  (field: ResolverField<TArgs>, parents: readonly Parent[], context: Context) => PromiseOrValue<readonly (Result | FieldFailure)[]>;
export type ResolverRegistry<T> = Readonly<Record<string, T | undefined>>;
export type AbstractResolver<Context = unknown, TArgs extends object = Record<string, unknown>> =
  (value: unknown, context: Context, field: ResolverField<TArgs>) => PromiseOrValue<string | null | undefined>;

export interface ResolverOptions<Context = unknown> {
  readonly context?: Context;
  readonly resolvers?: ResolverRegistry<FieldResolver<Context>>;
  readonly plainResolvers?: ResolverRegistry<PlainFieldResolver<Context>>;
  readonly fallbackResolver?: FieldResolver<Context>;
  readonly batchResolvers?: ResolverRegistry<BatchResolver<Context>>;
  readonly objectLoaders?: Readonly<Record<string, ObjectLoader<Context>>>;
  readonly abstractResolvers?: ResolverRegistry<AbstractResolver<Context>>;
  readonly signal?: AbortSignal;
}

export { createLoader, fieldFailure, isFieldFailure, isLazy, lazy, orderResults, pending, type FieldFailure, type LazyValue, type Loader, type LoaderHandle, type LoaderOptions, type LoaderSource, type ObjectLoader } from './resolver-values';

export function lookup<T>(registry: ResolverRegistry<T> | undefined, key: string): T | undefined {
  return registry && Object.hasOwn(registry, key) ? registry[key] : undefined;
}

export function readFieldProperty(parent: unknown, name: string): unknown {
  if (parent === null || (typeof parent !== 'object' && typeof parent !== 'function')) return undefined;
  return (parent as Record<string, unknown>)[name];
}

export function defaultField<Context>(parent: unknown, args: Arguments, context: Context, field: ResolverField): unknown {
  const property = readFieldProperty(parent, field.name);
  return typeof property === 'function' ? property.call(parent, args, context, field) : property;
}

const ignore = () => {};

// @ref LLP 0009#discarded-resolver-values
export function quiet(value: unknown, depth = 1, start = 0): void {
  try {
    if (pending(value)) {
      void Promise.resolve(value).then(undefined, ignore);
    } else if (depth > 0 && Array.isArray(value)) {
      for (let index = start; index < value.length; index++) quiet(value[index], depth - 1);
    }
  } catch {
  }
}

// @ref LLP 0010#execution-and-validation-decisions
export function quietPromises(entries: readonly unknown[]): void {
  try {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry instanceof Promise) void Promise.prototype.then.call(entry, undefined, ignore);
    }
  } catch {
  }
}

export function message(cause: unknown): string {
  if (cause !== null && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return typeof cause === 'string' ? cause : 'A resolver raised an execution error.';
}
