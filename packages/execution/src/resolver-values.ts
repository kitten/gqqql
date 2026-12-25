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

function parseArrayIndex(key: string): number {
  const len = key.length;
  if (len === 0 || len > 10) return -1;

  const first = key.charCodeAt(0);
  if (first < 48 || first > 57) return -1;
  if (len > 1 && first === 48) return -1;

  let index = first - 48;
  for (let i = 1; i < len; i++) {
    const code = key.charCodeAt(i);
    if (code < 48 || code > 57) return -1;
    index = index * 10 + (code - 48);
  }

  return index < 0xffffffff ? index : -1;
}

const directQuietLength = 1024;
const maxFallbackQuietLength = 1024;
const nativeThenSource = Function.prototype.toString.call(Promise.prototype.then);

function isNativeThen(then: unknown): boolean {
  if (then === Promise.prototype.then) return true;
  if (typeof then !== 'function') return false;
  try {
    return Function.prototype.toString.call(then) === nativeThenSource;
  } catch {
    return false;
  }
}

export interface DiscardedLists {
  readonly claimed: WeakSet<object>;
  readonly nested: boolean;
}

// @ref LLP 0009#discarded-resolver-values
function cursorMethod(value: object, key: PropertyKey): unknown {
  // NOTE(@kitten): Native async generators inherit Symbol.asyncIterator three levels up.
  let owner: object | null = value;
  for (let level = 0; owner && level <= 3; level++) {
    if (Object.hasOwn(owner, key)) return quietEntry(owner, key, -1);
    owner = Object.getPrototypeOf(owner);
  }
  return undefined;
}

function closeDiscardedList(value: object, claimed: WeakSet<object>): void {
  if (
    claimed.has(value) ||
    typeof cursorMethod(value, Symbol.asyncIterator) !== 'function' ||
    typeof cursorMethod(value, 'next') !== 'function'
  ) {
    return;
  }
  const close = cursorMethod(value, 'return');
  if (typeof close !== 'function') return;
  claimed.add(value);
  void Promise.resolve(Reflect.apply(close, value, [])).catch(ignore);
}

function quietValue(
  value: unknown,
  depth: number,
  seen?: WeakMap<object, number>,
  lists?: DiscardedLists,
): void {
  try {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return;
    if (depth > 0 && Array.isArray(value)) {
      if (seen) {
        const previous = seen.get(value);
        if (previous !== undefined && previous >= depth) return;
        seen.set(value, depth);
      }
      const ownLength = quietEntry(value, 'length', -1);
      const validLength = typeof ownLength === 'number' && ownLength >>> 0 === ownLength;
      if (validLength && ownLength > 0 && ownLength <= directQuietLength) {
        for (let index = 0; index < ownLength; index++) {
          quietEntry(value, index, depth - 1, seen, lists);
        }
      } else {
        let keys: string[] | undefined;
        try {
          keys = Object.getOwnPropertyNames(value);
        } catch {}
        if (keys) {
          for (let i = 0; i < keys.length; i++) {
            const index = parseArrayIndex(keys[i]);
            if (index >= 0) quietEntry(value, index, depth - 1, seen, lists);
          }
        } else {
          const limit = validLength
            ? Math.min(ownLength, maxFallbackQuietLength)
            : directQuietLength;
          for (let index = 0; index < limit; index++) {
            quietEntry(value, index, depth - 1, seen, lists);
          }
        }
      }
      if (lists && depth === 1) closeDiscardedList(value, lists.claimed);
      return;
    }
    if (value instanceof MappedList) {
      quietValue(value.source, depth, seen, lists);
      return;
    }
    if (value instanceof Promise) {
      if (seen) {
        const previous = seen.get(value);
        if (previous !== undefined && previous >= depth) return;
        seen.set(value, depth);
      }
      void Promise.prototype.then.call(
        value,
        depth > 0 || lists?.nested
          ? result => {
              quietValue(result, depth, seen, lists);
            }
          : undefined,
        ignore,
      );
    } else if (
      lists &&
      (depth === 1 || (depth === 0 && lists.nested)) &&
      typeof value === 'object'
    ) {
      closeDiscardedList(value, lists.claimed);
    }
  } catch {}
}

// @ref LLP 0009#discarded-resolver-values
export function quiet(value: unknown, depth = 1, lists?: DiscardedLists): void {
  quietValue(value, depth, depth > 1 || lists?.nested ? new WeakMap() : undefined, lists);
}

export function quietEntry(
  entries: object,
  index: PropertyKey,
  depth = 1,
  seen?: WeakMap<object, number>,
  lists?: DiscardedLists,
): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(entries, index);
    if (descriptor && 'value' in descriptor) {
      if (depth >= 0) quietValue(descriptor.value, depth, seen, lists);
      return descriptor.value;
    }
  } catch {}
  return undefined;
}

let captureThen = false;
let capturedThen: ((...args: never[]) => unknown) | undefined;

// @ref LLP 0009#discarded-resolver-values
export function pending<T>(
  value: PromiseOrValue<T>,
  depth: number | false = 1,
): value is PromiseLike<T> {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false;
  try {
    const then = (value as PromiseLike<T>).then;
    if (typeof then !== 'function') return false;
    if (captureThen) capturedThen = then as (...args: never[]) => unknown;
    return true;
  } catch (cause) {
    if (depth !== false) quiet(value, depth);
    throw cause;
  }
}

function capturePending(
  value: unknown,
  depth: number,
): ((...args: never[]) => unknown) | undefined {
  const previous = captureThen;
  captureThen = true;
  try {
    return pending(value, depth) ? capturedThen : undefined;
  } finally {
    captureThen = previous;
    capturedThen = undefined;
  }
}

export function pendingPromise<T, U>(
  value: PromiseOrValue<T>,
  map: (resolved: T) => U,
  depth = 1,
  onReject?: (candidate: unknown) => void,
): Promise<U> | undefined {
  const firstThen = capturePending(value, depth);
  if (!firstThen) return undefined;

  if (firstThen === Promise.prototype.then && value instanceof Promise) {
    let nativeCtor = false;
    try {
      nativeCtor = (value as { constructor?: unknown }).constructor === Promise;
    } catch (cause) {
      try {
        Promise.prototype.then.call(value, undefined, ignore);
      } catch {}
      onReject?.(value);
      return Promise.reject(cause);
    }
    if (nativeCtor) {
      return Promise.prototype.then.call(
        value,
        onReject
          ? (resolved: T) => {
              try {
                return map(resolved);
              } catch (cause) {
                onReject(value);
                throw cause;
              }
            }
          : map,
        onReject
          ? (cause: unknown) => {
              onReject(value);
              throw cause;
            }
          : undefined,
      ) as Promise<U>;
    }
  }

  return new Promise<U>((resolve, reject) => {
    const ancestors = new Set<unknown>();
    const failAll = (cause: unknown, extra?: unknown) => {
      if (extra !== undefined) onReject?.(extra);
      for (const candidate of ancestors) onReject?.(candidate);
      reject(cause);
    };
    const adopt = (candidate: unknown, knownThen?: (...args: never[]) => unknown): void => {
      if (ancestors.has(candidate)) {
        queueMicrotask(() => failAll(new TypeError('Chaining cycle detected for promise.')));
        return;
      }
      let then = knownThen;
      if (!then) {
        try {
          then = capturePending(candidate, depth);
        } catch (cause) {
          queueMicrotask(() => failAll(cause, candidate));
          return;
        }
        if (!then) {
          queueMicrotask(() => {
            try {
              resolve(map(candidate as T));
            } catch (cause) {
              failAll(cause);
            }
          });
          return;
        }
      }
      ancestors.add(candidate);

      let settled = false;
      const fail = (cause: unknown) => {
        if (settled) return;
        settled = true;
        failAll(cause);
      };
      const failDeferred = (cause: unknown) => {
        if (settled) return;
        settled = true;
        queueMicrotask(() => failAll(cause));
      };
      let isPromise = false;
      if (knownThen !== undefined) {
        try {
          isPromise = candidate instanceof Promise;
        } catch {}
      }
      let direct = false;
      if (knownThen !== undefined && (isPromise || isNativeThen(then))) {
        try {
          direct = (candidate as { constructor?: unknown }).constructor === Promise;
        } catch (cause) {
          try {
            Promise.prototype.then.call(candidate, undefined, ignore);
          } catch {}
          fail(cause);
          return;
        }
      }
      if (isNativeThen(then)) {
        const subscribeNative = () => {
          try {
            Promise.prototype.then.call(
              candidate,
              resolved => {
                if (settled) return;
                settled = true;
                const finish = () => {
                  try {
                    resolve(map(resolved as T));
                  } catch (cause) {
                    failAll(cause);
                  }
                };
                if (direct) finish();
                else queueMicrotask(finish);
              },
              direct ? fail : failDeferred,
            );
          } catch (cause) {
            if (direct) fail(cause);
            else failDeferred(cause);
          }
        };
        if (direct) subscribeNative();
        else queueMicrotask(subscribeNative);
        return;
      }
      queueMicrotask(() => {
        try {
          Reflect.apply(then, candidate, [
            (next: unknown) => {
              if (settled) return;
              settled = true;
              adopt(next);
            },
            failDeferred,
          ]);
        } catch (cause) {
          failDeferred(cause);
        }
      });
    };

    adopt(value, firstThen);
  });
}
