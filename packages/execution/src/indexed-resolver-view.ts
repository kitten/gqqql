// @ref LLP 0009#per-object-resolver-info
import { streamSuppressed, type FieldPlan } from './plan';
import { resolverChildren, selectionKey, selectionFor, type SelectionSource } from './selection';
import type { Arguments, ResolverField } from './resolvers';

export class IndexedResolverView implements ResolverField {
  readonly #source: SelectionSource;
  readonly #field: FieldPlan;
  readonly #args: Arguments;
  readonly #path: ResolverField['path'];
  readonly #signalAt: ResolverField['signalAt'];
  readonly #signalIndex: number;

  constructor(
    field: FieldPlan,
    args: Arguments,
    source: SelectionSource,
    path: ResolverField['path'],
    signalAt: ResolverField['signalAt'],
    signalIndex: number,
  ) {
    this.#source = source;
    this.#field = field;
    this.#args = args;
    this.#path = path;
    this.#signalAt = signalAt;
    this.#signalIndex = signalIndex;
  }

  get name() {
    return this.#field.name;
  }
  get responseKey() {
    return this.#field.responseKey;
  }
  get definition() {
    return this.#field.definition;
  }
  get parentType() {
    return this.#field.parentType;
  }
  get namedReturnType() {
    return this.#field.namedReturnType;
  }
  get coordinate() {
    return this.#field.coordinate;
  }
  get nullable() {
    return this.#field.nullable;
  }
  get node() {
    return this.#field.node;
  }
  [selectionKey]() {
    return selectionFor(this.#source, this.#field);
  }
  get children() {
    return resolverChildren(this.#source, this.#field);
  }
  get mergedNodes() {
    return this.#field.mergedNodes;
  }
  get streamSuppressed() {
    return streamSuppressed(this.#field);
  }
  get schema() {
    return this.#source.plan.schema;
  }
  get fragments() {
    return this.#source.plan.fragments;
  }
  get args() {
    return this.#args;
  }
  get variables() {
    return this.#source.variables;
  }
  get path() {
    return this.#path;
  }
  get signalAt() {
    return this.#signalAt;
  }
  get signal() {
    return this.#signalAt(this.#signalIndex);
  }
}
