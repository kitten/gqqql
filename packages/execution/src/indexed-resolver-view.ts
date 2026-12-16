// @ref LLP 0009#per-object-resolver-info
import { streamSuppressed, type FieldPlan, type OperationPlan } from './plan';
import type { RecipeResolverViews } from './operation-recipe';
import type { Arguments, ResolverField } from './resolvers';
import { resolverScope } from './request-scope';

export class IndexedResolverView implements ResolverField {
  readonly #schema: OperationPlan['schema'];
  readonly #fragments: OperationPlan['fragments'];
  readonly #field: FieldPlan;
  readonly #args: Arguments;
  readonly #variables: Arguments;
  readonly #path: ResolverField['path'];
  readonly #signalAt: ResolverField['signalAt'];
  readonly #signalIndex: number;
  readonly #recipe: RecipeResolverViews | undefined;

  constructor(
    field: FieldPlan,
    args: Arguments,
    variables: Arguments,
    operation: Pick<OperationPlan, 'schema' | 'fragments'>,
    path: ResolverField['path'],
    signalAt: ResolverField['signalAt'],
    signalIndex: number,
    recipe?: RecipeResolverViews,
  ) {
    this.#schema = operation.schema;
    this.#fragments = operation.fragments;
    this.#field = field;
    this.#args = args;
    this.#variables = variables;
    this.#path = path;
    this.#signalAt = signalAt;
    this.#signalIndex = signalIndex;
    this.#recipe = recipe;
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
  get children() {
    return this.#recipe ? this.#recipe.children(this.#field) : resolverScope(this.#field.children);
  }
  get mergedNodes() {
    return this.#field.mergedNodes;
  }
  get streamSuppressed() {
    return streamSuppressed(this.#field);
  }
  get schema() {
    return this.#schema;
  }
  get fragments() {
    return this.#fragments;
  }
  get args() {
    return this.#args;
  }
  get variables() {
    return this.#variables;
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
