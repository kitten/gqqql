// @ref LLP 0009#operation-recipes
import { Kind, type Field, type SelectionSet } from '@gqqql/ast';
import type { Object as ObjectType } from '@gqqql/schema';
import { EMPTY_VALUES } from '@gqqql/values';
import type { appliesTo as acceptsTypeCondition, collectFields, FieldPlan, OperationPlan, ScopeIndex, SelectionScope } from './plan';

export class RecipeScope implements SelectionScope {
  readonly groups: { readonly type: ObjectType; readonly fields: readonly FieldPlan[] }[] = [];

  constructor(readonly sets: readonly SelectionSet[]) {}

  get concrete(): SelectionScope['concrete'] {
    throw new TypeError('Expected a request-local selection scope.');
  }

  fields(type: ObjectType): readonly FieldPlan[] | undefined {
    for (const group of this.groups) if (group.type === type) return group.fields;
  }
}

type RecipeIndex = WeakMap<SelectionSet, RecipeScope[]>;
export type OperationRecipe = (sets: readonly SelectionSet[]) => RecipeScope | undefined;

export const recipeKey = Symbol('operation recipe');
interface RecipeState {
  readonly read: OperationRecipe;
  compiled?: WeakMap<RecipeScope, SelectionScope['concrete']>;
  root?: readonly FieldPlan[];
}
export type RecipeScopeIndex = ScopeIndex & { [recipeKey]?: RecipeState };

export function applyOperationRecipe(operation: OperationPlan, read: OperationRecipe): OperationPlan {
  const root = read(operation.root.sets);
  if (!root) return operation;
  (operation.scopes as RecipeScopeIndex)[recipeKey] = { read };
  (operation as { root: SelectionScope }).root = root;
  return operation;
}

export function fieldRecord(
  name: string, responseKey: string, definition: FieldPlan['definition'], parentType: ObjectType,
  namedReturnType: FieldPlan['namedReturnType'], coordinate: string | undefined, nullable: boolean,
  node: Field, children: SelectionScope | undefined,
): FieldPlan {
  return { name, responseKey, definition, parentType, namedReturnType, coordinate, nullable, node, children };
}

function materializeFields(fields: readonly FieldPlan[]): readonly FieldPlan[] {
  const local: FieldPlan[] = [];
  for (const field of fields) {
    const record = fieldRecord(
      field.name, field.responseKey, field.definition, field.parentType, field.namedReturnType,
      field.coordinate, field.nullable, field.node, field.children,
    );
    if (field.mergedNodes) Object.assign(record, { mergedNodes: field.mergedNodes });
    local.push(record);
  }
  return local;
}

export function recipeFields(operation: OperationPlan, scope: RecipeScope, type: ObjectType): readonly FieldPlan[] | undefined {
  const fields = scope.fields(type);
  if (!fields) return;
  if (scope === operation.root) {
    const state = (operation.scopes as RecipeScopeIndex)[recipeKey]!;
    return state.root ??= materializeFields(fields);
  }
  return materializeFields(fields);
}

export function recipeCompiledScope(operation: OperationPlan, scope: RecipeScope): SelectionScope['concrete'] {
  const state = (operation.scopes as RecipeScopeIndex)[recipeKey]!;
  const compiled = state.compiled ??= new WeakMap();
  let concrete = compiled.get(scope);
  if (!concrete) compiled.set(scope, concrete = new WeakMap());
  return concrete;
}

class ResolverSelectionScope implements SelectionScope {
  #concrete?: SelectionScope['concrete'];

  constructor(readonly sets: readonly SelectionSet[], readonly coordinate?: string) {}

  get concrete(): SelectionScope['concrete'] { return this.#concrete ??= new WeakMap(); }
}

const detachedSetsKey = Symbol('resolver selection sets');
type DetachedFieldPlan = FieldPlan & { readonly [detachedSetsKey]?: readonly SelectionSet[] };

export class RecipeResolverViews {
  #scopes?: WeakMap<readonly SelectionSet[], SelectionScope>;
  #merges?: WeakMap<readonly Field[], readonly Field[]>;

  children(field: DetachedFieldPlan): SelectionScope | undefined {
    const sets = field[detachedSetsKey];
    if (!sets) return field.children;
    const scopes = this.#scopes ??= new WeakMap();
    let scope = scopes.get(sets);
    if (!scope) scopes.set(sets, scope = new ResolverSelectionScope(sets.slice(), field.children?.coordinate));
    return scope;
  }

  mergedNodes(nodes: readonly Field[] | undefined): readonly Field[] | undefined {
    if (!nodes || !Object.isFrozen(nodes)) return nodes;
    const merges = this.#merges ??= new WeakMap();
    let view = merges.get(nodes);
    if (!view) merges.set(nodes, view = nodes.slice());
    return view;
  }
}

export function recipeResolverViews(operation: OperationPlan): RecipeResolverViews | undefined {
  if ((operation.scopes as RecipeScopeIndex)[recipeKey]) return new RecipeResolverViews();
}

export function resolverFieldPlan(field: FieldPlan): FieldPlan {
  if (!field.children) return field;
  const detached: DetachedFieldPlan = { ...field, children: undefined, [detachedSetsKey]: field.children.sets };
  return detached;
}

function lookupRecipe(index: RecipeIndex): OperationRecipe {
  return Object.freeze(sets => {
    const scopes = index.get(sets[0]);
    if (!scopes) return;
    for (const scope of scopes) {
      if (scope.sets.length !== sets.length) continue;
      let index = 1;
      while (index < sets.length && scope.sets[index] === sets[index]) index++;
      if (index === sets.length) return scope;
    }
  });
}

function hasVariableInclusion(node: SelectionSet['selections'][number]): boolean {
  return node.directives.some(directive => (directive.name === 'include' || directive.name === 'skip') &&
    directive.arguments.some(argument => argument.name === 'if' && argument.value.kind === Kind.Variable));
}

export function buildOperationRecipe(
  operation: OperationPlan, collect: typeof collectFields, appliesTo: typeof acceptsTypeCondition,
): OperationRecipe | undefined {
  if (operation.hasFragmentArguments) return;
  let remaining = 32 * 1024;
  const index: RecipeIndex = new WeakMap();
  const buckets: RecipeScope[][] = [];
  const scopes = new Map<SelectionScope, RecipeScope>();
  function bake(scope: SelectionScope): RecipeScope {
    let baked = scopes.get(scope);
    if (baked) return baked;
    const sets = Object.freeze(scope.sets.slice());
    baked = new RecipeScope(sets);
    scopes.set(scope, baked);
    let bucket = index.get(sets[0]);
    if (!bucket) {
      index.set(sets[0], bucket = []);
      buckets.push(bucket);
    }
    bucket.push(baked);
    return baked;
  }
  const queue = [{ scope: operation.root, type: operation.rootType }];
  const visited = new Map<SelectionScope, Set<ObjectType>>();
  const setsSeen = new Set<SelectionSet>();
  const inspection: SelectionSet[] = [];
  let hasFixed = false;
  while (queue.length) {
    const { scope, type } = queue.pop()!;
    remaining -= 96 + scope.sets.length * 8;
    if (remaining < 0) return;
    let types = visited.get(scope);
    if (!types) visited.set(scope, types = new Set());
    if (types.has(type)) continue;
    types.add(type);
    setsSeen.clear();
    inspection.push(...scope.sets);
    let fixed = true;
    while (inspection.length) {
      const set = inspection.pop()!;
      if (setsSeen.has(set)) continue;
      setsSeen.add(set);
      remaining -= 40 * set.selections.length;
      if (remaining < 0) return;
      for (const node of set.selections) {
        if (hasVariableInclusion(node)) fixed = false;
        if (node.kind === Kind.InlineFragment && appliesTo(operation.schema, type, node.typeCondition)) {
          inspection.push(node.selectionSet);
        } else if (node.kind === Kind.FragmentSpread) {
          const fragment = operation.fragments.get(node.name);
          if (fragment && appliesTo(operation.schema, type, fragment.typeCondition)) inspection.push(fragment.selectionSet);
        }
      }
    }
    if (!fixed) continue;
    const fields: FieldPlan[] = [];
    for (const { children, ...shape } of collect(operation, scope, type, EMPTY_VALUES)) {
      remaining -= 192 + (shape.coordinate?.length ?? 0) * 2 + (shape.mergedNodes?.length ?? 0) * 8;
      if (remaining < 0) return;
      if (shape.mergedNodes) Object.freeze(shape.mergedNodes);
      fields.push(Object.freeze({ ...shape, children: children && bake(children) }));
      const result = shape.namedReturnType;
      if (!children || !result) continue;
      if (result.kind === Kind.ObjectType) queue.push({ scope: children, type: result });
      else if (result.kind === Kind.InterfaceType || result.kind === Kind.UnionType) {
        const possibilities = operation.schema.possibleTypes.get(result.name);
        if (possibilities) {
          remaining -= possibilities.length * 32;
          if (remaining < 0) return;
          for (const type of possibilities) queue.push({ scope: children, type });
        }
      }
    }
    bake(scope).groups.push(Object.freeze({ type, fields: Object.freeze(fields) }));
    hasFixed = true;
  }
  if (!hasFixed) return;
  for (const scope of scopes.values()) {
    Object.freeze(scope.groups);
    Object.freeze(scope);
  }
  for (const bucket of buckets) Object.freeze(bucket);
  return lookupRecipe(index);
}
