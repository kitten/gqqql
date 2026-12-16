// @ref LLP 0010#scope
import { Kind, type Directive, type TypeRef } from '@gqqql/ast';
import { formatError, type ResponseError } from '@gqqql/errors';
import type { Object as ObjectType } from '@gqqql/schema/internal';
import type { ArgumentCoercionPlan } from '@gqqql/values';
import { compileArgumentCoercion } from '@gqqql/values/internal';
import { onAbort, StreamCancellation, type AbortSource } from './stream';
import {
  Engine,
  isAlive,
  type ListCursor,
  type Coercion,
  type CollectedFields,
  type Position,
} from './engine';
import { RecipeScope } from './operation-recipe';
import {
  collectIncrementalFields,
  scopedVariables,
  streamSuppressed,
  type DeferredSelection,
  type FieldPlan,
  type OperationPlan,
  type SelectionScope,
} from './plan';
import {
  fieldFailure,
  message,
  pending,
  quiet,
  type Arguments,
  type PromiseOrValue,
  type ResolverOptions,
  type ResponsePath,
} from './resolvers';
import type {
  CompletedResult,
  ExecutionResult,
  GraphQLResult,
  IncrementalPatch,
  IncrementalPayload,
  PendingResult,
  SubsequentIncrementalPayload,
} from './response';
import {
  deadlineError,
  deadlineExceeded,
  fieldTimeout,
  hasTimeout,
  operationDeadline,
  type DeadlineOptions,
  ExecutionDeadline,
} from './deadline';

type Read = IteratorResult<unknown>;
type SourceScope = ListCursor['scope'];
type Selection = ReturnType<typeof collectIncrementalFields>;

function discardRead(item: Read): void {
  try {
    if (!item.done) quiet(item.value);
  } catch {}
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
  id: string;
  readonly path: ResponsePath;
  readonly label: string | undefined;
  alive(): boolean;
  advance(id: string): PromiseOrValue<WorkResult>;
  timeout(id: string): WorkResult;
  readonly cursor?: ListCursor;
  announced: boolean;
}

function finishDefer(id: string, boundary: ResponsePath, result: ExecutionResult): WorkResult {
  const { data, errors } = result;
  const timedOut = hasTimeout(result);
  if (data === null) return { complete: true, errors, invalidate: boundary, timedOut };
  return { complete: true, patch: errors ? { id, data, errors } : { id, data }, timedOut };
}

class DeferWork<Context> implements Work {
  id = '';
  announced = false;
  readonly cursor = undefined;

  constructor(
    private readonly delivery: IncrementalDelivery<Context>,
    readonly path: ResponsePath,
    readonly label: string | undefined,
    private readonly selection: DeferredSelection,
    private readonly type: ObjectType,
    private readonly value: unknown,
    private readonly position: Position,
    private readonly boundary: ResponsePath,
  ) {}

  alive(): boolean {
    return isAlive(this.position);
  }

  advance(id: string): PromiseOrValue<WorkResult> {
    const result = this.delivery.runDeferred(
      this.path,
      this.boundary,
      this.value,
      this.selection.scope,
      this.type,
    );
    return pending(result)
      ? Promise.resolve(result).then(value => finishDefer(id, this.boundary, value))
      : finishDefer(id, this.boundary, result);
  }

  timeout(id: string): WorkResult {
    const fields = this.delivery.collect(this.selection.scope, this.type).fields;
    const errors = fields.map(field => fieldTimeout([...this.path, field.responseKey]));
    if (fields.some(field => !field.nullable)) {
      return { complete: true, errors, invalidate: this.boundary };
    }

    const data: Record<string, unknown> = Object.create(null);
    for (const field of fields) data[field.responseKey] = null;
    return { complete: true, patch: { id, data, errors } };
  }
}

class IncrementalIterator<Context> implements AsyncIterableIterator<IncrementalPayload> {
  private readonly onAdvance = (): void => this.advance();

  constructor(
    private readonly delivery: IncrementalDelivery<Context>,
    private initial: IncrementalPayload | undefined,
  ) {}

  [Symbol.asyncIterator](): AsyncIterableIterator<IncrementalPayload> {
    return this;
  }

  next(): Promise<IteratorResult<IncrementalPayload>> {
    if (this.delivery.cancellation.aborted) return Promise.resolve(end);
    return new Promise<IteratorResult<IncrementalPayload>>((resolve, reject) => {
      this.delivery.enqueueRead({ resolve, reject }, this.onAdvance);
    });
  }

  async return(): Promise<IteratorResult<IncrementalPayload>> {
    this.initial = undefined;
    this.delivery.abort();
    return end;
  }

  private advance(): void {
    if (!this.delivery.hasPendingRead()) return;
    if (this.initial) {
      const value = this.initial;
      this.initial = undefined;
      this.delivery.finishRead({ done: false, value }, this.onAdvance);
      return;
    }
    this.delivery.advanceNext(this.onAdvance);
  }
}

const end = { done: true, value: undefined } as const;

function byPath(prefix: ResponsePath, path: ResponsePath): boolean {
  return prefix.length <= path.length && prefix.every((key, index) => path[index] === key);
}

type Invalidations = true | Map<string | number, Invalidations>;

function invalidatePath(root: Invalidations | undefined, path: ResponsePath): Invalidations {
  if (!path.length || root === true) return true;

  const index = root ?? new Map<string | number, Invalidations>();
  let node = index;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    let next = node.get(key);
    if (next === true) return index;
    if (!next) node.set(key, (next = new Map()));
    node = next;
  }

  node.set(path[path.length - 1], true);
  return index;
}

function invalidated(node: Invalidations, path: ResponsePath): boolean {
  if (node === true) return true;
  for (const key of path) {
    const next: Invalidations | undefined = node.get(key);
    if (next === true) return true;
    if (!next) return false;
    node = next;
  }
  return false;
}

export class IncrementalDelivery<Context> {
  argumentsCache?: Map<FieldPlan, ReturnType<Coercion['arguments']>>;
  readonly cancellation = new StreamCancellation();
  private readonly work = new Map<string, Work>();
  private sources?: Set<ListCursor>;
  private sourcesByBoundary?: Map<SourceScope, Set<ListCursor>>;
  private directivePlans?: WeakMap<Directive, ArgumentCoercionPlan>;
  private selections?: WeakMap<SelectionScope, WeakMap<ObjectType, Selection>>;
  private nextId = 0;
  private readonly unannounced: Work[] = [];
  private head?: PayloadRead;
  private tail?: PayloadRead;
  private readonly deadline: ExecutionDeadline | undefined;
  private readonly onParentAbort: (() => void) | undefined;

  constructor(
    private readonly plan: OperationPlan,
    private readonly options: ResolverOptions<Context>,
    private readonly variables: Arguments,
    private readonly coercion: Coercion,
    private readonly inline: boolean,
    deadline: DeadlineOptions[typeof operationDeadline],
    private readonly parent: AbortSource | undefined = options.signal,
  ) {
    this.deadline =
      typeof deadline === 'number' ? new ExecutionDeadline(options.signal, deadline) : deadline;
    if (parent) {
      this.onParentAbort = () => this.abort();
      onAbort(parent, this.onParentAbort);
    }
  }

  get partition(): boolean {
    return !this.inline && this.plan.operation.operation === 'query';
  }

  collect(scope: SelectionScope, type: ObjectType): Selection {
    if (scope instanceof RecipeScope) {
      const prepared = scope.incremental(type);
      if (prepared) return prepared;
    }
    const scopes = (this.selections ??= new WeakMap());
    let concrete = scopes.get(scope);
    if (!concrete) scopes.set(scope, (concrete = new WeakMap()));
    let selection = concrete.get(type);
    if (!selection) {
      concrete.set(
        type,
        (selection = collectIncrementalFields(this.plan, scope, type, this.variables)),
      );
    }
    return selection;
  }

  private engine(basePath?: ResponsePath, boundary?: ResponsePath): Engine<Context> {
    return new Engine(
      this.plan,
      this.options,
      this.variables,
      this.coercion,
      this.deadline,
      this.cancellation,
      true,
      this,
      basePath,
      boundary,
    );
  }

  runDeferred(
    basePath: ResponsePath,
    boundary: ResponsePath,
    value: unknown,
    scope: SelectionScope,
    type: ObjectType,
  ): PromiseOrValue<ExecutionResult> {
    return this.engine(basePath, boundary).runScope(value, scope, type);
  }

  run(root: unknown): PromiseOrValue<GraphQLResult | AsyncIterableIterator<IncrementalPayload>> {
    try {
      const result = this.engine().run(root);
      return pending(result)
        ? Promise.resolve(result).then(
            value => this.finishInitial(value),
            cause => {
              this.abort();
              throw cause;
            },
          )
        : this.finishInitial(result);
    } catch (cause) {
      this.abort();
      throw cause;
    }
  }

  runSubscriptionEvent(source: unknown, fields: CollectedFields): PromiseOrValue<ExecutionResult> {
    try {
      const result = this.engine().runSubscriptionEvent(source, fields);
      if (pending(result)) return Promise.resolve(result).finally(() => this.abort());
      this.abort();
      return result;
    } catch (cause) {
      this.abort();
      throw cause;
    }
  }

  streamOptions(field: FieldPlan): { initialCount: number; label?: string } | undefined {
    if (!field.node.directives.length) return;

    const directive = field.node.directives.find(value => value.name === 'stream');
    if (!directive) return undefined;

    const plans = (this.directivePlans ??= new WeakMap());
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
    if (!this.partition || streamSuppressed(field)) return undefined;
    return {
      initialCount,
      label: typeof result.value.label === 'string' ? result.value.label : undefined,
    };
  }

  private source(cursor: ListCursor): void {
    (this.sources ??= new Set()).add(cursor);
    const index = (this.sourcesByBoundary ??= new Map());
    for (
      let boundary: SourceScope | undefined = cursor.scope;
      boundary?.parent;
      boundary = boundary.parent
    ) {
      if (boundary.required) continue;
      let cursors = index.get(boundary);
      if (!cursors) index.set(boundary, (cursors = new Set()));
      cursors.add(cursor);
    }
  }

  private release(cursor: ListCursor): void {
    if (this.sources?.delete(cursor)) {
      const index = this.sourcesByBoundary!;
      for (
        let boundary: SourceScope | undefined = cursor.scope;
        boundary?.parent;
        boundary = boundary.parent
      ) {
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
    if (!this.sources) return;
    for (const source of this.sources) if (!source.alive()) this.release(source);
  }

  defer(
    selection: DeferredSelection,
    type: ObjectType,
    value: unknown,
    position: Position,
    path: ResponsePath,
    boundary: ResponsePath,
  ): void {
    this.register(
      new DeferWork(this, path, selection.label, selection, type, value, position, boundary),
    );
  }

  stream(
    field: FieldPlan,
    type: TypeRef,
    args: Arguments,
    cursor: ListCursor,
    start: number,
    label: string | undefined,
    path: ResponsePath,
    boundary: ResponsePath,
  ): void {
    this.source(cursor);
    const named =
      (type.kind === Kind.NonNullType ? type.type : type).kind === Kind.NamedType
        ? field.namedReturnType
        : undefined;
    const leaf =
      named?.kind === Kind.ScalarType || named?.kind === Kind.EnumType ? named : undefined;
    let index = start;
    const failed = (cause: unknown): WorkResult => {
      if (cause === deadlineExceeded) {
        return { complete: true, timedOut: true, errors: [fieldTimeout([...path, index])] };
      }
      return {
        complete: true,
        invalidate: boundary,
        errors: [
          formatError({ message: message(cause), coordinate: field.coordinate, path, cause }),
        ],
      };
    };
    const patch = (
      id: string,
      value: unknown,
      timedOut: boolean,
      errors?: readonly ResponseError[],
    ): WorkResult => {
      const subPath = [index++];
      const items = [value];
      return {
        complete: timedOut,
        timedOut,
        patch: errors ? { id, subPath, items, errors } : { id, subPath, items },
      };
    };
    const finish = (id: string, result: ExecutionResult): WorkResult => {
      const { data, errors } = result;
      const timedOut = hasTimeout(result);
      if (data === null) return { complete: true, errors, invalidate: boundary, timedOut };
      return patch(id, data.item, timedOut, errors);
    };
    const complete = (id: string, item: Read): PromiseOrValue<WorkResult> => {
      if (item.done) return { complete: true };
      if (this.cancellation.aborted) {
        quiet(item.value);
        return { complete: true };
      }
      let value = item.value;
      if (
        leaf &&
        value != null &&
        typeof value !== 'object' &&
        typeof value !== 'function' &&
        !this.deadline?.expired()
      ) {
        try {
          const output = this.coercion.leaf(leaf, value);
          if (!this.deadline?.expired()) {
            // NOTE(@kitten): Expiry at publication preserves the completed item.
            return this.deadline?.expired()
              ? patch(id, output, true, [deadlineError])
              : patch(id, output, false);
          }
        } catch (cause) {
          value = fieldFailure(cause);
        }
      }
      const result = this.engine(path, boundary).runItem(field, type, args, index, value);
      return pending(result)
        ? Promise.resolve(result).then(value => finish(id, value))
        : finish(id, result);
    };
    this.add(
      path,
      label,
      cursor.alive,
      id => {
        let item: PromiseOrValue<Read>;
        try {
          item = cursor.read();
          if (this.deadline) item = this.deadline.wait(item, discardRead);
          if (pending(item)) {
            return Promise.resolve(item).then(value => complete(id, value), failed);
          }
        } catch (cause) {
          return failed(cause);
        }
        return complete(id, item);
      },
      () => ({ complete: true, errors: [fieldTimeout([...path, index])] }),
      cursor,
    );
  }

  private register(work: Work): void {
    const id = String(this.nextId++);
    work.id = id;
    this.work.set(id, work);
    this.unannounced.push(work);
  }

  private add(
    path: ResponsePath,
    label: string | undefined,
    alive: () => boolean,
    advance: Work['advance'],
    timeout: Work['timeout'],
    cursor?: ListCursor,
  ): void {
    this.register({ id: '', path, label, alive, advance, timeout, cursor, announced: false });
  }

  private remove(id: string, work: Work): void {
    this.work.delete(id);
    if (work.cursor) this.release(work.cursor);
  }

  private changes(
    completed?: CompletedResult[],
    invalidate?: ResponsePath,
  ): PendingResult[] | undefined {
    if (!this.unannounced.length && !invalidate) return;
    let pending: PendingResult[] | undefined;
    for (const work of invalidate ? this.work.values() : this.unannounced) {
      const { id } = work;
      if (!work.alive() || (invalidate && byPath(invalidate, work.path))) {
        this.remove(id, work);
        if (work.announced) completed?.push({ id });
      } else if (!work.announced) {
        work.announced = true;
        const { path, label } = work;
        (pending ??= []).push(label === undefined ? { id, path } : { id, path, label });
      }
    }
    this.unannounced.length = 0;
    return pending;
  }

  private finishInitial(
    result: ExecutionResult,
  ): GraphQLResult | AsyncIterableIterator<IncrementalPayload> {
    if (hasTimeout(result)) {
      let { data } = result;
      const errors = [...result.errors!];
      const at = (path: ResponsePath) => {
        let target: unknown = data;
        for (const key of path) {
          if (target === null || typeof target !== 'object') return;
          target = (target as Record<string | number, unknown>)[key];
        }
        if (target !== null && typeof target === 'object') {
          return target as Record<string | number, unknown>;
        }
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
    const announcements = this.changes();
    if (!announcements || this.cancellation.aborted) {
      this.abort();
      return result;
    }

    return new IncrementalIterator(this, { ...result, pending: announcements, hasNext: true });
  }

  enqueueRead(read: PayloadRead, onAdvance: () => void): void {
    if (this.tail) this.tail.next = read;
    else {
      this.head = read;
      queueMicrotask(onAdvance);
    }
    this.tail = read;
  }

  hasPendingRead(): boolean {
    return this.head !== undefined;
  }

  finishRead(payload: IteratorResult<IncrementalPayload>, onAdvance: () => void): void {
    const read = this.head;
    if (!read) return;
    this.head = read.next;
    read.resolve(payload);
    if (!this.head) this.tail = undefined;
    if (payload.done || !payload.value.hasNext) this.abort();
    else if (this.head) queueMicrotask(onAdvance);
  }

  rejectRead(error: unknown): void {
    if (!this.head) return;
    this.head.reject(error);
    this.head = this.head.next;
    this.abort();
  }

  advanceNext(onAdvance: () => void): void {
    const work = this.work.values().next().value!;
    try {
      if (this.deadline?.expired()) {
        this.finishRead({ done: false, value: this.completeTimedOut([], []) }, onAdvance);
        return;
      }
      const outcome = work.advance(work.id);
      if (pending(outcome)) {
        Promise.resolve(outcome).then(
          result => {
            try {
              this.finishRead(this.publish(work, result), onAdvance);
            } catch (cause) {
              this.rejectRead(cause);
            }
          },
          error => this.rejectRead(error),
        );
      } else this.finishRead(this.publish(work, outcome), onAdvance);
    } catch (cause) {
      this.rejectRead(cause);
    }
  }

  private publish(work: Work, outcome: WorkResult): IteratorResult<IncrementalPayload> {
    if (this.cancellation.aborted) return end;

    const { id } = work;
    let completed: CompletedResult[] | undefined;
    if (outcome.complete) {
      this.remove(id, work);
      completed = [outcome.errors ? { id, errors: outcome.errors } : { id }];
      if (outcome.timedOut) {
        return {
          done: false,
          value: this.completeTimedOut(
            completed,
            outcome.patch ? [outcome.patch] : [],
            outcome.invalidate,
          ),
        };
      }
    } else if (this.work.size > 1) {
      this.work.delete(id);
      this.work.set(id, work);
    }
    const pending = this.changes(completed, outcome.invalidate);
    const hasNext = this.work.size !== 0;
    const value: {
      -readonly [K in keyof SubsequentIncrementalPayload]: SubsequentIncrementalPayload[K];
    } = { hasNext };
    if (pending) value.pending = pending;
    if (outcome.patch) value.incremental = [outcome.patch];
    if (completed) value.completed = completed;
    return { done: false, value };
  }

  private timeoutWork(work: Work): WorkResult {
    try {
      return work.timeout(work.id);
    } catch {
      return { complete: true, errors: [fieldTimeout(work.path)] };
    }
  }

  private completeTimedOut(
    completed: CompletedResult[],
    patches: IncrementalPatch[],
    invalidate?: ResponsePath,
  ): IncrementalPayload {
    let invalidations = invalidate && invalidatePath(undefined, invalidate);
    for (const work of this.work.values()) {
      if (!work.announced) continue;
      if (!work.alive() || (invalidations && invalidated(invalidations, work.path))) {
        completed.push({ id: work.id });
        continue;
      }
      const { errors, patch, invalidate } = this.timeoutWork(work);
      if (invalidate) invalidations = invalidatePath(invalidations, invalidate);
      if (patch) patches.push(patch);
      completed.push(errors?.length ? { id: work.id, errors } : { id: work.id });
    }
    return patches.length
      ? { hasNext: false, incremental: patches, completed }
      : { hasNext: false, completed };
  }

  abort(): void {
    if (this.cancellation.aborted) return;
    this.deadline?.stop();
    if (this.onParentAbort) this.parent?.removeEventListener('abort', this.onParentAbort);
    this.cancellation.abort(this.parent?.reason);
    while (this.head) {
      this.head.resolve(end);
      this.head = this.head.next;
    }

    this.tail = undefined;
    this.work.clear();
    this.unannounced.length = 0;
    if (!this.sources) return;
    for (const source of this.sources) this.release(source);
  }
}
