export type PromiseOrValue<T> = T | PromiseLike<T>;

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

export function pending<T>(value: PromiseOrValue<T>): value is PromiseLike<T> {
  return value !== null && (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function';
}
