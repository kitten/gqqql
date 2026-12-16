/** A value available immediately or through a promise-like object. */
export type PromiseOrValue<T> = T | PromiseLike<T>;

const failureTag = Symbol.for('@gqqql/execution/v1/field-failure');
/** A failure at a single field or list item. */
export interface FieldFailure {
  readonly [failureTag]: true;
  readonly cause: unknown;
}

/** Wraps a cause as a failure for one field or batch entry. */
export function fieldFailure(cause: unknown): FieldFailure {
  return { [failureTag]: true, cause };
}

export function isFieldFailure(value: unknown): value is FieldFailure {
  return value !== null && typeof value === 'object' && failureTag in value;
}

export function failureCause(value: FieldFailure): unknown {
  return value[failureTag] === true && 'cause' in value
    ? value.cause
    : new TypeError('Invalid field failure.');
}

const lazyTag = Symbol.for('@gqqql/execution/v1/lazy-value');
const loaderTag = Symbol.for('@gqqql/execution/v1/loader');
const lazySelect = Symbol.for('@gqqql/execution/v1/lazy-select');
declare const lazyResult: unique symbol;
/** Fetches a batch of values or failures in key order. */
export type Loader<Key, Context = unknown, Result = unknown> = (
  keys: readonly Key[],
  context: Context,
  signal: AbortSignal,
) => PromiseOrValue<readonly (Result | FieldFailure)[]>;

/** A batch loader with a `load` method for looking up individual keys. */
export interface LoaderHandle<Key, Context = unknown, Result = unknown> {
  readonly batch: Loader<Key, Context, Result>;
  load(key: Key): LazyValue<Key, Context, Awaited<Result>>;
  load<Selected>(
    key: Key,
    select: (value: Awaited<Result>) => Selected,
  ): LazyValue<Key, Context, Awaited<Selected>>;
}
/** A batch function or loader handle used for lazy lookups. */
export type LoaderSource<Key, Context = unknown, Result = unknown> =
  | Loader<Key, Context, Result>
  | LoaderHandle<Key, Context, Result>;
/** Batch function and cache settings for a loader. */
export interface LoaderOptions<Key, Context, Result, CacheKey = Key> {
  readonly batch: Loader<Key, Context, Result>;
  readonly cacheKey?: (key: Key) => CacheKey;
  readonly cache?: boolean;
}
/** Identifies object keys and fetches their corresponding objects in batches. */
export interface ObjectLoader<Context = unknown> {
  readonly loader: LoaderSource<any, Context, unknown>;
  readonly isKey: (value: unknown) => boolean;
}
/** A keyed lookup that the executor can batch with other lookups. */
export interface LazyValue<Key, Context = unknown, Result = unknown> {
  readonly [lazyTag]: true;
  readonly [lazyResult]?: Result;
  readonly loader: LoaderSource<Key, Context, unknown>;
  readonly key: Key;
  readonly [lazySelect]?: (value: unknown) => unknown;
}

/** Creates a lazy lookup that can select part of the loaded value. */
export function lazy<Key, Context = unknown, Result = unknown>(
  loader: LoaderSource<Key, Context, Result>,
  key: NoInfer<Key>,
): LazyValue<Key, Context, Awaited<Result>>;
export function lazy<Key, Context = unknown, Result = unknown, Selected = unknown>(
  loader: LoaderSource<Key, Context, Result>,
  key: NoInfer<Key>,
  select: (value: Awaited<Result>) => Selected,
): LazyValue<Key, Context, Awaited<Selected>>;
export function lazy<Key, Context = unknown, Result = unknown>(
  loader: LoaderSource<Key, Context, Result>,
  key: NoInfer<Key>,
  select?: (value: Awaited<Result>) => unknown,
): LazyValue<Key, Context> {
  return {
    [lazyTag]: true,
    loader,
    key,
    [lazySelect]: select as ((value: unknown) => unknown) | undefined,
  };
}

export function getLazySelect<Key, Context>(
  value: LazyValue<Key, Context>,
): ((value: unknown) => unknown) | undefined {
  return value[lazySelect];
}

/** Creates a batch loader with optional caching and custom cache keys. */
export function createLoader<Key, Context, Result, CacheKey = Key>(
  options: LoaderOptions<Key, Context, Result, CacheKey>,
): LoaderHandle<Key, Context, Result> {
  const configuration = { cache: options.cache !== false, cacheKey: options.cacheKey };
  function load(key: Key): LazyValue<Key, Context, Awaited<Result>>;
  function load<Selected>(
    key: Key,
    select: (value: Awaited<Result>) => Selected,
  ): LazyValue<Key, Context, Awaited<Selected>>;
  function load(key: Key, select?: (value: Awaited<Result>) => unknown): LazyValue<Key, Context> {
    return select ? lazy(handle, key, select) : lazy(handle, key);
  }
  const handle = { [loaderTag]: configuration, batch: options.batch, load } as const;
  return handle;
}

export function loaderConfiguration<Key, Context>(
  source: LoaderSource<Key, Context>,
): { readonly cache: boolean; readonly cacheKey?: (key: Key) => unknown } | undefined {
  return typeof source === 'object' && source !== null && loaderTag in source
    ? (source[loaderTag] as { readonly cache: boolean; readonly cacheKey?: (key: Key) => unknown })
    : undefined;
}

const missingResult = Symbol('missing result');

/** Orders rows by the requested keys and returns a field failure for each missing row by default. */
export function orderResults<
  Key,
  Result,
  CacheKey = Key,
  Missing extends Result | FieldFailure | null = Result | FieldFailure | null,
>(
  keys: readonly Key[],
  values: Iterable<Result>,
  keyOf: (value: Result) => Key,
  options: { readonly cacheKey?: (key: Key) => CacheKey; readonly missing: (key: Key) => Missing },
): readonly (Result | Missing)[];
export function orderResults<
  Key,
  Result,
  CacheKey = Key,
  Missing extends Result | FieldFailure | null = Result | FieldFailure,
>(
  keys: readonly Key[],
  values: Iterable<Result>,
  keyOf: (value: Result) => Key,
  options?: {
    readonly cacheKey?: (key: Key) => CacheKey;
    readonly missing?: (key: Key) => Missing;
  },
): readonly (Result | Missing | FieldFailure)[];
export function orderResults<Key, Result, CacheKey = Key>(
  keys: readonly Key[],
  values: Iterable<Result>,
  keyOf: (value: Result) => Key,
  options?: {
    readonly cacheKey?: (key: Key) => CacheKey;
    readonly missing?: (key: Key) => Result | FieldFailure | null;
  },
): readonly (Result | FieldFailure | null)[] {
  const normalize = options?.cacheKey;
  const normalized = normalize && new Array<Key | CacheKey>(keys.length);
  const rows = new Map<Key | CacheKey, Result | typeof missingResult>();
  for (let index = 0; index < keys.length; index++) {
    if (!(index in keys)) continue;
    const key = normalize ? normalize(keys[index]) : keys[index];
    if (normalized) normalized[index] = key;
    rows.set(key, missingResult);
  }

  for (const value of values) {
    const raw = keyOf(value);
    const key = normalize ? normalize(raw) : raw;
    const existing = rows.get(key);
    if (existing === undefined && !rows.has(key)) continue;
    if (existing !== missingResult) throw new TypeError('Duplicate result key.');
    rows.set(key, value);
  }

  const results = new Array<Result | FieldFailure | null>(keys.length);
  const requested = normalized ?? keys;
  for (let index = 0; index < keys.length; index++) {
    if (!(index in keys)) continue;
    const row = rows.get(requested[index])!;
    results[index] =
      row !== missingResult
        ? row
        : options?.missing
          ? options.missing(keys[index])
          : fieldFailure(new TypeError('No result for loader key.'));
  }

  return results;
}

export function isLazy<Context>(value: unknown): value is LazyValue<unknown, Context> {
  return value !== null && typeof value === 'object' && lazyTag in value;
}

export function validateLazy<Key, Context>(value: LazyValue<Key, Context>): void {
  if (value[lazyTag] !== true || !('loader' in value) || !('key' in value)) {
    throw new TypeError('Invalid lazy value.');
  }
  const source = value.loader;
  if (typeof source !== 'function') {
    if (
      source === null ||
      typeof source !== 'object' ||
      typeof source.batch !== 'function' ||
      typeof source.load !== 'function'
    ) {
      throw new TypeError('Invalid lazy loader.');
    }
    if (loaderTag in source) {
      const configuration = loaderConfiguration(source);
      if (
        !configuration ||
        typeof configuration.cache !== 'boolean' ||
        (configuration.cacheKey !== undefined && typeof configuration.cacheKey !== 'function')
      ) {
        throw new TypeError('Invalid loader configuration.');
      }
    }
  }
  const select = value[lazySelect];
  if (select !== undefined && typeof select !== 'function') {
    throw new TypeError('Invalid lazy projection.');
  }
}

export class MappedList {
  constructor(
    readonly source: Iterable<unknown>,
    private readonly convert: (entry: unknown) => unknown,
  ) {}

  [Symbol.iterator](): Iterator<unknown> {
    const list = this;
    let iterator: Iterator<unknown> | undefined;
    let next: Iterator<unknown>['next'];
    let done = false;
    return {
      next() {
        if (done) return { done: true, value: undefined };
        done = true;
        if (!iterator) {
          iterator = list.source[Symbol.iterator]();
          next = iterator.next;
        }
        const step = Reflect.apply(next, iterator, []);
        if (Object(step) !== step) throw new TypeError('Invalid iterator result.');
        if (step.done) return { done: true, value: undefined };

        const entry = step.value;
        try {
          const value = list.convert(entry);
          done = false;
          return { done: false, value };
        } catch (cause) {
          try {
            iterator.return?.();
          } catch {}
          throw cause;
        }
      },
      return() {
        if (!done) {
          done = true;
          iterator?.return?.();
        }
        return { done: true, value: undefined };
      },
    };
  }
}

const ignore = () => {};

// @ref LLP 0009#discarded-resolver-values
export function quiet(value: unknown, depth = 1): void {
  try {
    if (value instanceof MappedList) value = value.source;
    if (depth > 0 && Array.isArray(value)) {
      const length = value.length;
      if (typeof length === 'number' && length >>> 0 === length) {
        for (let index = 0; index < length; index++) {
          quietEntry(value, index, depth - 1);
        }
      }
    } else if (value instanceof Promise) {
      void Promise.prototype.then.call(
        value,
        depth > 0
          ? result => {
              quiet(result, depth);
            }
          : undefined,
        ignore,
      );
    }
  } catch {}
}

export function quietEntry(entries: readonly unknown[], index: number, depth = 1): void {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(entries, index);
    if (descriptor && 'value' in descriptor) quiet(descriptor.value, depth);
  } catch {}
}

export function pending<T>(value: PromiseOrValue<T>, depth = 1): value is PromiseLike<T> {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false;
  try {
    return typeof (value as PromiseLike<T>).then === 'function';
  } catch (cause) {
    quiet(value, depth);
    throw cause;
  }
}
