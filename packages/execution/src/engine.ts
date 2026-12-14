import { defaultMethod, returnedErrors, type ExecutionIntegrationOptions } from './integration';
// @ref LLP 0009#executor
import { Kind, type TypeRef } from '@gqqql/ast';
import { formatError, type ErrorRecord } from '@gqqql/errors';
import type { ExecutionResult } from './response';
import { hasPossibleType, introspectSchema, introspectType, type InputType, type IntrospectionObject, type Object as ObjectType } from '@gqqql/schema/internal';
import { compileLeafResultCoercion, type LeafResultCoercionPlan, type ScalarHooks, EMPTY_VALUES, type CoercionResult } from '@gqqql/values';
import { builtinPropertyResultCoercers } from '@gqqql/values/internal';
import { collectFields, collectIncrementalFields, FragmentArgumentError, rootFieldSchedule, type FieldPlan, type OperationPlan, type SelectionScope } from './plan';
import { onAbort, type AbortSource, type StreamCancellation } from './stream';
import type { IncrementalDelivery } from './incremental';
import { tryDepthCompletion } from './depth';
import { failureCause, getLazySelect, lazy, loaderConfiguration, validateLazy } from './resolver-values';
import {
  fieldFailure, isFieldFailure, isLazy, lookup, message, pending, quiet, quietEntry, readFieldProperty,
  type Arguments, type BatchResolver, type FieldResolver, type LazyValue, type LoaderSource, type PlainFieldResolver, type PromiseOrValue, type ResolverField, type ResolverOptions, type ResponsePath,
} from './resolvers';

import { IndexedResolverView } from './indexed-resolver-view';
import { RequestScope, resolverScope } from './request-scope';
import { dispatchStep, RecipeScope, recipeResolverViews, type RecipeResolverViews } from './operation-recipe';
import { deadlineError, deadlineExceeded, deadlinePassed, ExecutionDeadline, fieldTimeout, operationDeadline, type DeadlineOptions } from './deadline';

const { canonicalBooleanResult, canonicalIDResult, canonicalIntResult, canonicalStringResult } = builtinPropertyResultCoercers;

const pendingColumnThreshold = 64;


const releasedTarget: Data = {};
const emptyResponse = {};

const emptyArguments = { ok: true, value: EMPTY_VALUES } as const;

type Data = Record<string, unknown>;
type Key = string | number;
interface Position {
  readonly parent: Position | undefined;
  readonly key: Key;
  readonly depth: number;
  readonly required: boolean;
  target: Data | unknown[];
  readonly slot: Key;
  dead: boolean;
  ownedSignals?: SignalScope[];
  loadedObject?: string;
}

interface Target {
  readonly position: Position;
  readonly source: unknown;
  readonly data: Data;
}

function recordsOf(target: Target | Target[]): Target[] {
  return Array.isArray(target) ? target : [target];
}

function appendRecords(records: Target[], target: Target | Target[]): void {
  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) records.push(target[i]);
  } else records.push(target);
}

interface Work {
  readonly depth: number;
  readonly scope: SelectionScope;
  readonly type: ObjectType;
  readonly records: Target[];
}

const shallowQueueLimit = 32;
const smallWaveLimit = 8;
type Wave = Work | Work[] | Map<SelectionScope, Map<ObjectType, Work>>;

interface Pending {
  readonly dynamic?: boolean;
  readonly positions: readonly Position[];
  live?: number;
}

interface PendingColumn {
  readonly positions: (Position | undefined)[];
  remaining: number;
  tickets?: WeakMap<Position, Pending>;
}

interface PendingIndex {
  readonly byBoundary: Map<Position, Set<Pending>>;
  readonly unindexed: Set<Pending>;
}

interface SignalScope {
  readonly controller: AbortController;
  readonly positions: readonly Position[];
  readonly anchor?: Position;
  live?: number;
}

interface Deferred<Context> {
  readonly order: number;
  readonly lazy: LazyValue<unknown, Context>;
  readonly position: Position;
  readonly complete: (value: unknown) => void;
}

interface LoaderBatch<Context> {
  readonly requests: Deferred<Context>[];
  readonly positions: Position[];
  readonly positionIndices: Map<Position, number>;
  signal: AbortSignal;
  remaining: number;
}
interface LoaderPending<Context> {
  readonly requests: Deferred<Context>[];
  readonly positions: Position[];
  batch: LoaderBatch<Context> | undefined;
  ticket?: Pending;
}
type LoaderEntry<Context> = LoaderPending<Context> | { readonly value: unknown };
interface LoaderQueue<Context> {
  pending?: Map<LoaderSource<unknown, Context>, Deferred<Context>[]>;
  order: number;
  cacheEpoch?: number;
  cache?: Map<LoaderSource<unknown, Context>, Map<unknown, LoaderEntry<Context>>>;
}

type Leaf = Extract<InputType, { kind: typeof Kind.ScalarType | typeof Kind.EnumType }>;

export interface Coercion {
  rootFields?: readonly FieldPlan[];
  readonly scalars: ReadonlyMap<string, ScalarHooks> | undefined;
  lastType: Leaf | undefined;
  lastPlan: LeafResultCoercionPlan | undefined;
  arguments(field: FieldPlan): CoercionResult<Arguments>;
  leaf(type: Leaf, value: unknown): unknown;
}

function primitive(type: Leaf) {
  if (type.kind === Kind.ScalarType) switch (type.name) {
    case 'Boolean': return canonicalBooleanResult;
    case 'ID': return canonicalIDResult;
    case 'Int': return canonicalIntResult;
    case 'String': return canonicalStringResult;
  }
}

function leafPlan(coercion: Coercion, type: Leaf): LeafResultCoercionPlan {
  if (coercion.lastType !== type) {
    coercion.lastPlan = compileLeafResultCoercion(type, coercion);
    coercion.lastType = type;
  }
  return coercion.lastPlan!;
}

function coerceResult(plan: LeafResultCoercionPlan, value: unknown): unknown {
  const result = plan.coerce(value);
  if (!result.ok) throw result.error;
  return result.value;
}

function leaf(this: Coercion, type: Leaf, value: unknown): unknown {
  const builtin = primitive(type);
  return builtin ? builtin(value) : coerceResult(leafPlan(this, type), value);
}

export function createCoercion(scalars: Coercion['scalars'], bind: Coercion['arguments']): Coercion {
  return { scalars, arguments: bind, leaf, rootFields: undefined, lastType: undefined, lastPlan: undefined };
}

function isAlive(position: Position): boolean {
  for (let current: Position | undefined = position; current; current = current.parent) {
    if (current.dead) return false;
  }
  return true;
}

function someAlive(work: { readonly positions: readonly Position[]; live?: number }): boolean {
  const positions = work.positions;
  const length = positions.length;
  let index = work.live !== undefined && work.live < length ? work.live : 0;
  for (let remaining = length; remaining > 0; remaining--) {
    if (isAlive(positions[index])) {
      work.live = index;
      return true;
    }
    if (++index === length) index = 0;
  }
  return false;
}

class SignalScopes {
  readonly #live = new Set<SignalScope>();
  #shared?: Set<SignalScope>;
  #byBoundary?: Map<Position, Set<SignalScope>>;

  [Symbol.iterator](): IterableIterator<SignalScope> {
    return this.#live.values();
  }

  has(scope: SignalScope): boolean {
    return this.#live.has(scope);
  }

  add(scope: SignalScope): void {
    this.#live.add(scope);
    if (!scope.anchor) {
      (this.#shared ??= new Set()).add(scope);
      return;
    }
    const byBoundary = this.#byBoundary ??= new Map();
    for (let position = scope.anchor; position.parent; position = position.parent) {
      if (position.required) continue;
      let scopes = byBoundary.get(position);
      if (!scopes) byBoundary.set(position, scopes = new Set());
      scopes.add(scope);
    }
  }

  delete(scope: SignalScope): void {
    if (!this.#live.delete(scope)) return;
    if (!scope.anchor) {
      this.#shared?.delete(scope);
      return;
    }
    const byBoundary = this.#byBoundary!;
    for (let position = scope.anchor; position.parent; position = position.parent) {
      if (position.required) continue;
      const scopes = byBoundary.get(position);
      if (scopes?.delete(scope) && !scopes.size) byBoundary.delete(position);
    }
  }

  clear(): void {
    this.#live.clear();
    this.#shared = undefined;
    this.#byBoundary = undefined;
  }

  cancel(scope: SignalScope): void {
    this.delete(scope);
    scope.controller.abort();
  }

  cancelUnder(boundary: Position): void {
    if (!boundary.parent) {
      const scopes = [...this.#live];
      this.clear();
      for (const scope of scopes) scope.controller.abort();
      return;
    }
    const scopes = this.#byBoundary?.get(boundary);
    if (scopes) for (const scope of scopes) this.cancel(scope);
    if (this.#shared) for (const scope of this.#shared) if (!someAlive(scope)) this.cancel(scope);
  }
}

function path(position: Position): Key[] {
  const keys = new Array<Key>(position.depth);
  let index = position.depth;
  for (let current = position; current.parent; current = current.parent) keys[--index] = current.key;
  return keys;
}

function fullPath(position: Position, basePath: ResponsePath | undefined): ResponsePath {
  const tail = path(position);
  return basePath ? [...basePath, ...tail] : tail;
}

function signalFor(
  positions: readonly Position[], owned: SignalScope[], signals: SignalScopes, deliverySignal?: StreamCancellation,
  anchor?: Position,
): AbortSignal {
  const controller = new AbortController();
  if (positions.some(isAlive)) {
    const scope = { controller, positions, anchor };
    signals.add(scope);
    owned.push(scope);
  } else {
    controller.abort();
  }
  return deliverySignal ? AbortSignal.any([controller.signal, deliverySignal.signal]) : controller.signal;
}

class PositionResolverView implements ResolverField {
  readonly #plan: FieldPlan;
  readonly #args: Arguments;
  readonly #variables: Arguments;
  readonly #position: Position;
  readonly #basePath: ResponsePath | undefined;
  readonly #signals: SignalScopes;
  readonly #deliverySignal: StreamCancellation | undefined;
  readonly #recipe: RecipeResolverViews | undefined;
  #signal: AbortSignal | undefined;
  #batchSignal: AbortSignal | undefined;
  #otherSignals: Map<number, AbortSignal> | undefined;

  constructor(
    plan: FieldPlan, args: Arguments, variables: Arguments, position: Position, basePath: ResponsePath | undefined,
    signals: SignalScopes, deliverySignal: StreamCancellation | undefined, recipe?: RecipeResolverViews,
  ) {
    this.#plan = plan;
    this.#args = args;
    this.#variables = variables;
    this.#position = position;
    this.#basePath = basePath;
    this.#signals = signals;
    this.#deliverySignal = deliverySignal;
    this.#recipe = recipe;
  }

  get name() { return this.#plan.name; }
  get responseKey() { return this.#plan.responseKey; }
  get definition() { return this.#plan.definition; }
  get parentType() { return this.#plan.parentType; }
  get namedReturnType() { return this.#plan.namedReturnType; }
  get coordinate() { return this.#plan.coordinate; }
  get nullable() { return this.#plan.nullable; }
  get node() { return this.#plan.node; }
  get children() { return this.#recipe ? this.#recipe.children(this.#plan) : resolverScope(this.#plan.children); }
  get mergedNodes() { return this.#plan.mergedNodes; }
  get streamSuppressed() { return this.#plan.streamSuppressed; }
  get args() { return this.#args; }
  get variables() { return this.#variables; }
  get signal() { return this.signalAt(0); }

  path(index = 0): ResponsePath {
    const position = index === 0 ? this.#position : [this.#position][index];
    if (!position) throw new RangeError('Invalid resolver batch index.');
    return fullPath(position, this.#basePath);
  }

  signalAt(index: number): AbortSignal {
    if (index === 0) return this.#signal ??= this.#createSignal(this.#position);
    if (index === -1) return this.#batchSignal ??= this.#createSignal(this.#position);
    const position = [this.#position][index];
    if (!position) throw new RangeError('Invalid resolver batch index.');
    const otherSignals = this.#otherSignals ??= new Map();
    let signal = otherSignals.get(index);
    if (!signal) otherSignals.set(index, signal = this.#createSignal(position));
    return signal;
  }

  #createSignal(position: Position): AbortSignal {
    return signalFor([position], position.ownedSignals ??= [], this.#signals, this.#deliverySignal, position);
  }
}

function createPosition(
  parent: Position | undefined, key: Key, required: boolean, target: Data | unknown[], slot = key,
): Position {
  return { parent, key, depth: parent ? parent.depth + 1 : 0, required, target, slot, dead: false };
}

function write(position: Position, value: unknown): void {
  (position.target as Data)[position.slot] = value;
}

function isIntrospection(value: unknown): value is IntrospectionObject {
  return value !== null && typeof value === 'object' && 'typeName' in value && 'read' in value && typeof value.read === 'function';
}

export type CollectedFields = Map<SelectionScope, {
  readonly type: ObjectType;
  readonly fields: readonly FieldPlan[];
  others: Map<ObjectType, readonly FieldPlan[]> | undefined;
}>;

export class Engine<Context> {
  private waves: (Wave | undefined)[] | undefined;
  private waveCount = 0;
  private minDepth = shallowQueueLimit;
  private maxDepth = -1;
  private overflowQueue: Map<number, Wave> | undefined;
  private lastEnqueued: Work | undefined;
  private fields: CollectedFields | undefined;
  private indexedTypes: ObjectType[] | undefined;
  private indexedFields: (readonly FieldPlan[])[] | undefined;
  private argumentsCache: Map<FieldPlan, ReturnType<Coercion['arguments']>> | undefined;
  private active: Set<Pending | PendingColumn> | undefined;
  private pendingIndex: PendingIndex | undefined;
  private scannedPending = false;
  private readonly signals = new SignalScopes();
  protected lazyQueue: LoaderQueue<Context> | undefined;
  private errors: ErrorRecord[] | undefined;
  private readonly context: Context;
  private readonly deliverySignal: StreamCancellation | undefined;
  private readonly recipe: RecipeResolverViews | undefined;
  protected readonly rootPosition: Position;
  private readonly result: { data: Data | null };
  private serial: { readonly fields: readonly FieldPlan[]; readonly target: Target; index: number } | undefined;
  private completion: ((result: ExecutionResult) => void) | undefined;
  private deadlineMisses: Set<Position> | undefined;
  private scheduled = false;
  private finished = false;
  private readonly returnedErrors: boolean;

  constructor(
    private readonly plan: OperationPlan,
    private readonly options: ResolverOptions<Context> & DeadlineOptions,
    private readonly variables: Arguments,
    private readonly coercion: Coercion,
    private readonly cancellation: AbortSource | undefined = options.signal,
    private readonly delivery?: IncrementalDelivery<Context>,
    private readonly basePath?: ResponsePath,
    private readonly baseBoundary?: ResponsePath,
  ) {
    if (plan.bindings) {
      const resolve = this.resolveRecord;
      this.resolveRecord = work => this.resolveScopedRecord(work, resolve);
    }
    this.context = options.context as Context;
    this.returnedErrors = (options as ExecutionIntegrationOptions<Context>)[returnedErrors] === true;
    this.deliverySignal = delivery?.cancellation;
    this.recipe = recipeResolverViews(plan);
    const data: Data = { ...emptyResponse, __proto__: null };
    this.result = { data };
    this.rootPosition = createPosition(undefined, 'data', false, this.result);
  }

  run(source: unknown): PromiseOrValue<ExecutionResult> {
    const root = { position: this.rootPosition, source, data: this.result.data! };
    if (this.plan.operation.operation === 'mutation') {
      try {
        const fields = !this.delivery && this.coercion.rootFields;
        this.serial = { fields: fields || this.fieldsFor(this.plan.root, this.plan.rootType), target: root, index: 0 };
      } catch (error) {
        if (!(error instanceof FragmentArgumentError)) throw error;
        this.failCollection(root.position, error);
      }
      return this.start();
    }
    return this.start(root);
  }

  runRootValue(field: FieldPlan, value: unknown): PromiseOrValue<ExecutionResult> {
    const target = { position: this.rootPosition, source: undefined, data: this.result.data! };
    const position = this.fieldPosition(field, target);
    try {
      if (pending(value)) {
        this.settlePending(value, [position],
          resolved => this.complete(field.definition.type, position, resolved, field, EMPTY_VALUES),
          cause => this.fail(position, field, cause));
      } else {
        this.complete(field.definition.type, position, value, field, EMPTY_VALUES, true, true);
      }
    } catch (cause) {
      this.fail(position, field, cause);
    }
    return this.start();
  }

  runSubscriptionEvent(source: unknown, fields: CollectedFields): PromiseOrValue<ExecutionResult> {
    this.fields = fields;
    return this.run(source);
  }

  runScope(source: unknown, scope: SelectionScope, type: ObjectType): PromiseOrValue<ExecutionResult> {
    this.enqueueRecords(scope, type, { position: this.rootPosition, source, data: this.result.data! });
    return this.start();
  }

  runItem(field: FieldPlan, type: TypeRef, args: Arguments, index: number, source: unknown): PromiseOrValue<ExecutionResult> {
    const data = this.result.data!;
    const item = createPosition(this.rootPosition, index, type.kind === Kind.NonNullType, data, 'item');
    this.complete(type, item, source, field, args, false);
    return this.start();
  }

  private start(root?: Target): PromiseOrValue<ExecutionResult> {
    const signal = this.options.signal;
    onAbort(this.cancellation, this.abort);
    if (root) {
      const field = this.delivery ? undefined : rootFieldSchedule(this.plan);
      if (field) {
        this.resolveField(field, [root]);
      } else {
        const fields = this.delivery || this.plan.operation.operation !== 'query' ? undefined : this.coercion.rootFields;
        const records = [root];
        if (fields) {
          for (const planned of fields) this.resolveField(planned, records, true);
        } else {
          this.resolveRecord({ depth: 0, scope: this.plan.root, type: this.plan.rootType, records });
        }
      }
      if (this.lazyQueue?.pending) this.drainLoaders();
    }
    const result = this.drain();
    if (result) return result;
    return new Promise(resolve => {
      this.completion = resolve;
      let deadline = this.options[operationDeadline];
      if (typeof deadline === 'number') {
        this.options[operationDeadline] = deadline = new ExecutionDeadline(signal, deadline);
      }
      if (deadline?.signal.aborted) this.abort();
      else if (deadline) {
        deadline.signal.addEventListener('abort', this.abort, { once: true });
        deadline.watch();
      }
    });
  }

  private abort = () => {
    if (this.finished) return;
    if (isAlive(this.rootPosition)) {
      const deadline = this.options[operationDeadline];
      const signal = this.cancellation;
      const reason = signal?.aborted ? signal.reason : typeof deadline === 'object' ? deadline.activeSignal?.reason : undefined;
      if (reason === deadlineExceeded) {
        this.missDeadline();
        this.requestDrain();
        return;
      }
      (this.errors ??= []).push({ message: 'Execution was aborted.', cause: reason });
      this.rootPosition.dead = true;
      write(this.rootPosition, null);
      this.cancelDeadWork(this.rootPosition);
    }
    if (this.completion) this.requestDrain();
  };

  private missDeadline(positions: readonly Position[] = []): void {
    let misses = this.deadlineMisses;
    if (!misses) {
      this.deadlineMisses = misses = new Set();
      if (this.active) {
        for (const ticket of this.active) {
          for (const position of ticket.positions) if (position && isAlive(position)) misses.add(position);
          if ('remaining' in ticket) ticket.positions.length = 0;
        }
        this.active.clear();
      }
      this.pendingIndex = undefined;
      if (this.lazyQueue?.pending) {
        for (const requests of this.lazyQueue.pending.values()) {
          for (const entry of requests) if (isAlive(entry.position)) misses.add(entry.position);
        }
        this.lazyQueue.pending = undefined;
      }
      for (const scope of this.signals) scope.controller.abort(deadlineExceeded);
      this.signals.clear();
      const deadline = this.options[operationDeadline];
      if (typeof deadline === 'object') deadline.expire();
    }
    for (const position of positions) if (isAlive(position)) misses.add(position);
  }

  private fieldExpired(position: Position, value?: unknown): boolean {
    if (!this.deadlineMisses && !deadlinePassed(this.options[operationDeadline])) return false;
    this.missDeadline([position]);
    quiet(value);
    return true;
  }

  private listExpired(position: Position, value?: unknown): boolean {
    if (!this.deadlineMisses && !deadlinePassed(this.options[operationDeadline])) return false;
    if (isAlive(position)) {
      position.dead = true;
      this.missDeadline();
      this.deadlineMisses!.add(position);
      this.nullPosition(position);
    }
    quiet(value);
    return true;
  }

  private requestDrain(): void {
    if (this.scheduled || this.finished) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      const result = this.drain();
      if (result) this.completion?.(result);
    });
  }

  protected drain(): ExecutionResult | undefined {
    while (this.waveCount || this.overflowQueue?.size || this.lazyQueue?.pending || this.canAdvanceMutation()) {
      let wave: Wave | undefined;
      let depth = -1;
      if (this.waveCount) {
        const waves = this.waves!;
        let d = this.minDepth;
        while (d <= this.maxDepth && waves[d] === undefined) d++;
        depth = d;
        wave = waves[d]!;
        waves[d] = undefined;
        this.waveCount--;
        this.minDepth = this.waveCount ? d + 1 : shallowQueueLimit;
        if (!this.waveCount) this.maxDepth = -1;
      } else if (this.overflowQueue?.size) {
        const queue = this.overflowQueue;
        let min = Infinity;
        for (const readyDepth of queue.keys()) if (readyDepth < min) min = readyDepth;
        depth = min;
        wave = queue.get(min)!;
        queue.delete(min);
      }
      if (wave !== undefined) {
        if (this.lastEnqueued?.depth === depth) this.lastEnqueued = undefined;
        if (Array.isArray(wave)) {
          for (let i = 0; i < wave.length; i++) this.resolveRecord(wave[i]);
        } else if (wave instanceof Map) {
          for (const types of wave.values()) for (const record of types.values()) this.resolveRecord(record);
        } else {
          this.resolveRecord(wave);
        }
      }
      if (this.lazyQueue?.pending) this.drainLoaders();
      if (!this.waveCount && !this.overflowQueue?.size && !this.lazyQueue?.pending && this.canAdvanceMutation()) {
        const serial = this.serial!;
        const next = serial.fields[serial.index++];
        this.resolveField(next, [serial.target]);
      }
    }
    if (this.active?.size) return undefined;
    const deadline = this.options[operationDeadline];
    if (this.deadlineMisses?.size) {
      const errors = this.errors ??= [];
      for (const position of this.deadlineMisses) errors.push(fieldTimeout(this.responsePath(position)));
      for (const position of this.deadlineMisses) if (isAlive(position)) this.nullPosition(position);
    } else if ((this.deadlineMisses || deadlinePassed(deadline)) && isAlive(this.rootPosition)) {
      (this.errors ??= []).push(deadlineError);
    }
    this.finished = true;
    this.cancellation?.removeEventListener('abort', this.abort);
    if (typeof deadline === 'object') deadline.activeSignal?.removeEventListener('abort', this.abort);
    if (!this.delivery && typeof deadline === 'object') deadline.stop();
    this.signals.clear();
    const data = this.result.data;
    this.result.data = null;
    return this.errors ? { data, errors: this.errors.map(formatError) } : { data };
  }

  private canAdvanceMutation(): boolean {
    return this.serial !== undefined && isAlive(this.rootPosition) && !this.active?.size &&
      this.serial.index < this.serial.fields.length;
  }

  private insertIntoWave(wave: Wave, depth: number, scope: SelectionScope, type: ObjectType, target: Target | Target[]): Wave {
    if (Array.isArray(wave)) {
      let afterScope = wave.length;
      for (let i = 0; i < wave.length; i++) {
        const entry = wave[i];
        if (entry.scope !== scope) continue;
        if (entry.type === type) {
          appendRecords(entry.records, target);
          this.lastEnqueued = entry;
          return wave;
        }
        afterScope = i + 1;
      }
      const entry = { depth, scope, type, records: recordsOf(target) };
      this.lastEnqueued = entry;
      if (wave.length < smallWaveLimit) {
        if (afterScope === wave.length) wave.push(entry);
        else wave.splice(afterScope, 0, entry);
        return wave;
      }
      const indexed = new Map<SelectionScope, Map<ObjectType, Work>>();
      for (let i = 0; i < wave.length; i++) {
        const item = wave[i];
        let concrete = indexed.get(item.scope);
        if (!concrete) indexed.set(item.scope, concrete = new Map());
        concrete.set(item.type, item);
      }
      let concrete = indexed.get(scope);
      if (!concrete) indexed.set(scope, concrete = new Map());
      concrete.set(type, entry);
      return indexed;
    }
    if (!(wave instanceof Map)) {
      if (wave.scope === scope && wave.type === type) {
        appendRecords(wave.records, target);
        this.lastEnqueued = wave;
        return wave;
      }
      const entry = { depth, scope, type, records: recordsOf(target) };
      this.lastEnqueued = entry;
      return [wave, entry];
    }
    let concrete = wave.get(scope);
    if (!concrete) wave.set(scope, concrete = new Map());
    let entry = concrete.get(type);
    if (!entry) concrete.set(type, entry = { depth, scope, type, records: [] });
    this.lastEnqueued = entry;
    appendRecords(entry.records, target);
    return wave;
  }

  protected enqueueRecords(scope: SelectionScope, type: ObjectType, target: Target | Target[]): void {
    const depth = (Array.isArray(target) ? target[0] : target).position.depth;
    const last = this.lastEnqueued;
    if (last && last.depth === depth && last.scope === scope && last.type === type) {
      appendRecords(last.records, target);
      return;
    }
    if (depth < shallowQueueLimit) {
      const waves = this.waves ??= [];
      const wave = waves[depth];
      if (!wave) {
        const entry = { depth, scope, type, records: recordsOf(target) };
        waves[depth] = entry;
        this.waveCount++;
        if (depth < this.minDepth) this.minDepth = depth;
        if (depth > this.maxDepth) this.maxDepth = depth;
        this.lastEnqueued = entry;
        return;
      }
      const updated = this.insertIntoWave(wave, depth, scope, type, target);
      if (updated !== wave) waves[depth] = updated;
      return;
    }
    const queue = this.overflowQueue ??= new Map();
    const wave = queue.get(depth);
    if (!wave) {
      const entry = { depth, scope, type, records: recordsOf(target) };
      queue.set(depth, entry);
      this.lastEnqueued = entry;
      return;
    }
    const updated = this.insertIntoWave(wave, depth, scope, type, target);
    if (updated !== wave) queue.set(depth, updated);
  }

  protected fieldsFor(scope: SelectionScope, type: ObjectType): readonly FieldPlan[] {
    if (scope instanceof RequestScope) {
      const types = this.indexedTypes ??= [];
      const stored = this.indexedFields ??= [];
      const index = scope.index;
      if (types[index] === type) return stored[index];
      if (types[index] === undefined) {
        const fields = collectFields(this.plan, scope, type, this.variables);
        types[index] = type;
        stored[index] = fields;
        return fields;
      }
    }
    const groups = this.fields ??= new Map();
    const concrete = groups.get(scope);
    if (!concrete) {
      const fields = collectFields(this.plan, scope, type, this.variables);
      groups.set(scope, { type, fields, others: undefined });
      return fields;
    }
    if (concrete.type === type) return concrete.fields;
    const others = concrete.others ??= new Map();
    let fields = others.get(type);
    if (!fields) others.set(type, fields = collectFields(this.plan, scope, type, this.variables));
    return fields;
  }

  private resolveScopedRecord(work: Work, resolve: (work: Work) => void): void {
    try {
      resolve.call(this, work);
    } catch (error) {
      if (!(error instanceof FragmentArgumentError)) throw error;
      for (const record of work.records) this.failCollection(record.position, error, work.scope.coordinate);
    }
  }

  protected resolveRecord(work: Work): void {
    if (this.delivery?.partition && !this.deadlineMisses && deadlinePassed(this.options[operationDeadline])) this.missDeadline();
    if (this.delivery?.partition && !this.deadlineMisses) {
      const { fields, deferred } = this.basePath
        ? this.delivery.collect(work.scope, work.type)
        : collectIncrementalFields(this.plan, work.scope, work.type, this.variables);
      for (const selection of deferred) {
        for (const record of work.records) {
          if (!isAlive(record.position)) continue;
          this.delivery.defer(selection, work.type, record.source, () => isAlive(record.position),
            this.responsePath(record.position), this.boundaryPath(record.position));
        }
      }
      for (const field of fields) this.resolveField(field, work.records);
      return;
    }
    const root = work.records.length === 1 && work.records[0].position === this.rootPosition;
    for (const field of this.fieldsFor(work.scope, work.type)) this.resolveField(field, work.records, root);
  }

  private responsePath(position: Position): ResponsePath {
    return fullPath(position, this.basePath);
  }

  private boundaryPath(position: Position): ResponsePath {
    let boundary = position;
    while (boundary.required && boundary.parent) boundary = boundary.parent;
    return (!boundary.parent && this.baseBoundary) || this.responsePath(boundary);
  }

  private signalFor(positions: readonly Position[], owned: SignalScope[]): AbortSignal {
    return signalFor(positions, owned, this.signals, this.deliverySignal);
  }

  private releaseSignals(owned: readonly SignalScope[]): void {
    for (const scope of owned) this.signals.delete(scope);
  }

  private resolverField(plan: FieldPlan, args: Arguments, positions: readonly Position[], owned: SignalScope[]): ResolverField {
    const { basePath, deliverySignal } = this;
    const active = this.signals;
    const recipe = this.recipe;
    let batch: AbortSignal | undefined;
    let perPosition: Map<number, AbortSignal> | undefined;
    return new IndexedResolverView(
      plan, args, this.variables,
      (index = 0) => {
        const position = positions[index];
        if (!position) throw new RangeError('Invalid resolver batch index.');
        return fullPath(position, basePath);
      },
      index => {
        if (index === -1) return batch ??= signalFor(positions, owned, active, deliverySignal);
        const position = positions[index];
        if (!position) throw new RangeError('Invalid resolver batch index.');
        const signals = perPosition ??= new Map();
        let signal = signals.get(index);
        if (!signal) signals.set(index, signal = signalFor([position], owned, active, deliverySignal, position));
        return signal;
      },
      positions.length === 1 ? 0 : -1,
      recipe,
    );
  }

  protected resolveField(field: FieldPlan, records: readonly Target[], singleDispatch = false): void {
    if (this.errors !== undefined && !records.some(record => isAlive(record.position))) return;
    const deadline = this.options[operationDeadline];
    if (this.deadlineMisses || deadlinePassed(deadline)) {
      this.missDeadline(records.map(record => this.fieldPosition(field, record)));
      return;
    }

    let args: ReturnType<Coercion['arguments']> = emptyArguments;
    if (field.definition.arguments.length !== 0) {
      if (singleDispatch) args = this.coercion.arguments(field);
      else {
        const cache = this.argumentsCache ??= new Map();
        const cached = cache.get(field);
        if (cached) args = cached;
        else cache.set(field, args = this.coercion.arguments(field));
      }
      if (deadlinePassed(deadline)) {
        this.missDeadline(records.map(record => this.fieldPosition(field, record)));
        return;
      }
    }
    if (!args.ok) {
      for (const record of records) {
        if (isAlive(record.position)) this.fail(this.fieldPosition(field, record), field, args.error);
      }
      return;
    }

    const coordinates = field.coordinate;
    const batch = coordinates && lookup(this.options.batchResolvers, coordinates);
    if (batch) this.resolveBatch(batch, field, records, args.value, deadline);
    else this.resolvePerObject(field, records, args.value, coordinates ? lookup(this.options.resolvers, coordinates) : undefined);
  }

  protected resolvePreparedColumns(work: Work, fields: readonly FieldPlan[]): void {
    const { records } = work;
    const root = records.length === 1 && records[0].position === this.rootPosition;
    const options = this.options;
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      const step = (field as FieldPlan & { [dispatchStep]?: true | Leaf })[dispatchStep];
      const coordinate = field.coordinate;
      if (this.errors !== undefined || this.deadlineMisses || options[operationDeadline] !== undefined ||
          options.fallbackResolver || !coordinate ||
          (!step || step === true) && !(root && field.namedReturnType?.kind === Kind.ObjectType)) {
        this.resolveField(field, records, root);
        continue;
      }
      let args = EMPTY_VALUES;
      if (field.definition.arguments.length) {
        const result = this.coercion.arguments(field);
        if (!result.ok) {
          this.fail(this.fieldPosition(field, records[0]), field, result.error);
          continue;
        }
        args = result.value;
      }
      const batch = lookup(options.batchResolvers, coordinate);
      if (batch) {
        this.resolveBatch(batch, field, records, args, undefined);
        continue;
      }
      const explicit = lookup(options.resolvers, coordinate);
      if (explicit) {
        this.resolvePerObject(field, records, args, explicit);
        continue;
      }
      const plain = lookup(options.plainResolvers, coordinate);
      if (step && step !== true) {
        const prefix = plain
          ? this.completePlainScalarPrefix(field, records, step, plain, args)
          : this.completePropertyLeafPrefix(field, records, step);
        if (prefix) this.resumePreparedColumn(field, records, plain, prefix);
      } else {
        this.resolvePreparedConcreteRoot(field, records[0], args, plain);
      }
    }
  }

  private resolvePreparedConcreteRoot(
    field: FieldPlan, record: Target, args: Arguments, plain: PlainFieldResolver<Context> | undefined,
  ): void {
    const { source, data, position: parent } = record;
    const key = field.responseKey;
    const required = !field.nullable;
    let position: Position | undefined;
    try {
      let value = plain ? plain(source, args, this.context) : readFieldProperty(source, field.name);
      if (!plain && typeof value === 'function') {
        position = createPosition(parent, key, required, data);
        value = this.callPreparedDefault(value, source, field, position, args);
      }
      position ??= createPosition(parent, key, required, data);
      if (pending(value)) {
        write(position, null);
        this.settleField(value, position, field, args);
      } else {
        if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
        this.complete(field.definition.type, position, value, field, args, true, true);
      }
    } catch (cause) {
      position ??= createPosition(parent, key, required, data);
      if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
      this.fail(position, field, cause);
    }
  }

  private callPreparedDefault(
    property: Function, source: unknown, field: FieldPlan, position: Position, args: Arguments,
  ): unknown {
    const view = this.resolverFieldAt(field, args, position);
    const adapter = (this.options as ExecutionIntegrationOptions<Context>)[defaultMethod];
    return adapter ? adapter(property, source, args, this.context, view) : property.call(source, args, this.context, view);
  }

  private resumePreparedColumn(
    field: FieldPlan, records: readonly Target[], plain: PlainFieldResolver<Context> | undefined,
    [offset, first]: readonly [number, unknown],
  ): void {
    const key = field.responseKey;
    const required = !field.nullable;
    let count = 0;
    let column: PendingColumn | undefined;
    for (let i = offset; i < records.length; i++) {
      const { source, data, position: parent } = records[i];
      if (this.errors !== undefined && !isAlive(parent)) {
        if (i === offset) quiet(first);
        continue;
      }
      const position = createPosition(parent, key, required, data);
      try {
        let value = i === offset ? first : plain
          ? plain(source, EMPTY_VALUES, this.context) : readFieldProperty(source, field.name);
        if (!plain && typeof value === 'function') value = this.callPreparedDefault(value, source, field, position, EMPTY_VALUES);
        if (!pending(value)) {
          if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
          this.complete(field.definition.type, position, value, field, EMPTY_VALUES, true, true);
          continue;
        }
        write(position, null);
        if (records.length >= pendingColumnThreshold && !this.rootPosition.dead && !this.scannedPending && !this.pendingIndex &&
            !column?.tickets && ++count >= pendingColumnThreshold) {
          column ??= { positions: [], remaining: 0 };
          this.settleColumn(value, column, position, field, EMPTY_VALUES);
        } else {
          this.settleField(value, position, field, EMPTY_VALUES);
        }
      } catch (cause) {
        if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
        this.fail(position, field, cause);
      }
    }
  }

  private resolveBatch(
    batch: BatchResolver<Context>, field: FieldPlan, records: readonly Target[], args: Arguments,
    deadline: DeadlineOptions[typeof operationDeadline],
  ): void {
    const positions: Position[] = [];
    const parents: unknown[] = [];
    for (const record of records) {
      if (!isAlive(record.position)) continue;
      positions.push(this.fieldPosition(field, record));
      parents.push(record.source);
    }
    if (!positions.length) return;
    const signals: SignalScope[] = [];
    const access = this.resolverField(field, args, positions, signals);
    try {
      this.settle(batch(access, parents, this.context), positions, values => {
        this.releaseSignals(signals);
        if (!Array.isArray(values) || values.length !== positions.length) {
          quiet(values, 2);
          const cause = new TypeError('A batch resolver must return one result per parent.');
          for (const position of positions) this.fail(position, field, cause);
          return;
        }
        for (let i = 0; i < positions.length; i++) {
          const position = positions[i];
          try {
            if (isAlive(position)) this.complete(field.definition.type, position, values[i], field, access.args);
            else quietEntry(values, i);
          } catch (cause) {
            this.fail(position, field, cause);
          }
        }
      }, cause => {
        this.releaseSignals(signals);
        for (const position of positions) this.fail(position, field, cause);
      }, 2);
    } catch (cause) {
      if (deadlinePassed(deadline)) {
        this.missDeadline(positions);
        return;
      }
      this.releaseSignals(signals);
      for (const position of positions) this.fail(position, field, cause);
    }
  }

  protected dispatchPreparedStep(field: FieldPlan, records: readonly Target[]): void {
    const step = (field as FieldPlan & { [dispatchStep]?: true | Leaf })[dispatchStep];
    if (!step || records.length !== 1 ||
        this.options[operationDeadline] !== undefined || this.deadlineMisses) {
      this.resolveField(field, records);
      return;
    }
    const record = records[0];
    if (this.errors !== undefined && !isAlive(record.position)) return;
    const coordinates = field.coordinate!;
    const batch = lookup(this.options.batchResolvers, coordinates);
    if (batch) {
      this.resolveBatch(batch, field, records, EMPTY_VALUES, undefined);
      return;
    }

    const explicit = lookup(this.options.resolvers, coordinates);
    const plain = !explicit && lookup(this.options.plainResolvers, coordinates);
    const resolve = explicit ?? this.options.fallbackResolver;
    const parent = record.source;
    const key = field.responseKey;
    const required = !field.nullable;
    let position: Position | undefined;
    try {
      let value: unknown;
      if (plain) value = plain(parent, EMPTY_VALUES, this.context);
      else if (resolve) {
        position = createPosition(record.position, key, required, record.data);
        const view = this.resolverFieldAt(field, EMPTY_VALUES, position);
        value = resolve(parent, EMPTY_VALUES, this.context, view);
      } else {
        const property = readFieldProperty(parent, field.name);
        if (typeof property === 'function') {
          position = createPosition(record.position, key, required, record.data);
          const view = this.resolverFieldAt(field, EMPTY_VALUES, position);
          const adapter = (this.options as ExecutionIntegrationOptions<Context>)[defaultMethod];
          value = adapter ? adapter(property, parent, EMPTY_VALUES, this.context, view) :
            property.call(parent, EMPTY_VALUES, this.context, view);
        } else value = property;
      }
      if (step !== true) {
        if (value == null) {
          if (!required) {
            if (position?.ownedSignals) this.releaseSignals(position.ownedSignals);
            record.data[key] = null;
            return;
          }
        } else if (typeof value !== 'object' && typeof value !== 'function') {
          if (position?.ownedSignals) this.releaseSignals(position.ownedSignals);
          if (step.kind === Kind.ScalarType) {
            switch (step.name) {
              case 'Boolean': record.data[key] = canonicalBooleanResult(value); return;
              case 'ID': record.data[key] = canonicalIDResult(value); return;
              case 'Int': record.data[key] = canonicalIntResult(value); return;
              case 'String': record.data[key] = canonicalStringResult(value); return;
            }
          }
          record.data[key] = this.coercion.leaf(step, value);
          return;
        }
      }
      const deferred = pending(value);
      if (step === true && !deferred && (value == null ? !required : !isFieldFailure(value) && !isLazy(value) &&
          !(this.returnedErrors && value instanceof Error))) {
        if (position?.ownedSignals) this.releaseSignals(position.ownedSignals);
        if (this.errors !== undefined && !isAlive(record.position)) return;
        if (value == null) {
          record.data[key] = null;
          return;
        }
        position ??= createPosition(record.position, key, required, record.data);
        const data: Data = { ...emptyResponse, __proto__: null };
        record.data[key] = data;
        if (field.children) this.enqueueRecords(field.children, field.namedReturnType as ObjectType, { position, source: value, data });
        return;
      }
      position ??= createPosition(record.position, key, required, record.data);
      if (deferred) {
        write(position, null);
        this.settleField(value as PromiseLike<unknown>, position, field, EMPTY_VALUES);
      } else {
        if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
        this.complete(field.definition.type, position, value, field, EMPTY_VALUES, true, true);
      }
    } catch (cause) {
      position ??= createPosition(record.position, key, required, record.data);
      if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
      this.fail(position, field, cause);
    }
  }

  private fieldPosition(field: FieldPlan, record: Target): Position {
    const key = field.responseKey;
    record.data[key] = null;
    return createPosition(record.position, key, !field.nullable, record.data);
  }

  private resolverFieldAt(plan: FieldPlan, args: Arguments, position: Position): ResolverField {
    return new PositionResolverView(plan, args, this.variables, position, this.basePath, this.signals, this.deliverySignal, this.recipe);
  }

  private completePropertyLeafPrefix(
    field: FieldPlan, records: readonly Target[], leaf: Leaf,
  ): readonly [index: number, property: unknown] | undefined {
    const deadline = this.options[operationDeadline];
    if (deadline === undefined && records.length >= 8 && leaf.kind === Kind.ScalarType) {
      switch (leaf.name) {
        case 'ID': return this.completePropertyIDPrefix(field, records);
        case 'String': return this.completePropertyStringPrefix(field, records);
        case 'Int': return this.completePropertyIntPrefix(field, records);
        case 'Boolean': return this.completePropertyBooleanPrefix(field, records);
      }
    }
    const key = field.responseKey;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (this.errors !== undefined && !isAlive(record.position)) continue;
      try {
        const value = readFieldProperty(record.source, field.name);
        if (value == null ? !field.nullable : typeof value === 'object' || typeof value === 'function') return [index, value];
        const output = value == null ? null : this.coercion.leaf(leaf, value);
        if (deadline !== undefined && deadlinePassed(deadline)) return [index, value];
        record.data[key] = output;
      } catch (cause) {
        if (deadline !== undefined && deadlinePassed(deadline)) return [index, fieldFailure(cause)];
        this.fail(this.fieldPosition(field, record), field, cause);
      }
    }
  }

  private completePropertyIDPrefix(
    field: FieldPlan, records: readonly Target[],
  ): readonly [index: number, property: unknown] | undefined {
    const { responseKey: key, name } = field;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (this.errors !== undefined && !isAlive(record.position)) continue;
      try {
        const source = record.source;
        const value = source !== null && (typeof source === 'object' || typeof source === 'function')
          ? (source as Record<string, unknown>)[name] : undefined;
        if (value == null) {
          if (!field.nullable) return [index, value];
          record.data[key] = null;
        } else if (typeof value === 'object' || typeof value === 'function') {
          return [index, value];
        } else {
          record.data[key] = canonicalIDResult(value);
        }
      } catch (cause) {
        this.fail(this.fieldPosition(field, record), field, cause);
      }
    }
  }

  private completePropertyStringPrefix(
    field: FieldPlan, records: readonly Target[],
  ): readonly [index: number, property: unknown] | undefined {
    const { responseKey: key, name } = field;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (this.errors !== undefined && !isAlive(record.position)) continue;
      try {
        const source = record.source;
        const value = source !== null && (typeof source === 'object' || typeof source === 'function')
          ? (source as Record<string, unknown>)[name] : undefined;
        if (value == null) {
          if (!field.nullable) return [index, value];
          record.data[key] = null;
        } else if (typeof value === 'object' || typeof value === 'function') {
          return [index, value];
        } else {
          record.data[key] = canonicalStringResult(value);
        }
      } catch (cause) {
        this.fail(this.fieldPosition(field, record), field, cause);
      }
    }
  }

  private completePropertyIntPrefix(
    field: FieldPlan, records: readonly Target[],
  ): readonly [index: number, property: unknown] | undefined {
    const { responseKey: key, name } = field;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (this.errors !== undefined && !isAlive(record.position)) continue;
      try {
        const source = record.source;
        const value = source !== null && (typeof source === 'object' || typeof source === 'function')
          ? (source as Record<string, unknown>)[name] : undefined;
        if (value == null) {
          if (!field.nullable) return [index, value];
          record.data[key] = null;
        } else if (typeof value === 'object' || typeof value === 'function') {
          return [index, value];
        } else {
          record.data[key] = canonicalIntResult(value);
        }
      } catch (cause) {
        this.fail(this.fieldPosition(field, record), field, cause);
      }
    }
  }

  private completePropertyBooleanPrefix(
    field: FieldPlan, records: readonly Target[],
  ): readonly [index: number, property: unknown] | undefined {
    const { responseKey: key, name } = field;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (this.errors !== undefined && !isAlive(record.position)) continue;
      try {
        const source = record.source;
        const value = source !== null && (typeof source === 'object' || typeof source === 'function')
          ? (source as Record<string, unknown>)[name] : undefined;
        if (value == null) {
          if (!field.nullable) return [index, value];
          record.data[key] = null;
        } else if (typeof value === 'object' || typeof value === 'function') {
          return [index, value];
        } else {
          record.data[key] = canonicalBooleanResult(value);
        }
      } catch (cause) {
        this.fail(this.fieldPosition(field, record), field, cause);
      }
    }
  }

  private completePlainScalarPrefix(
    field: FieldPlan, records: readonly Target[], leaf: Leaf,
    resolve: PlainFieldResolver<Context>, args: Arguments,
  ): readonly [number, unknown] | undefined {
    const builtin = primitive(leaf);
    let plan: LeafResultCoercionPlan | undefined;
    const key = field.responseKey;
    const required = !field.nullable;
    const deadline = this.options[operationDeadline];
    for (let i = 0; i < records.length; i++) {
      const { position, source, data } = records[i];
      if (this.errors !== undefined && !isAlive(position)) continue;
      try {
        const value = resolve(source, args, this.context);
        if (value == null ? required : typeof value === 'object' || typeof value === 'function') return [i, value];
        const output = value == null ? null : builtin ? builtin(value)
          : coerceResult(plan ??= leafPlan(this.coercion, leaf), value);
        if (deadline !== undefined && deadlinePassed(deadline)) return [i, value];
        data[key] = output;
      } catch (cause) {
        if (deadline !== undefined && deadlinePassed(deadline)) return [i, fieldFailure(cause)];
        this.fail(createPosition(position, key, required, data), field, cause);
      }
    }
  }

  private resolvePerObject(
    field: FieldPlan, records: readonly Target[], valueArgs: Arguments, explicit: FieldResolver<Context> | undefined,
  ): void {
    const coordinates = field.coordinate;
    const plain = !explicit && coordinates && lookup(this.options.plainResolvers, coordinates);
    const useProperty = coordinates !== undefined && !field.parentType.name.startsWith('__');
    const resolve = explicit ?? (useProperty && !plain ? this.options.fallbackResolver : undefined);
    const type = field.definition.type;
    const namedType = field.namedReturnType;
    const leaf = (type.kind === Kind.NonNullType ? type.type : type).kind === Kind.NamedType &&
      (namedType?.kind === Kind.ScalarType || namedType?.kind === Kind.EnumType) ? namedType : undefined;
    const timed = this.options[operationDeadline] !== undefined;
    let prefetched: readonly [number, unknown] | undefined;
    if (leaf && plain) {
      prefetched = this.completePlainScalarPrefix(field, records, leaf, plain, valueArgs);
      if (!prefetched) return;
    } else if (leaf && useProperty && !resolve) {
      prefetched = this.completePropertyLeafPrefix(field, records, leaf);
      if (!prefetched) return;
    }
    const canonical = resolve && leaf?.kind === Kind.ScalarType ? leaf.name : undefined;
    const responseKey = field.responseKey;
    const required = !field.nullable;
    let pendingCount = 0;
    let column: PendingColumn | undefined;
    for (let index = prefetched?.[0] ?? 0; index < records.length; index++) {
      const record = records[index];
      if (this.errors !== undefined && !isAlive(record.position)) {
        if (prefetched?.[0] === index) quiet(prefetched[1]);
        continue;
      }
      const position = createPosition(record.position, responseKey, required, record.data);
      if (timed && this.fieldExpired(position, prefetched?.[0] === index ? prefetched[1] : undefined)) continue;
      const parent = record.source;
      try {
        let value: unknown;
        if (plain) {
          value = prefetched?.[0] === index ? prefetched[1] : plain(parent, valueArgs, this.context);
        } else if (resolve) {
          value = resolve(parent, valueArgs, this.context, this.resolverFieldAt(field, valueArgs, position));
        } else if (useProperty) {
          const property = prefetched?.[0] === index ? prefetched[1] : readFieldProperty(parent, field.name);
          if (typeof property === 'function') {
            const view = this.resolverFieldAt(field, valueArgs, position);
            const adapter = (this.options as ExecutionIntegrationOptions<Context>)[defaultMethod];
            value = adapter
              ? adapter(property, parent, valueArgs, this.context, view)
              : property.call(parent, valueArgs, this.context, view);
          } else {
            value = property;
          }
        } else {
          value = this.metaField(field, parent, valueArgs);
        }
        if (timed && this.fieldExpired(position, value)) continue;
        if (!timed && leaf && value != null && typeof value !== 'object' && typeof value !== 'function') {
          if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
          try {
            switch (canonical) {
              case 'Boolean': write(position, canonicalBooleanResult(value)); break;
              case 'ID': write(position, canonicalIDResult(value)); break;
              case 'Int': write(position, canonicalIntResult(value)); break;
              case 'String': write(position, canonicalStringResult(value)); break;
              default: write(position, this.coercion.leaf(leaf, value));
            }
          } catch (cause) {
            this.fail(position, field, cause);
          }
          continue;
        }
        if (timed) write(position, null);
        if (!pending(value)) {
          if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
          this.complete(field.definition.type, position, value, field, valueArgs, true, true);
          continue;
        }
        if (!timed) write(position, null);
        if (records.length >= pendingColumnThreshold && !this.rootPosition.dead && !this.scannedPending && !this.pendingIndex &&
          !column?.tickets && ++pendingCount >= pendingColumnThreshold) {
          column ??= { positions: [], remaining: 0 };
          this.settleColumn(value, column, position, field, valueArgs);
          continue;
        }
        this.settleField(value, position, field, valueArgs);
      } catch (cause) {
        if (timed && this.fieldExpired(position)) continue;
        if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
        this.fail(position, field, cause);
      }
    }
  }

  private metaField(field: FieldPlan, source: unknown, args: Arguments): unknown {
    if (field.name === '__typename') return field.parentType.name;
    if (field.name === '__schema') return introspectSchema(this.plan.schema);
    if (field.name === '__type') return introspectType(this.plan.schema, args.name as string);
    return isIntrospection(source) ? source.read(field.name, args.includeDeprecated === true) : undefined;
  }

  private complete(
    type: TypeRef, position: Position, value: unknown, field: FieldPlan, args: Arguments, fieldValue = true, synchronous = false,
  ): void {
    if (this.errors !== undefined && !isAlive(position)) {
      quiet(value);
      return;
    }
    if (this.options[operationDeadline] !== undefined && this.fieldExpired(position, value)) return;
    try {
      if (isFieldFailure(value)) {
        this.fail(position, field, failureCause(value));
        return;
      }
      if (isLazy<Context>(value)) {
        this.completeLazy(type, position, value, field, args, fieldValue);
        return;
      }
      if (!synchronous && pending(value)) {
        this.completePending(type, position, value, field, args, fieldValue);
        return;
      }
      if (this.returnedErrors && value instanceof Error) {
        this.fail(position, field, value);
        return;
      }
      if (value == null) {
        if (position.required) this.failNull(position, field);
        else write(position, null);
        return;
      }
      if (type.kind === Kind.NonNullType) type = type.type;
      if (type.kind === Kind.ListType) {
        if (this.delivery && this.completeIncrementalList(this.delivery, type.type, position, value, field, args, fieldValue)) return;
        const iterator = typeof value === 'object' && Symbol.iterator in value && value[Symbol.iterator];
        if (typeof iterator !== 'function') throw new TypeError('A list field must return an iterable.');
        const itemType = type.type;
        const required = itemType.kind === Kind.NonNullType;
        const named = (required ? itemType.type : itemType).kind === Kind.NamedType
          ? field.namedReturnType : undefined;
        if (named && Array.isArray(value)) {
          if (!this.options.objectLoaders && (named.kind === Kind.ObjectType ||
              (named.kind === Kind.InterfaceType || named.kind === Kind.UnionType) &&
              !this.options.abstractResolvers && this.options[operationDeadline] === undefined)) {
            this.completeObjectArray(itemType, required, position, value, field, args,
              named.kind === Kind.ObjectType ? named : named.name, iterator === Array.prototype[Symbol.iterator]);
            return;
          }
          if (named.kind === Kind.ScalarType || named.kind === Kind.EnumType) {
            this.completeLeafArray(itemType, required, position, value, field, args, named);
            return;
          }
        }
        const result: unknown[] = [];
        write(position, result);
        const timed = this.options[operationDeadline] !== undefined;
        for (const entry of value as Iterable<unknown>) {
          if (timed && this.listExpired(position)) {
            quiet(entry);
            quiet(value);
            break;
          }
          const index = result.length;
          result.push(null);
          const child = createPosition(position, index, required, result);
          this.complete(itemType, child, entry, field, args, false);
          if (this.errors !== undefined && !isAlive(position)) {
            quiet(value);
            break;
          }
        }
        return;
      }
      const schemaType = field.namedReturnType;
      if (!schemaType) throw new TypeError('Unknown field type ' + type.name + '.');
      if (schemaType.kind === Kind.ScalarType || schemaType.kind === Kind.EnumType) {
        const output = this.coercion.leaf(schemaType, value);
        if (this.options[operationDeadline] === undefined || !this.fieldExpired(position)) write(position, output);
      } else if (schemaType.kind === Kind.ObjectType) {
        const loadable = this.options.objectLoaders && position.loadedObject !== schemaType.name && lookup(this.options.objectLoaders, schemaType.name);
        if (loadable && loadable.isKey(value)) {
          position.loadedObject = schemaType.name;
          this.completeLazy(type, position, lazy<unknown, Context, unknown>(loadable.loader, value), field, args, fieldValue);
          return;
        }
        if (!field.children || !this.projectRoot(position, field, value)) {
          this.completeObject(position, value, schemaType, field.children);
        }
      } else if (schemaType.kind === Kind.InterfaceType || schemaType.kind === Kind.UnionType) {
        this.resolveAbstract(position, value, field, args, schemaType.name);
      } else {
        throw new TypeError('A field cannot return an input object type.');
      }
    } catch (cause) {
      if (type.kind === Kind.ListType) quiet(value);
      if (this.options[operationDeadline] !== undefined &&
          (type.kind === Kind.ListType ? this.listExpired(position) : this.fieldExpired(position))) return;
      this.fail(position, field, cause);
    }
  }

  protected resolveAbstract(position: Position, value: NonNullable<unknown>, field: FieldPlan, args: Arguments, abstractName: string): void {
    if (typeof value !== 'object' && typeof value !== 'function')
      throw new TypeError('Abstract type ' + abstractName + ' must resolve from an object.');
    write(position, null);
    const resolve = lookup(this.options.abstractResolvers, abstractName);
    if (!resolve) {
      const name = '__typename' in value ? value.__typename : undefined;
      if (typeof name === 'string') {
        this.completeAbstract(position, value, field, abstractName, name);
        return;
      }
      this.settleAbstractName(position, value, field, abstractName, name);
      return;
    }
    const abstractSignals: SignalScope[] = [];
    const named = resolve(value, this.context, this.resolverField(field, args, [position], abstractSignals));
    this.settle(named, [position], name => {
      this.releaseSignals(abstractSignals);
      this.completeAbstract(position, value, field, abstractName, name);
    }, cause => {
      this.releaseSignals(abstractSignals);
      this.fail(position, field, cause);
    });
  }

  private settleAbstractName(position: Position, value: unknown, field: FieldPlan, abstractName: string, name: unknown): void {
    this.settle(name, [position], name => this.completeAbstract(position, value, field, abstractName, name),
      cause => this.fail(position, field, cause));
  }

  private abstractObject(position: Position, field: FieldPlan, abstractName: string, name: unknown): ObjectType | undefined {
    const object = typeof name === 'string' ? this.plan.schema.types.get(name) : undefined;
    if (object?.kind !== Kind.ObjectType || !hasPossibleType(this.plan.schema.possibleTypes.get(abstractName), object)) {
      this.fail(position, field, 'Abstract type ' + abstractName + ' must resolve to one of its possible object types.');
      return;
    }
    return object;
  }

  private completeAbstract(position: Position, value: unknown, field: FieldPlan, abstractName: string, name: unknown): void {
    if (this.errors !== undefined && !isAlive(position)) return;
    const object = this.abstractObject(position, field, abstractName, name);
    if (!object) return;
    const loadable = this.options.objectLoaders && lookup(this.options.objectLoaders, object.name);
    if (loadable?.isKey(value)) {
      this.fail(position, field, 'Abstract type ' + abstractName + ' cannot return a bare loader key.');
      return;
    }
    this.completeObject(position, value, object, field.children);
  }

  protected completeLazy(
    type: TypeRef, position: Position, value: LazyValue<unknown, Context>, field: FieldPlan, args: Arguments, fieldValue: boolean,
  ): void {
    validateLazy(value);
    write(position, null);
    const lazyQueue: LoaderQueue<Context> = this.lazyQueue ??= { order: 0 };
    const queue = lazyQueue.pending ??= new Map<LoaderSource<unknown, Context>, Deferred<Context>[]>();
    let list = queue.get(value.loader);
    if (!list) queue.set(value.loader, list = []);
    list.push({ order: lazyQueue.order++, lazy: value, position, complete: result => this.complete(type, position, result, field, args, fieldValue) });
  }

  private completePending(
    type: TypeRef, position: Position, value: PromiseLike<unknown>, field: FieldPlan, args: Arguments, fieldValue: boolean,
  ): void {
    this.settlePending(value, [position], value => this.complete(type, position, value, field, args, fieldValue),
      cause => this.fail(position, field, cause));
  }

  private projectRoot(position: Position, field: FieldPlan, value: unknown): boolean {
    if (position.parent !== this.rootPosition || this.delivery || this.options.objectLoaders ||
        this.plan.operation.operation !== 'query' ||
        field !== rootFieldSchedule(this.plan)) return false;
    const projected = tryDepthCompletion(this.plan, field, value, this.options, this.coercion);
    if (projected === undefined) return false;
    if (this.options[operationDeadline] !== undefined && this.fieldExpired(position)) return true;
    write(position, projected);
    position.target = releasedTarget;
    return true;
  }

  private completeObjectArray(
    type: TypeRef, required: boolean, position: Position, entries: readonly unknown[], field: FieldPlan,
    args: Arguments, object: ObjectType | string, standardIterator: boolean,
  ): void {
    const scope = field.children;
    if (typeof object !== 'string' && scope && this.projectRoot(position, field, entries)) return;
    const isFailedEntry = isFieldFailure;
    const isLazyEntry = isLazy<Context>;
    const isPendingEntry = pending;
    const returnedErrors = this.returnedErrors;
    const length = standardIterator ? entries.length : 0;
    const capacity = Number.isSafeInteger(length) && length > 0 ? Math.min(length, 65536) : 0;
    const result = new Array<unknown>(capacity);
    const groups = typeof object === 'string' ? new Map<string, { type: ObjectType; records: Target[] }>() : undefined;
    const records = !groups && scope ? new Array<Target>(capacity) : undefined;
    let count = 0;
    let size = 0;
    write(position, result);
    const timed = this.options[operationDeadline] !== undefined;
    for (const entry of entries) {
      if (timed && this.listExpired(position)) {
        quiet(entry);
        quiet(entries);
        break;
      }
      const index = size++;
      const child = createPosition(position, index, required, result);
      try {
        if (entry == null) {
          result[index] = null;
          if (required) this.failNull(child, field);
        } else if (isFailedEntry(entry)) {
          result[index] = null;
          this.fail(child, field, failureCause(entry));
        } else if (isLazyEntry(entry)) {
          result[index] = null;
          this.completeLazy(type, child, entry, field, args, false);
        } else if (isPendingEntry(entry)) {
          result[index] = null;
          this.completePending(type, child, entry, field, args, false);
        } else if (returnedErrors && entry instanceof Error) {
          result[index] = null;
          this.fail(child, field, entry);
        } else if (typeof object === 'string') {
          result[index] = null;
          if (typeof entry !== 'object' && typeof entry !== 'function')
            throw new TypeError('Abstract type ' + object + ' must resolve from an object.');
          const name = '__typename' in entry ? entry.__typename : undefined;
          if (typeof name !== 'string') {
            this.settleAbstractName(child, entry, field, object, name);
          } else {
            let group = groups!.get(name);
            if (!group) {
              const type = this.abstractObject(child, field, object, name);
              if (type) groups!.set(name, group = { type, records: [] });
            }
            if (group) {
              const data: Data = { ...emptyResponse, __proto__: null };
              result[index] = data;
              group.records.push({ position: child, source: entry, data });
            }
          }
        } else {
          const data: Data = { ...emptyResponse, __proto__: null };
          result[index] = data;
          if (records) records[count++] = { position: child, source: entry, data };
        }
      } catch (cause) {
        result[index] = null;
        this.fail(child, field, cause);
      }
      if (this.errors !== undefined && !isAlive(position)) {
        quiet(entries);
        break;
      }
    }
    result.length = size;
    if (!scope || this.errors !== undefined && !isAlive(position)) return;
    if (typeof object === 'string') {
      for (const group of groups!.values()) this.enqueueRecords(scope, group.type, group.records);
    } else if (count) {
      records!.length = count;
      this.enqueueRecords(scope, object, records!);
    }
  }

  private completeLeafArray(
    type: TypeRef, required: boolean, position: Position, entries: readonly unknown[], field: FieldPlan,
    args: Arguments, leaf: Leaf,
  ): void {
    const result: unknown[] = [];
    write(position, result);
    const timed = this.options[operationDeadline] !== undefined;
    for (const entry of entries) {
      if (timed && this.listExpired(position)) {
        quiet(entry);
        quiet(entries);
        break;
      }
      const index = result.length;
      result.push(null);
      if (entry != null && typeof entry !== 'object' && typeof entry !== 'function') {
        try {
          const output = this.coercion.leaf(leaf, entry);
          if (timed && this.listExpired(position)) {
            quiet(entries);
            break;
          }
          result[index] = output;
        } catch (cause) {
          this.fail(createPosition(position, index, required, result), field, cause);
        }
      } else {
        this.complete(type, createPosition(position, index, required, result), entry, field, args, false);
      }
      if (this.errors !== undefined && !isAlive(position)) {
        quiet(entries);
        break;
      }
    }
  }

  private completeIncrementalList(
    delivery: IncrementalDelivery<Context>, type: TypeRef, position: Position, value: NonNullable<unknown>, field: FieldPlan,
    args: Arguments, fieldValue: boolean,
  ): boolean {
    const stream = fieldValue ? delivery.streamOptions(field) : undefined;
    const cursor = delivery.source(value, () => isAlive(position), stream !== undefined, position);
    if (!cursor) return false;
    const result: unknown[] = [];
    write(position, result);
    const limit = stream?.initialCount ?? Infinity;
    const required = type.kind === Kind.NonNullType;

    const add = (item: IteratorResult<unknown>) => {
      if (item.done) return;
      const entry = item.value;
      if (!isAlive(position)) {
        quiet(entry);
        return;
      }
      if (this.options[operationDeadline] !== undefined && this.listExpired(position, entry)) {
        delivery.release(cursor);
        return;
      }
      const index = result.length;
      result.push(null);
      const child = createPosition(position, index, required, result);
      this.complete(type, child, entry, field, args, false);
    };
    const fail = (cause: unknown) => {
      const expired = this.options[operationDeadline] !== undefined && this.listExpired(position);
      delivery.release(cursor);
      if (!expired) this.fail(position, field, cause);
    };
    const read = (): PromiseOrValue<void> => {
      while (isAlive(position) && result.length < limit && !cursor.done) {
        const item = cursor.read();
        if (pending(item)) return Promise.resolve(item).then(value => { add(value); return read(); }).catch(cause => {
          if (this.options[operationDeadline] === undefined || !this.listExpired(position)) throw cause;
          delivery.release(cursor);
        });
        add(item);
      }
    };
    try {
      this.settle(read(), [position], () => {
        if (stream && isAlive(position) && cursor.hasRemainder()) {
          delivery.stream(field, type, args, cursor, result.length, stream.label, this.responsePath(position), this.boundaryPath(position));
        } else {
          delivery.release(cursor);
        }
      }, fail);
    } catch (cause) {
      fail(cause);
    }
    return true;
  }

  private completeObject(position: Position, source: unknown, type: ObjectType, scope: SelectionScope | undefined): void {
    const data: Data = { ...emptyResponse, __proto__: null };
    write(position, data);
    if (scope) this.enqueueRecords(scope, type, { position, source, data });
  }

  private settle<T>(
    value: PromiseOrValue<T>, positions: readonly Position[], success: (value: T) => void, failure: (cause: unknown) => void,
    depth = 1,
  ): void {
    if (!pending(value, depth)) {
      if (deadlinePassed(this.options[operationDeadline])) {
        this.missDeadline(positions);
        quiet(value, depth);
        return;
      }
      success(value);
      return;
    }
    this.settlePending(value, positions, success, failure, depth);
  }

  protected settlePending<T>(
    value: PromiseLike<T>, positions: readonly Position[], success: (value: T) => void, failure: (cause: unknown) => void,
    depth = 1,
  ): void {
    if (this.rootPosition.dead) {
      quiet(value, depth);
      return;
    }
    const ticket = { positions };
    (this.active ??= new Set()).add(ticket);
    if (this.pendingIndex) this.indexTicket(ticket, this.pendingIndex);
    Promise.resolve(value).then(
      value => {
        const finished = this.finishTicket(ticket, () => {
          try {
            success(value);
          } catch (cause) {
            failure(cause);
          }
        });
        if (!finished) quiet(value, depth);
      },
      cause => this.finishTicket(ticket, () => failure(cause)),
    );
  }

  private settleField(value: PromiseLike<unknown>, position: Position, field: FieldPlan, args: Arguments): void {
    this.settlePending(value, [position], value => {
      if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
      this.complete(field.definition.type, position, value, field, args);
    }, cause => {
      if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
      this.fail(position, field, cause);
    });
  }

  protected settleColumn(
    value: PromiseLike<unknown>, column: PendingColumn, position: Position,
    field: FieldPlan, args: Arguments,
  ): void {
    const slot = column.positions.length;
    column.positions.push(position);
    if (column.remaining++ === 0) (this.active ??= new Set()).add(column);
    Promise.resolve(value).then(
      value => {
        if (!this.takeColumnPosition(column, slot, position)) {
          quiet(value);
          return;
        }
        if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
        try {
          this.complete(field.definition.type, position, value, field, args);
        } catch (cause) {
          this.fail(position, field, cause);
        }
        this.requestDrain();
      },
      cause => {
        if (!this.takeColumnPosition(column, slot, position)) return;
        if (position.ownedSignals) this.releaseSignals(position.ownedSignals);
        this.fail(position, field, cause);
        this.requestDrain();
      },
    );
  }

  private takeColumnPosition(column: PendingColumn, slot: number, position: Position): boolean {
    if (this.finished) return false;
    if (deadlinePassed(this.options[operationDeadline])) {
      this.missDeadline();
      this.requestDrain();
      return false;
    }
    if (column.tickets) {
      const ticket = column.tickets.get(position);
      column.tickets.delete(position);
      if (!ticket || !this.active?.delete(ticket)) return false;
      if (this.pendingIndex) this.unindexTicket(ticket, this.pendingIndex);
      return true;
    }
    if (column.positions[slot] === undefined) return false;
    column.positions[slot] = undefined;
    if (--column.remaining === 0) this.active?.delete(column);
    return true;
  }

  private finishTicket(ticket: Pending, finish: () => void): boolean {
    if (this.finished) return false;
    if (deadlinePassed(this.options[operationDeadline])) {
      this.missDeadline();
      this.requestDrain();
      return false;
    }
    if (!this.active?.delete(ticket)) return false;
    if (this.pendingIndex) this.unindexTicket(ticket, this.pendingIndex);
    finish();
    this.requestDrain();
    return true;
  }

  private failCollection(position: Position, failure: FragmentArgumentError, coordinate?: string): void {
    if (!isAlive(position)) return;
    const errorPath = this.responsePath(position);
    (this.errors ??= []).push({ ...failure.error, coordinate, ...(errorPath.length ? { path: errorPath } : {}) });
    this.nullPosition(position);
  }

  private failNull(position: Position, field: FieldPlan): void {
    this.fail(position, field, 'Cannot return null for non-nullable field ' + (field.coordinate ?? field.name) + '.');
  }

  private fail(position: Position, field: FieldPlan, cause: unknown): void {
    if (!isAlive(position)) return;
    const extensions = cause !== null && typeof cause === 'object' && 'extensions' in cause &&
      typeof cause.extensions === 'object' && cause.extensions !== null && !Array.isArray(cause.extensions)
      ? cause.extensions as Readonly<Record<string, unknown>> : undefined;
    (this.errors ??= []).push({ message: message(cause), path: this.responsePath(position), coordinate: field.coordinate, cause, extensions });
    this.nullPosition(position);
  }

  private nullPosition(position: Position): void {
    let nullable = position;
    while (nullable.required && nullable.parent) nullable = nullable.parent;
    nullable.dead = true;
    write(nullable, null);
    this.cancelDeadWork(nullable);
  }

  private indexTicket(ticket: Pending, index: PendingIndex): void {
    if (ticket.dynamic || ticket.positions.length !== 1 || !isAlive(ticket.positions[0])) {
      index.unindexed.add(ticket);
      return;
    }
    for (let position = ticket.positions[0]; position.parent; position = position.parent) {
      if (position.required) continue;
      let tickets = index.byBoundary.get(position);
      if (!tickets) index.byBoundary.set(position, tickets = new Set());
      tickets.add(ticket);
    }
  }

  private unindexTicket(ticket: Pending, index: PendingIndex): void {
    if (index.unindexed.delete(ticket)) return;
    for (let position = ticket.positions[0]; position.parent; position = position.parent) {
      if (position.required) continue;
      const tickets = index.byBoundary.get(position)!;
      tickets.delete(ticket);
      if (!tickets.size) index.byBoundary.delete(position);
    }
  }

  private cancelDeadWork(boundary: Position): void {
    if (boundary.parent) this.delivery?.discardSources(boundary);
    else this.delivery?.discardDeadSources();
    const active = this.active;
    const index = this.pendingIndex;
    if (this.rootPosition.dead) {
      if (active) {
        for (const ticket of active) {
          if ('remaining' in ticket) ticket.positions.length = 0;
        }
        active.clear();
      }
      this.pendingIndex = undefined;
    } else if (index && active) {
      const tickets = index.byBoundary.get(boundary);
      if (tickets) {
        for (const ticket of tickets) {
          active.delete(ticket);
          this.unindexTicket(ticket, index);
        }
      }
      for (const ticket of index.unindexed) {
        if (!someAlive(ticket)) {
          active.delete(ticket);
          index.unindexed.delete(ticket);
        }
      }
    } else if (active?.size) {
      for (const ticket of active) {
        if ('remaining' in ticket) {
          active.delete(ticket);
          const positions = ticket.positions;
          const tickets = ticket.tickets = new WeakMap<Position, Pending>();
          for (const position of positions) {
            if (!position || !isAlive(position)) continue;
            const individual = { positions: [position] };
            tickets.set(position, individual);
            active.add(individual);
          }
          positions.length = 0;
        } else if (!someAlive(ticket)) active.delete(ticket);
      }
      if (this.scannedPending && active.size) {
        const index: PendingIndex = { byBoundary: new Map(), unindexed: new Set() };
        for (const ticket of active) {
          if (!('remaining' in ticket)) this.indexTicket(ticket, index);
        }
        this.pendingIndex = index;
      }
      this.scannedPending = active.size > 0;
    }
    this.signals.cancelUnder(boundary);
  }

  private cancelDeadSignals(signals: readonly SignalScope[]): void {
    for (const signal of signals) {
      if (this.signals.has(signal) && !someAlive(signal)) this.signals.cancel(signal);
    }
  }

  private settleLoader<T>(
    value: PromiseOrValue<T>, positions: Position[], success: (value: T) => void, failure: (cause: unknown) => void,
    signals: readonly SignalScope[], depth = 1,
  ): Pending | undefined {
    if (this.rootPosition.dead) {
      quiet(value, depth);
      return;
    }
    if (!pending(value, depth)) {
      if (!this.finished && deadlinePassed(this.options[operationDeadline])) this.missDeadline(positions);
      success(value);
      return;
    }
    const ticket: Pending = { positions, dynamic: true };
    if (!this.finished && !this.deadlineMisses && positions.some(isAlive)) {
      (this.active ??= new Set()).add(ticket);
      if (this.pendingIndex) this.indexTicket(ticket, this.pendingIndex);
    }
    const finish = (callback: () => void) => {
      if (!this.finished && deadlinePassed(this.options[operationDeadline])) this.missDeadline(positions);
      if (this.active?.delete(ticket) && this.pendingIndex) this.unindexTicket(ticket, this.pendingIndex);
      callback();
      this.cancelDeadSignals(signals);
      if (!this.finished) this.requestDrain();
    };
    Promise.resolve(value).then(
      result => finish(() => {
        try { success(result); } catch (cause) { failure(cause); }
      }),
      cause => finish(() => failure(cause)),
    );
    return ticket;
  }

  private deliverLoader(entry: Deferred<Context>, value: unknown): void {
    if (this.finished || !isAlive(entry.position)) {
      quiet(value);
      return;
    }
    if (this.options[operationDeadline] !== undefined && this.fieldExpired(entry.position, value)) return;
    try {
      const select = getLazySelect(entry.lazy);
      entry.complete(isFieldFailure(value) || !select ? value : select(value));
    } catch (cause) {
      entry.complete(fieldFailure(cause));
    }
  }

  protected drainLoaders(): void {
    const lazyQueue = this.lazyQueue!;
    const entries = lazyQueue.pending!;
    lazyQueue.pending = undefined;
    const ready = new Map<Deferred<Context>, unknown>();
    const flush = { collecting: true };
    for (const [source, requests] of entries) {
      const alive = requests.every(entry => isAlive(entry.position)) ? requests : requests.filter(entry => isAlive(entry.position));
      if (!alive.length) continue;
      if (this.deadlineMisses || deadlinePassed(this.options[operationDeadline])) {
        this.missDeadline(alive.map(entry => entry.position));
        continue;
      }
      const configuration = loaderConfiguration(source);
      let cache: Map<unknown, LoaderEntry<Context>> | undefined;
      if (configuration?.cache) {
        const epoch = this.serial?.index ?? 0;
        if (lazyQueue.cacheEpoch !== epoch) {
          lazyQueue.cache = undefined;
          lazyQueue.cacheEpoch = epoch;
        }
        const caches = lazyQueue.cache ??= new Map();
        cache = caches.get(source);
        if (!cache) caches.set(source, cache = new Map());
      }
      const misses = new Map<unknown, LoaderPending<Context>>();
      const keys: unknown[] = [];
      const fresh: Deferred<Context>[] = [];
      let distributing: Map<Deferred<Context>, unknown> | undefined;
      const deliver = (entry: Deferred<Context>, value: unknown) => {
        if (flush.collecting) ready.set(entry, value);
        else if (distributing) distributing.set(entry, value);
        else this.deliverLoader(entry, value);
      };
      for (const entry of alive) {
        if (this.rootPosition.dead) break;
        if (this.options[operationDeadline] !== undefined && this.fieldExpired(entry.position)) continue;
        try {
          const key = configuration?.cacheKey ? configuration.cacheKey(entry.lazy.key) : entry.lazy.key;
          if (this.options[operationDeadline] !== undefined && this.fieldExpired(entry.position)) continue;
          let prior = cache?.get(key);
          if (prior && !('value' in prior) && prior.batch?.signal.aborted) {
            cache!.delete(key);
            prior = undefined;
          }
          if (prior && 'value' in prior) {
            ready.set(entry, prior.value);
            continue;
          }
          let slot = prior ?? misses.get(key);
          if (!slot) {
            slot = { requests: [], positions: [], batch: undefined };
            misses.set(key, slot);
            keys.push(entry.lazy.key);
            cache?.set(key, slot);
          }
          slot.requests.push(entry);
          slot.positions.push(entry.position);
          if (slot.batch) {
            slot.batch.positionIndices.set(entry.position, slot.batch.positions.length);
            slot.batch.positions.push(entry.position);
            slot.batch.requests.push(entry);
          } else fresh.push(entry);
          if (slot.ticket && !this.active?.has(slot.ticket)) {
            (this.active ??= new Set()).add(slot.ticket);
            if (this.pendingIndex) this.indexTicket(slot.ticket, this.pendingIndex);
          }
        } catch (cause) {
          ready.set(entry, fieldFailure(cause));
        }
      }
      if (misses.size && !this.rootPosition.dead) {
        if (this.deadlineMisses || deadlinePassed(this.options[operationDeadline])) {
          for (const [key, slot] of misses) if (cache?.get(key) === slot) cache.delete(key);
          this.missDeadline(alive.map(entry => entry.position));
          continue;
        }
        const positions: Position[] = [];
        const positionIndices = new Map<Position, number>();
        for (const slot of misses.values()) {
          for (const position of slot.positions) {
            positionIndices.set(position, positions.length);
            positions.push(position);
          }
        }
        const owned: SignalScope[] = [];
        const batch: LoaderBatch<Context> = {
          requests: fresh, positions, positionIndices, signal: this.signalFor(positions, owned), remaining: misses.size,
        };
        for (const slot of misses.values()) slot.batch = batch;
        const finish = (key: unknown, slot: LoaderPending<Context>, value: unknown) => {
          if (cache?.get(key) === slot) {
            if (!this.finished && !this.deadlineMisses && !isFieldFailure(value) && !isLazy(value) && !batch.signal.aborted && slot.positions.some(isAlive)) {
              cache.set(key, { value });
            } else cache.delete(key);
          }
          for (const position of slot.positions) {
            const index = batch.positionIndices.get(position);
            if (index === undefined) continue;
            const last = batch.positions.pop()!;
            batch.positionIndices.delete(position);
            if (index < batch.positions.length) {
              batch.positions[index] = last;
              batch.positionIndices.set(last, index);
            }
          }
          slot.ticket = undefined;
          if (--batch.remaining === 0) this.releaseSignals(owned);
          for (const entry of slot.requests) deliver(entry, value);
          slot.requests.length = 0;
        };
        const fail = (cause: unknown) => {
          const settled = distributing = flush.collecting ? undefined : new Map();
          for (const [key, slot] of misses) finish(key, slot, fieldFailure(cause));
          distributing = undefined;
          if (settled) for (const entry of batch.requests) if (settled.has(entry)) deliver(entry, settled.get(entry));
        };
        try {
          const load = typeof source === 'function' ? source : source.batch;
          if (this.deadlineMisses || deadlinePassed(this.options[operationDeadline])) {
            for (const [key, slot] of misses) if (cache?.get(key) === slot) cache.delete(key);
            this.releaseSignals(owned);
            this.missDeadline(positions);
            continue;
          }
          const values = load(keys, this.context, batch.signal);
          const ticket = this.settleLoader(values, positions, result => {
            if (!Array.isArray(result) || result.length !== misses.size) {
              if (Array.isArray(result)) quiet(result, 2);
              fail(new TypeError('A loader must return one result per key.'));
              return;
            }
            const settled = distributing = flush.collecting ? undefined : new Map();
            let index = 0;
            for (const [key, slot] of misses) {
              if (this.finished || this.deadlineMisses || (this.errors !== undefined && !slot.positions.some(isAlive))) {
                if (!this.finished && this.deadlineMisses) this.missDeadline(slot.positions);
                quietEntry(result, index++);
                slot.requests.length = 0;
                finish(key, slot, undefined);
                continue;
              }
              try {
                slot.ticket = this.settleLoader(result[index++], slot.positions,
                  value => finish(key, slot, value), cause => finish(key, slot, fieldFailure(cause)), owned);
              } catch (cause) {
                finish(key, slot, fieldFailure(cause));
              }
            }
            distributing = undefined;
            if (settled) for (const entry of batch.requests) if (settled.has(entry)) deliver(entry, settled.get(entry));
          }, fail, owned, 2);
          if (ticket) for (const slot of misses.values()) slot.ticket = ticket;
        } catch (cause) {
          fail(cause);
        }
      }
    }
    flush.collecting = false;
    for (const [entry, value] of [...ready].sort(([left], [right]) => left.order - right.order)) {
      this.deliverLoader(entry, value);
    }
    if (this.deadlineMisses) {
      const current = [...entries.values()].flat()
        .filter(entry => this.deadlineMisses!.has(entry.position)).sort((left, right) => left.order - right.order);
      const positions = new Set(current.map(entry => entry.position));
      const previous = [...this.deadlineMisses].filter(position => !positions.has(position));
      this.deadlineMisses = new Set([...previous, ...positions]);
    }
  }

}

interface PreparedWave extends Work {
  readonly fields: readonly FieldPlan[];
}

class DirectRecipeEngine<Context> extends Engine<Context> {
  protected override fieldsFor(scope: SelectionScope, type: ObjectType): readonly FieldPlan[] {
    return (scope instanceof RecipeScope ? scope.fields(type) : undefined) ?? super.fieldsFor(scope, type);
  }
}

export class PreparedColumnEngine<Context> extends DirectRecipeEngine<Context> {
  protected override resolveRecord(work: Work): void {
    const scope = work.scope;
    const fields = scope instanceof RecipeScope ? scope.fields(work.type) : undefined;
    if (fields) this.resolvePreparedColumns(work, fields);
    else super.resolveRecord(work);
  }
}

export class PreparedEngine<Context> extends DirectRecipeEngine<Context> {
  private ready: PreparedWave | undefined;
  private queued = false;

  protected override enqueueRecords(scope: SelectionScope, type: ObjectType, target: Target | Target[]): void {
    if (!this.queued) {
      const ready = this.ready;
      const depth = (Array.isArray(target) ? target[0] : target).position.depth;
      if (ready) {
        if (ready.depth === depth && ready.scope === scope && ready.type === type) {
          appendRecords(ready.records, target);
          return;
        }
      } else {
        const fields = scope instanceof RecipeScope ? scope.fields(type) : undefined;
        if (fields) {
          this.ready = { depth, scope, type, fields, records: recordsOf(target) };
          return;
        }
      }
      this.useQueue();
    }
    super.enqueueRecords(scope, type, target);
  }

  protected override drain(): ExecutionResult | undefined {
    while (this.ready) {
      const { fields, records } = this.ready;
      this.ready = undefined;
      for (let i = 0; i < fields.length; i++) this.dispatchPreparedStep(fields[i], records);
      if (this.lazyQueue?.pending) this.drainLoaders();
    }
    return super.drain();
  }

  private useQueue(): void {
    this.queued = true;
    const ready = this.ready;
    if (!ready) return;
    this.ready = undefined;
    super.enqueueRecords(ready.scope, ready.type, ready.records);
  }

  protected override resolveAbstract(position: Position, value: NonNullable<unknown>, field: FieldPlan, args: Arguments, abstractName: string): void {
    this.useQueue();
    super.resolveAbstract(position, value, field, args, abstractName);
  }

  protected override completeLazy(
    type: TypeRef, position: Position, value: LazyValue<unknown, Context>, field: FieldPlan, args: Arguments, fieldValue: boolean,
  ): void {
    this.useQueue();
    super.completeLazy(type, position, value, field, args, fieldValue);
  }

  protected override settlePending<T>(
    value: PromiseLike<T>, positions: readonly Position[], success: (value: T) => void, failure: (cause: unknown) => void,
    depth?: number,
  ): void {
    this.useQueue();
    super.settlePending(value, positions, success, failure, depth);
  }

  protected override settleColumn(
    value: PromiseLike<unknown>, column: PendingColumn, position: Position, field: FieldPlan, args: Arguments,
  ): void {
    this.useQueue();
    super.settleColumn(value, column, position, field, args);
  }
}
