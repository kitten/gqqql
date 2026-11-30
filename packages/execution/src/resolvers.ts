import type { ValueMap } from '@gqqql/values';
import type { FieldPlan } from './plan';

export type PromiseOrValue<T> = T | PromiseLike<T>;
export type Arguments<T extends object = Record<string, unknown>> = ValueMap<T>;
export type ResponsePath = readonly (string | number)[];

export interface ResolverField<TArgs extends object = Record<string, unknown>> extends FieldPlan {
  readonly args: Arguments<TArgs>;
  readonly signal: AbortSignal;
  readonly variables: Arguments;
  path(index?: number): ResponsePath;
  signalAt(index: number): AbortSignal;
}

export type FieldResolver<Context = unknown, TArgs extends object = Record<string, unknown>> =
  (parent: unknown, args: Arguments<TArgs>, context: Context, field: ResolverField<TArgs>) => unknown;
export type PlainFieldResolver<Context = unknown, TArgs extends object = Record<string, unknown>> =
  (parent: unknown, args: Arguments<TArgs>, context: Context) => unknown;
export type BatchResolver<Context = unknown, TArgs extends object = Record<string, unknown>> =
  (field: ResolverField<TArgs>, parents: readonly unknown[], context: Context) => PromiseOrValue<readonly unknown[]>;
export type ResolverRegistry<T> = Readonly<Record<string, T | undefined>>;
export type AbstractResolver<Context = unknown, TArgs extends object = Record<string, unknown>> =
  (value: unknown, context: Context, field: ResolverField<TArgs>) => PromiseOrValue<string | null | undefined>;

export interface ResolverOptions<Context = unknown> {
  readonly context?: Context;
  readonly resolvers?: ResolverRegistry<FieldResolver<Context>>;
  readonly plainResolvers?: ResolverRegistry<PlainFieldResolver<Context>>;
  readonly fallbackResolver?: FieldResolver<Context>;
  readonly batchResolvers?: ResolverRegistry<BatchResolver<Context>>;
  readonly abstractResolvers?: ResolverRegistry<AbstractResolver<Context>>;
  readonly signal?: AbortSignal;
}

const failureTag = Symbol('field failure');
interface FieldFailure {
  readonly [failureTag]: true;
  readonly cause: unknown;
}

export function fieldFailure(cause: unknown): FieldFailure {
  return { [failureTag]: true, cause };
}

export function isFieldFailure(value: unknown): value is FieldFailure {
  return value !== null && typeof value === 'object' && failureTag in value;
}

const lazyTag = Symbol('lazy field value');
export type Loader<Key, Context = unknown> =
  (keys: readonly Key[], context: Context, signal: AbortSignal) => PromiseOrValue<readonly unknown[]>;

export interface LazyValue<Key, Context = unknown> {
  readonly [lazyTag]: true;
  readonly loader: Loader<Key, Context>;
  readonly key: Key;
}

export function lazy<Key, Context = unknown>(loader: Loader<Key, Context>, key: Key): LazyValue<Key, Context> {
  return { [lazyTag]: true, loader, key };
}

export function isLazy<Context>(value: unknown): value is LazyValue<unknown, Context> {
  return value !== null && typeof value === 'object' && lazyTag in value;
}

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

export function pending<T>(value: PromiseOrValue<T>): value is PromiseLike<T> {
  return value !== null && (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function';
}

export function message(cause: unknown): string {
  if (cause !== null && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return typeof cause === 'string' ? cause : 'A resolver raised an execution error.';
}
