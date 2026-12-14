// @ref LLP 0010#scope
import type { Directive, TypeRef } from '@gqqql/ast';
import { formatError, type ResponseError } from '@gqqql/errors';
import type { Object as ObjectType } from '@gqqql/schema/internal';
import type { ArgumentCoercionPlan } from '@gqqql/values';
import { compileArgumentCoercion } from '@gqqql/values/internal';
import { StreamCancellation } from './stream';
import { MappedList } from './resolver-values';
import { Engine, type Coercion, type CollectedFields } from './engine';
import { collectIncrementalFields, scopedVariables, type DeferredSelection, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';
import {
  message, pending, quiet, type Arguments, type PromiseOrValue, type ResolverOptions, type ResponsePath,
} from './resolvers';
import type {
  CompletedResult, ExecutionResult, GraphQLResult, IncrementalPatch, IncrementalPayload, PendingResult, SubsequentIncrementalPayload,
} from './response';
import { deadlineExceeded, fieldTimeout, hasTimeout, inputDeadlineExceeded, operationDeadline, type DeadlineOptions, ExecutionDeadline } from './deadline';

type Read = IteratorResult<unknown>;
type Source = Iterator<unknown> | AsyncIterator<unknown>;
type Selection = ReturnType<typeof collectIncrementalFields>;

function discardRead(item: Read): void {
  try {
    if (!item.done) quiet(item.value);
  } catch {
  }
}

export interface SourceScope {
  readonly parent: SourceScope | undefined;
  readonly required: boolean;
}

class ListCursor {
  done = false;

  constructor(
    private readonly source: Source,
    readonly alive: () => boolean,
    readonly scope: SourceScope,
    private remaining?: number,
  ) {}

  read(): PromiseOrValue<Read> {
    if (this.done || this.remaining === 0) {
      this.done = true;
      return { done: true, value: undefined };
    }
    const result = this.source.next();
    return pending(result) ? Promise.resolve(result).then(read => this.accept(read)) : this.accept(result);
  }

  private accept(read: Read): Read {
    if (read.done) this.done = true;
    else if (this.remaining !== undefined) this.remaining--;
    return read;
  }

  hasRemainder(): boolean {
    if (this.remaining === 0) this.done = true;
    return !this.done;
  }

  close(): void {
    if (this.done) return;
    this.done = true;
    try {
      const result = this.source.return?.();
      if (pending(result)) void Promise.resolve(result).catch(() => undefined);
    } catch {
    }
  }
}

interface PayloadRead {
  resolve(result: IteratorResult<IncrementalPayload>): void;
  reject(error: unknown): void;
  next?: PayloadRead;
}

interface WorkResult {
  readonly patch?: IncrementalPatch;
  readonly complete: boolean;
  readonly errors?: readonly ResponseError[];
  readonly invalidate?: ResponsePath;
  readonly timedOut?: boolean;
}

interface Work {
  readonly id: string;
  readonly path: ResponsePath;
  readonly label: string | undefined;
  readonly alive: () => boolean;
  readonly advance: (id: string) => PromiseOrValue<WorkResult>;
  readonly timeout: (id: string) => WorkResult;
  readonly cursor?: ListCursor;
  announced: boolean;
}

const end = { done: true, value: undefined } as const;

function byPath(prefix: ResponsePath, path: ResponsePath): boolean {
  return prefix.length <= path.length && prefix.every((key, index) => path[index] === key);
}

export class IncrementalDelivery<Context> {
  readonly cancellation = new StreamCancellation();
  private readonly work = new Map<string, Work>();
  private readonly sources = new Set<ListCursor>();
  private sourcesByBoundary?: Map<SourceScope, Set<ListCursor>>;
  private directivePlans?: WeakMap<Directive, ArgumentCoercionPlan>;
  private selections?: WeakMap<SelectionScope, WeakMap<ObjectType, Selection>>;
  private nextId = 0;
  private readonly unannounced: Work[] = [];
  private head?: PayloadRead;
  private tail?: PayloadRead;
  private readonly deadline: ExecutionDeadline | undefined;

  constructor(
    private readonly plan: OperationPlan,
    private readonly options: ResolverOptions<Context> & DeadlineOptions,
    private readonly variables: Arguments,
    private readonly coercion: Coercion,
    private readonly inline: boolean,
    private readonly parent?: StreamCancellation,
  ) {
    const deadline = options[operationDeadline];
    if (typeof deadline === 'number') options[operationDeadline] = this.deadline = new ExecutionDeadline(options.signal, deadline);
    else this.deadline = deadline;
    if (parent) parent.add(this.abort);
    else if (options.signal?.aborted) this.abort();
    else options.signal?.addEventListener('abort', this.abort, { once: true });
  }

  get partition(): boolean { return !this.inline && this.plan.operation.operation === 'query'; }

  collect(scope: SelectionScope, type: ObjectType): Selection {
    const scopes = this.selections ??= new WeakMap();
    let concrete = scopes.get(scope);
    if (!concrete) scopes.set(scope, concrete = new WeakMap());
    let selection = concrete.get(type);
    if (!selection) concrete.set(type, selection = collectIncrementalFields(this.plan, scope, type, this.variables));
    return selection;
  }

  private engine(basePath?: ResponsePath, boundary?: ResponsePath): Engine<Context> {
    return new Engine(this.plan, this.options, this.variables, this.coercion, this.cancellation, this, basePath, boundary);
  }

  run(root: unknown): PromiseOrValue<GraphQLResult | AsyncIterableIterator<IncrementalPayload>> {
    try {
      const result = this.engine().run(root);
      return pending(result) ? Promise.resolve(result).then(
        value => this.finishInitial(value),
        cause => { this.abort(); throw cause; },
      ) : this.finishInitial(result);
    } catch (cause) {
      this.abort();
      throw cause;
    }
  }

  runSubscriptionEvent(source: unknown, fields: CollectedFields): PromiseOrValue<ExecutionResult> {
    try {
      const result = this.engine().runSubscriptionEvent(source, fields);
      if (pending(result)) return Promise.resolve(result).finally(this.abort);
      this.abort();
      return result;
    } catch (cause) {
      this.abort();
      throw cause;
    }
  }

  streamOptions(field: FieldPlan): { initialCount: number; label?: string } | undefined {
    const directive = field.node.directives.find(value => value.name === 'stream');
    if (!directive) return undefined;
    const plans = this.directivePlans ??= new WeakMap();
    let plan = plans.get(directive);
    if (!plan) {
      const definition = this.plan.schema.directives.get('stream')!;
      plan = compileArgumentCoercion(this.plan.schema, definition.arguments, directive.arguments);
      plans.set(directive, plan);
    }
    const result = plan.coerce(scopedVariables(this.plan, field, this.variables));
    if (!result.ok) throw result.error;
    if (result.value.if === false) return undefined;
    const initialCount = result.value.initialCount as number;
    if (initialCount < 0) throw new Error('The @stream initialCount must be non-negative.');
    if (!this.partition || field.streamSuppressed) return undefined;
    return { initialCount, label: typeof result.value.label === 'string' ? result.value.label : undefined };
  }

  source(value: NonNullable<unknown>, alive: () => boolean, synchronous: boolean, scope: SourceScope): ListCursor | undefined {
    if (typeof value !== 'object') return undefined;
    const iterable = value as Partial<AsyncIterable<unknown> & Iterable<unknown>>;
    const asyncIterator = iterable[Symbol.asyncIterator];
    const iterator = synchronous ? iterable[Symbol.iterator] : undefined;
    let cursor: ListCursor;
    if (typeof asyncIterator === 'function') {
      cursor = new ListCursor(asyncIterator.call(iterable), alive, scope);
    } else if (typeof iterator === 'function') {
      const source = value instanceof MappedList ? value.source : value;
      const remaining = Array.isArray(source) &&
        (source === value ? iterator : source[Symbol.iterator]) === Array.prototype[Symbol.iterator] ? source.length : undefined;
      cursor = new ListCursor(iterator.call(iterable), alive, scope, remaining);
    } else {
      return undefined;
    }
    quiet(value);
    this.sources.add(cursor);
    const index = this.sourcesByBoundary ??= new Map();
    for (let boundary: SourceScope | undefined = scope; boundary?.parent; boundary = boundary.parent) {
      if (boundary.required) continue;
      let cursors = index.get(boundary);
      if (!cursors) index.set(boundary, cursors = new Set());
      cursors.add(cursor);
    }
    return cursor;
  }

  release(cursor: ListCursor): void {
    if (this.sources.delete(cursor)) {
      const index = this.sourcesByBoundary!;
      for (let boundary: SourceScope | undefined = cursor.scope; boundary?.parent; boundary = boundary.parent) {
        if (boundary.required) continue;
        const cursors = index.get(boundary);
        if (cursors?.delete(cursor) && !cursors.size) index.delete(boundary);
      }
    }
    cursor.close();
  }

  discardSources(boundary: SourceScope): void {
    const cursors = this.sourcesByBoundary?.get(boundary);
    if (cursors) for (const cursor of cursors) this.release(cursor);
  }

  discardDeadSources(): void {
    for (const source of this.sources) if (!source.alive()) this.release(source);
  }

  defer(selection: DeferredSelection, type: ObjectType, value: unknown, alive: () => boolean,
    path: ResponsePath, boundary: ResponsePath): void {
    const finish = (id: string, result: ExecutionResult): WorkResult => {
      const { data, errors } = result;
      const timedOut = hasTimeout(result);
      if (data === null) return { complete: true, errors, invalidate: boundary, timedOut };
      return { complete: true, patch: errors ? { id, data, errors } : { id, data }, timedOut };
    };
    this.add(path, selection.label, alive, id => {
      const result = this.engine(path, boundary).runScope(value, selection.scope, type);
      return pending(result) ? Promise.resolve(result).then(value => finish(id, value)) : finish(id, result);
    }, id => {
      const fields = this.collect(selection.scope, type).fields;
      const errors = fields.map(field => fieldTimeout([...path, field.responseKey]));
      if (fields.some(field => !field.nullable)) return { complete: true, errors, invalidate: boundary };
      const data: Record<string, unknown> = Object.create(null);
      for (const field of fields) data[field.responseKey] = null;
      return { complete: true, patch: { id, data, errors } };
    });
  }

  stream(field: FieldPlan, type: TypeRef, args: Arguments, cursor: ListCursor, start: number, label: string | undefined,
    path: ResponsePath, boundary: ResponsePath): void {
    let index = start;
    const failed = (cause: unknown): WorkResult => {
      if (cause === deadlineExceeded) return { complete: true, timedOut: true, errors: [fieldTimeout([...path, index])] };
      return {
        complete: true,
        invalidate: boundary,
        errors: [formatError({ message: message(cause), coordinate: field.coordinate, path, cause })],
      };
    };
    const finish = (id: string, result: ExecutionResult): WorkResult => {
      const { data, errors } = result;
      const timedOut = hasTimeout(result);
      if (data === null) return { complete: true, errors, invalidate: boundary, timedOut };
      const subPath = [index++];
      const items = [data.item];
      return { complete: timedOut, timedOut, patch: errors ? { id, subPath, items, errors } : { id, subPath, items } };
    };
    const complete = (id: string, item: Read): PromiseOrValue<WorkResult> => {
      if (item.done) return { complete: true };
      if (this.cancellation.aborted) {
        quiet(item.value);
        return { complete: true };
      }
      const result = this.engine(path, boundary).runItem(field, type, args, index, item.value);
      return pending(result) ? Promise.resolve(result).then(value => finish(id, value)) : finish(id, result);
    };
    this.add(path, label, cursor.alive, id => {
      let item: PromiseOrValue<Read>;
      try {
        item = cursor.read();
        if (this.deadline) item = this.deadline.wait(item, discardRead);
        if (pending(item)) return Promise.resolve(item).then(value => complete(id, value), failed);
      } catch (cause) {
        return failed(cause);
      }
      return complete(id, item);
    }, () => ({ complete: true, errors: [fieldTimeout([...path, index])] }), cursor);
  }

  private add(path: ResponsePath, label: string | undefined, alive: () => boolean,
    advance: Work['advance'], timeout: Work['timeout'], cursor?: ListCursor): void {
    const id = String(this.nextId++);
    const work = { id, path, label, alive, advance, timeout, cursor, announced: false };
    this.work.set(id, work);
    this.unannounced.push(work);
  }

  private remove(id: string, work: Work): void {
    this.work.delete(id);
    if (work.cursor) this.release(work.cursor);
  }

  private changes(completed: CompletedResult[], invalidate?: ResponsePath): PendingResult[] | undefined {
    if (!this.unannounced.length && !invalidate) return;
    let pending: PendingResult[] | undefined;
    for (const work of invalidate ? this.work.values() : this.unannounced) {
      const { id } = work;
      if (!work.alive() || (invalidate && byPath(invalidate, work.path))) {
        this.remove(id, work);
        if (work.announced) completed.push({ id });
      } else if (!work.announced) {
        work.announced = true;
        const { path, label } = work;
        (pending ??= []).push(label === undefined ? { id, path } : { id, path, label });
      }
    }
    this.unannounced.length = 0;
    return pending;
  }

  private finishInitial(result: ExecutionResult): GraphQLResult | AsyncIterableIterator<IncrementalPayload> {
    if (hasTimeout(result)) {
      let { data } = result;
      const errors = [...result.errors!];
      const at = (path: ResponsePath) => {
        let target: unknown = data;
        for (const key of path) {
          if (target === null || typeof target !== 'object') return;
          target = (target as Record<string | number, unknown>)[key];
        }
        if (target !== null && typeof target === 'object') return target as Record<string | number, unknown>;
      };
      for (const work of this.work.values()) {
        if (!work.alive()) continue;
        const { patch, errors: completion, invalidate } = this.timeoutWork(work);
        if (completion) errors.push(...completion);
        if (patch?.errors) errors.push(...patch.errors);
        if (invalidate !== undefined) {
          const key = invalidate.at(-1);
          if (key === undefined) data = null;
          else {
            const target = at(invalidate.slice(0, -1));
            if (target) target[key] = null;
          }
        } else if (patch?.data) {
          const target = at(work.path);
          if (target) Object.assign(target, patch.data);
        }
      }
      this.abort();
      return { data, errors };
    }
    this.discardDeadSources();
    const announcements = this.changes([]);
    if (!announcements || this.cancellation.aborted) {
      this.abort();
      return result;
    }

    let initial: IncrementalPayload | undefined = { ...result, pending: announcements, hasNext: true };
    const finish = (payload: IteratorResult<IncrementalPayload>) => {
      const read = this.head;
      if (!read) return;
      this.head = read.next;
      read.resolve(payload);
      if (!this.head) this.tail = undefined;
      if (payload.done || !payload.value.hasNext) this.abort();
      else if (this.head) queueMicrotask(advance);
    };
    const reject = (error: unknown) => {
      if (!this.head) return;
      this.head.reject(error);
      this.head = this.head.next;
      this.abort();
    };
    const advance = () => {
      if (!this.head) return;
      if (initial) {
        const value = initial;
        initial = undefined;
        finish({ done: false, value });
        return;
      }
      const work = this.work.values().next().value!;
      try {
        if (this.deadline?.expired()) {
          finish({ done: false, value: this.completeTimedOut([], []) });
          return;
        }
        const outcome = work.advance(work.id);
        if (pending(outcome)) {
          Promise.resolve(outcome).then(
            result => this.publish(work, result),
            cause => this.failed(work, cause),
          ).then(finish, reject);
        } else finish(this.publish(work, outcome));
      } catch (cause) {
        try { finish(this.failed(work, cause)); } catch (error) { reject(error); }
      }
    };

    const iterator: AsyncIterableIterator<IncrementalPayload> = {
      [Symbol.asyncIterator]() { return iterator; },
      next: () => {
        if (this.cancellation.aborted) return Promise.resolve(end);
        return new Promise<IteratorResult<IncrementalPayload>>((resolve, reject) => {
          const read = { resolve, reject };
          if (this.tail) this.tail.next = read;
          else {
            this.head = read;
            queueMicrotask(advance);
          }
          this.tail = read;
        });
      },
      return: async () => { initial = undefined; this.abort(); return end; },
    };
    return iterator;
  }

  private failed(work: Work, cause: unknown): IteratorResult<IncrementalPayload> {
    if (this.cancellation.aborted) return end;
    if (cause !== inputDeadlineExceeded) throw cause;
    return this.publish(work, { ...this.timeoutWork(work), timedOut: true });
  }

  private publish(work: Work, outcome: WorkResult): IteratorResult<IncrementalPayload> {
    if (this.cancellation.aborted) return end;
    const { id } = work;
    const completed: CompletedResult[] = [];
    if (outcome.complete) {
      this.remove(id, work);
      completed.push(outcome.errors ? { id, errors: outcome.errors } : { id });
    } else {
      this.work.delete(id);
      this.work.set(id, work);
    }
    if (outcome.timedOut) {
      return { done: false, value: this.completeTimedOut(
        completed, outcome.patch ? [outcome.patch] : [], outcome.invalidate,
      ) };
    }
    const pending = this.changes(completed, outcome.invalidate);
    const hasNext = this.work.size !== 0;
    const value: { -readonly [K in keyof SubsequentIncrementalPayload]: SubsequentIncrementalPayload[K] } = { hasNext };
    if (pending) value.pending = pending;
    if (outcome.patch) value.incremental = [outcome.patch];
    if (completed.length) value.completed = completed;
    return { done: false, value };
  }

  private timeoutWork(work: Work): WorkResult {
    try {
      return work.timeout(work.id);
    } catch {
      return { complete: true, errors: [fieldTimeout(work.path)] };
    }
  }

  private completeTimedOut(completed: CompletedResult[], patches: IncrementalPatch[], invalidate?: ResponsePath): IncrementalPayload {
    const invalidations: ResponsePath[] = invalidate ? [invalidate] : [];
    for (const work of this.work.values()) {
      if (!work.announced) continue;
      if (!work.alive() || invalidations.some(path => byPath(path, work.path))) {
        completed.push({ id: work.id });
        continue;
      }
      const { errors, patch, invalidate } = this.timeoutWork(work);
      if (invalidate) invalidations.push(invalidate);
      if (patch) patches.push(patch);
      completed.push(errors?.length ? { id: work.id, errors } : { id: work.id });
    }
    return patches.length ? { hasNext: false, incremental: patches, completed } : { hasNext: false, completed };
  }

  private abort = (): void => {
    if (this.cancellation.aborted) return;
    this.deadline?.stop();
    if (this.parent) this.parent.delete(this.abort);
    else this.options.signal?.removeEventListener('abort', this.abort);
    this.cancellation.abort(this.parent?.aborted ? this.parent.reason : this.options.signal?.reason);
    while (this.head) {
      this.head.resolve(end);
      this.head = this.head.next;
    }
    this.tail = undefined;
    for (const source of this.sources) this.release(source);
    this.work.clear();
    this.unannounced.length = 0;
  };
}
