// @ref LLP 0010#scope
import type { Directive, TypeRef } from '@gqqql/ast';
import { formatError, type ResponseError } from '@gqqql/errors';
import type {
  CompletedResult, ExecutionResult, GraphQLResult, IncrementalPatch, IncrementalPayload, PendingResult,
} from '@gqqql/response';
import type { Object as ObjectType } from '@gqqql/schema';
import { compileArgumentCoercion, type ArgumentCoercionPlan } from '@gqqql/values';
import { Engine, type Coercion } from './engine';
import { collectIncrementalFields, scopedVariables, type DeferredSelection, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';
import {
  message, pending, type Arguments, type PromiseOrValue, type ResolverOptions, type ResponsePath,
} from './resolvers';

type Read = IteratorResult<unknown>;
type Source = Iterator<unknown> | AsyncIterator<unknown>;
type Selection = ReturnType<typeof collectIncrementalFields>;

export class ListCursor {
  done = false;

  constructor(
    private readonly source: Source,
    readonly alive: () => boolean,
    private remaining?: number,
  ) {}

  read(): PromiseOrValue<Read> {
    if (this.done || this.remaining === 0) {
      this.done = true;
      return { done: true, value: undefined };
    }
    const result = this.source.next();
    const accept = (read: Read) => {
      if (read.done) this.done = true;
      else if (this.remaining !== undefined) this.remaining--;
      return read;
    };
    return pending(result) ? Promise.resolve(result).then(accept) : accept(result);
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

interface WorkResult {
  readonly patch?: IncrementalPatch;
  readonly complete: boolean;
  readonly errors?: readonly ResponseError[];
  readonly invalidate?: ResponsePath;
}

interface Work {
  readonly id: string;
  readonly path: ResponsePath;
  readonly label: string | undefined;
  readonly alive: () => boolean;
  readonly advance: (id: string) => PromiseOrValue<WorkResult>;
  readonly cursor?: ListCursor;
  announced: boolean;
}

const end = { done: true, value: undefined } as const;
const directivePlans = new WeakMap<OperationPlan, WeakMap<Directive, ArgumentCoercionPlan>>();

function byPath(prefix: ResponsePath, path: ResponsePath): boolean {
  return prefix.length <= path.length && prefix.every((key, index) => path[index] === key);
}

export class IncrementalDelivery<Context> {
  private readonly controller = new AbortController();
  private readonly work = new Map<string, Work>();
  private readonly sources = new Set<ListCursor>();
  private selections?: WeakMap<SelectionScope, WeakMap<ObjectType, Selection>>;
  private nextId = 0;
  private announcementsPending = false;
  private closed = false;

  constructor(
    private readonly plan: OperationPlan,
    private readonly options: ResolverOptions<Context>,
    private readonly variables: Arguments,
    private readonly coercion: Coercion,
    private readonly inline: boolean,
  ) {
    if (options.signal?.aborted) this.close();
    else options.signal?.addEventListener('abort', this.close, { once: true });
  }

  get signal(): AbortSignal { return this.controller.signal; }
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
    return new Engine(this.plan, { ...this.options, signal: this.signal }, this.variables, this.coercion, this, basePath, boundary);
  }

  run(root: unknown): PromiseOrValue<GraphQLResult | AsyncIterableIterator<IncrementalPayload>> {
    try {
      const result = this.engine().run(root);
      return pending(result) ? Promise.resolve(result).then(
        value => this.finishInitial(value),
        cause => { this.close(); throw cause; },
      ) : this.finishInitial(result);
    } catch (cause) {
      this.close();
      throw cause;
    }
  }

  streamOptions(field: FieldPlan): { initialCount: number; label?: string } | undefined {
    const directive = field.node.directives.find(value => value.name === 'stream');
    if (!directive) return undefined;
    let plans = directivePlans.get(this.plan);
    if (!plans) directivePlans.set(this.plan, plans = new WeakMap());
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

  source(value: NonNullable<unknown>, alive: () => boolean, synchronous: boolean): ListCursor | undefined {
    if (typeof value !== 'object') return undefined;
    const iterable = value as Partial<AsyncIterable<unknown> & Iterable<unknown>>;
    const asyncIterator = iterable[Symbol.asyncIterator];
    const iterator = synchronous ? iterable[Symbol.iterator] : undefined;
    let cursor: ListCursor;
    if (typeof asyncIterator === 'function') {
      cursor = new ListCursor(asyncIterator.call(iterable), alive);
    } else if (typeof iterator === 'function') {
      const remaining = Array.isArray(value) && iterator === Array.prototype[Symbol.iterator] ? value.length : undefined;
      cursor = new ListCursor(iterator.call(iterable), alive, remaining);
    } else {
      return undefined;
    }
    this.sources.add(cursor);
    return cursor;
  }

  release(cursor: ListCursor): void {
    this.sources.delete(cursor);
    cursor.close();
  }

  discardDeadSources(): void {
    for (const source of this.sources) if (!source.alive()) this.release(source);
  }

  defer(selection: DeferredSelection, type: ObjectType, value: unknown, alive: () => boolean,
    path: ResponsePath, boundary: ResponsePath): void {
    this.add(path, selection.label, alive, async id => {
      const result = await this.engine(path, boundary).runScope(value, selection.scope, type);
      const errors = result.errors;
      return result.data === null
        ? { complete: true, errors, invalidate: boundary }
        : { complete: true, patch: { id, data: result.data, ...(errors && { errors }) } };
    });
  }

  stream(field: FieldPlan, type: TypeRef, args: Arguments, cursor: ListCursor, start: number, label: string | undefined,
    path: ResponsePath, boundary: ResponsePath): void {
    let index = start;
    this.add(path, label, cursor.alive, async id => {
      let item: Read;
      try {
        item = await cursor.read();
      } catch (cause) {
        return {
          complete: true,
          invalidate: boundary,
          errors: [formatError({ message: message(cause), coordinate: field.coordinate, path })],
        };
      }
      if (item.done || this.closed) return { complete: true };
      const result = await this.engine(path, boundary).runItem(field, type, args, index, item.value);
      if (result.data === null) return { complete: true, errors: result.errors, invalidate: boundary };
      const { errors } = result;
      return {
        complete: false,
        patch: { id, subPath: [index++], items: [result.data.item], ...(errors && { errors }) },
      };
    }, cursor);
  }

  private add(path: ResponsePath, label: string | undefined, alive: () => boolean,
    advance: Work['advance'], cursor?: ListCursor): void {
    const id = String(this.nextId++);
    this.work.set(id, { id, path, label, alive, advance, cursor, announced: false });
    this.announcementsPending = true;
  }

  private remove(id: string, work: Work): void {
    this.work.delete(id);
    if (work.cursor) this.release(work.cursor);
  }

  private changes(completed: CompletedResult[], invalidate?: ResponsePath): PendingResult[] | undefined {
    if (!this.announcementsPending && !invalidate) return;
    this.announcementsPending = false;
    let pending: PendingResult[] | undefined;
    for (const [id, work] of this.work) {
      if (!work.alive() || (invalidate && byPath(invalidate, work.path))) {
        this.remove(id, work);
        if (work.announced) completed.push({ id });
      } else if (!work.announced) {
        work.announced = true;
        const { path, label } = work;
        (pending ??= []).push({ id, path: path.slice(), ...(label !== undefined && { label }) });
      }
    }
    return pending;
  }

  private finishInitial(result: ExecutionResult): GraphQLResult | AsyncIterableIterator<IncrementalPayload> {
    this.discardDeadSources();
    const pending = this.changes([]);
    if (!pending || this.closed) {
      this.close();
      return result;
    }

    let initial: IncrementalPayload | undefined = { ...result, pending, hasNext: true };
    let queued: Promise<unknown> = Promise.resolve();
    const nextPayload = async (): Promise<IteratorResult<IncrementalPayload>> => {
      if (this.closed) return end;
      if (initial) {
        const value = initial;
        initial = undefined;
        return { done: false, value };
      }
      const work = this.work.values().next().value;
      if (!work) return end;
      const { id } = work;
      const outcome = await this.untilClosed(work.advance(id));
      if (outcome === undefined || this.closed) return end;
      const completed: CompletedResult[] = [];
      if (outcome.complete) {
        this.remove(id, work);
        completed.push({ id, ...(outcome.errors && { errors: outcome.errors }) });
      } else {
        this.work.delete(id);
        this.work.set(id, work);
      }
      const pending = this.changes(completed, outcome.invalidate);
      const hasNext = this.work.size !== 0;
      if (!hasNext) this.close();
      return {
        done: false,
        value: {
          hasNext,
          ...(pending && { pending }),
          ...(outcome.patch && { incremental: [outcome.patch] }),
          ...(completed.length && { completed }),
        },
      };
    };

    const iterator: AsyncIterableIterator<IncrementalPayload> = {
      [Symbol.asyncIterator]() { return iterator; },
      next: () => {
        const turn = queued.then(nextPayload);
        queued = turn.catch(() => { this.close(); });
        return turn;
      },
      return: async () => { initial = undefined; this.close(); return end; },
    };
    return iterator;
  }

  private untilClosed<T>(value: PromiseOrValue<T>): Promise<T | undefined> {
    if (this.closed) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      const cancel = () => resolve(undefined);
      this.signal.addEventListener('abort', cancel, { once: true });
      Promise.resolve(value).then(result => {
        this.signal.removeEventListener('abort', cancel);
        resolve(result);
      }, error => {
        this.signal.removeEventListener('abort', cancel);
        reject(error);
      });
    });
  }

  private close = (): void => {
    if (this.closed) return;
    this.closed = true;
    this.options.signal?.removeEventListener('abort', this.close);
    this.controller.abort(this.options.signal?.reason);
    for (const source of this.sources) this.release(source);
    this.work.clear();
  };
}
