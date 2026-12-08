// @ref LLP 0009#operation-recipes
import { Kind, type Argument, type Field, type InputValueDefinition, type Operation, type SelectionSet } from '@gqqql/ast';
import type { InputType, Object as ObjectType, Schema } from '@gqqql/schema';
import { compileArgumentCoercion, EMPTY_VALUES, type CoercionResult, type ValueMap } from '@gqqql/values';
import type { appliesTo as acceptsTypeCondition, collectFields, FieldPlan, OperationPlan, ScopeIndex, SelectionScope } from './plan';
import type { ValidationDocument } from '@gqqql/validation';

export const dispatchStep = Symbol('prepared dispatch step');
type DispatchLeaf = Extract<InputType, { kind: typeof Kind.ScalarType | typeof Kind.EnumType }>;
type DispatchField = FieldPlan & { readonly [dispatchStep]: true | DispatchLeaf | undefined };

function step(field: Omit<FieldPlan, 'children'>): DispatchField[typeof dispatchStep] {
  if (field.coordinate === undefined || field.parentType.name.startsWith('__') || field.definition.arguments.length) return;
  const type = field.definition.type;
  if ((type.kind === Kind.NonNullType ? type.type : type).kind !== Kind.NamedType) return;
  const named = field.namedReturnType;
  if (named?.kind === Kind.ObjectType) return true;
  if (named?.kind === Kind.ScalarType || named?.kind === Kind.EnumType) return named;
}

export class RecipeScope implements SelectionScope {
  readonly groups: { readonly type: ObjectType; readonly fields: readonly FieldPlan[] }[] = [];

  constructor(readonly sets: readonly SelectionSet[]) {}

  get concrete(): SelectionScope['concrete'] {
    throw new TypeError('Expected a request-local selection scope.');
  }

  fields(type: ObjectType): readonly FieldPlan[] | undefined {
    const groups = this.groups;
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      if (group.type === type) return group.fields;
    }
  }
}

type RecipeIndex = WeakMap<SelectionSet, RecipeScope[]>;
export type OperationRecipe = (sets: readonly SelectionSet[]) => RecipeScope | undefined;

export const recipeKey = Symbol('operation recipe');
interface RecipeState {
  readonly read: OperationRecipe;
  compiled?: WeakMap<RecipeScope, SelectionScope['concrete']>;
}
export type RecipeScopeIndex = ScopeIndex & { [recipeKey]?: RecipeState };

interface SharedPlan {
  readonly schema: WeakRef<Schema>;
  readonly operation: Operation;
  readonly selector: string | null;
  readonly program?: Program;
}

type VariableArguments = readonly unknown[];
export type ArgumentRecipes = ReadonlyMap<FieldPlan, VariableArguments>;

const argumentProgram = Symbol.for('gqqql.values.variableArguments');
const { compile: compileArgumentRecipe, coerce: coerceArgumentRecipe } = (compileArgumentCoercion as typeof compileArgumentCoercion & {
  readonly [argumentProgram]: {
    compile(schema: Schema, definitions: readonly InputValueDefinition[], args: readonly Argument[]): VariableArguments | undefined;
    coerce(program: VariableArguments, variables: ValueMap): CoercionResult<ValueMap>;
  };
})[argumentProgram];

interface CompiledRecipe {
  readonly read: OperationRecipe;
  readonly fieldInputs: ArgumentRecipes | undefined;
}

interface Program extends CompiledRecipe {
  readonly cursor: boolean;
  readonly operation: Operation;
  readonly root: RecipeScope;
  readonly rootType: ObjectType;
  readonly fragments: OperationPlan['fragments'];
}

const programs = new WeakMap<ValidationDocument, 1 | 2 | SharedPlan>();

export function findOperationRecipe(
  document: ValidationDocument, schema: Schema, selector: string | null, selected?: Operation,
): Program | null | undefined {
  const entry = programs.get(document);
  if (entry === 2 || (!selected && (entry === undefined || entry === 1))) return null;
  if (entry === 1) programs.set(document, 2);
  else if (entry && entry.schema.deref() === schema &&
      (selected ? entry.operation === selected : entry.selector === selector)) {
    return entry.program;
  } else if (entry === undefined) programs.set(document, 1);
}

export function rememberOperationRecipe(
  template: OperationPlan, selector: string | null, compiled: CompiledRecipe | undefined,
): Program | undefined {
  const root = compiled?.read(template.root.sets);
  let program: Program | undefined;
  if (root && compiled) {
    const fields = root.fields(template.rootType);
    let objectRoots = 0;
    let abstractRoot = false;
    if (fields) {
      for (const field of fields) {
        const kind = field.namedReturnType?.kind;
        if (kind === Kind.ObjectType) objectRoots++;
        else if (kind === Kind.InterfaceType || kind === Kind.UnionType) abstractRoot = true;
      }
    }
    program = { ...compiled, operation: template.operation, root, rootType: template.rootType,
      fragments: template.fragments, cursor: objectRoots === 1 && !abstractRoot };
  }
  programs.set(template.document, { schema: new WeakRef(template.schema), selector, operation: template.operation, program });
  return program;
}

export function bindArgumentRecipes(
  inputs: ArgumentRecipes, variables: ValueMap, fallback: (field: FieldPlan) => CoercionResult<ValueMap>,
): (field: FieldPlan) => CoercionResult<ValueMap> {
  return field => {
    const program = inputs.get(field);
    return program ? coerceArgumentRecipe(program, variables) : fallback(field);
  };
}

class RecipeScopeMap implements ScopeIndex, RecipeState {
  #rest?: WeakMap<SelectionSet, ScopeIndex>;
  compiled?: WeakMap<RecipeScope, SelectionScope['concrete']>;
  readonly [recipeKey]: RecipeState;

  constructor(readonly read: OperationRecipe) {
    this[recipeKey] = this;
  }

  get rest(): WeakMap<SelectionSet, ScopeIndex> {
    return this.#rest ??= new WeakMap();
  }
}

export function useOperationRecipe(
  schema: Schema, document: ValidationDocument, program: Program,
): OperationPlan {
  const scopes: RecipeScopeIndex = new RecipeScopeMap(program.read);
  return { schema, document, operation: program.operation, rootType: program.rootType, root: program.root,
    fragments: program.fragments, scopes, hasFragmentArguments: false };
}

export function fieldRecord(
  name: string, responseKey: string, definition: FieldPlan['definition'], parentType: ObjectType,
  namedReturnType: FieldPlan['namedReturnType'], coordinate: string | undefined, nullable: boolean,
  node: Field, children: SelectionScope | undefined,
): FieldPlan {
  return { name, responseKey, definition, parentType, namedReturnType, coordinate, nullable, node, children };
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
const detachedViewKey = Symbol('detached resolver view');
type DetachedFieldPlan = FieldPlan & {
  readonly [detachedSetsKey]?: readonly SelectionSet[];
  readonly [detachedViewKey]?: FieldPlan;
};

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

export function resolverFieldPlan(field: DetachedFieldPlan): FieldPlan {
  const detached = field[detachedViewKey];
  if (detached) return detached;
  if (!field.children) return field;
  return { ...field, children: undefined, [detachedSetsKey]: field.children.sets } as DetachedFieldPlan;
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
): CompiledRecipe | undefined {
  if (operation.hasFragmentArguments) return;
  let units = operation.document.definitions.length;
  const authored = [operation.operation.selectionSet];
  for (const fragment of operation.fragments.values()) authored.push(fragment.selectionSet);
  while (authored.length && units < 64) {
    const set = authored.pop()!;
    units += set.selections.length;
    for (const node of set.selections) {
      if (node.kind !== Kind.FragmentSpread && node.selectionSet) authored.push(node.selectionSet);
    }
  }
  let remaining = 512 * Math.min(64, units) - 128 - operation.fragments.size * 40;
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
      remaining -= 264 + (shape.coordinate?.length ?? 0) * 2 +
        ((shape.mergedNodes?.length ?? 0) + (children?.sets.length ?? 0)) * 8;
      if (remaining < 0) return;
      if (shape.mergedNodes) Object.freeze(shape.mergedNodes);
      const view = Object.freeze({ ...shape, children: undefined, [detachedSetsKey]: children && Object.freeze(children.sets.slice()) });
      fields.push(Object.freeze({ ...shape, children: children && bake(children),
        [detachedViewKey]: view, [dispatchStep]: step(shape) }));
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
  let fieldInputs: Map<FieldPlan, VariableArguments> | undefined;
  for (const scope of scopes.values()) {
    if (operation.operation.variables.length) for (const group of scope.groups) for (const field of group.fields) {
      const definitions = field.definition.arguments;
      const bytes = (fieldInputs ? 0 : 96) + 64 + definitions.length * 64;
      if (!definitions.length || remaining < bytes) continue;
      const compiled = compileArgumentRecipe(operation.schema, definitions, field.node.arguments);
      if (!compiled) continue;
      (fieldInputs ??= new Map()).set(field, compiled);
      remaining -= bytes;
    }
    Object.freeze(scope.groups);
    Object.freeze(scope);
  }
  for (const bucket of buckets) Object.freeze(bucket);
  return { read: lookupRecipe(index), fieldInputs };
}
