import {
  argumentLayout,
  type ArgumentLayout,
  compileVariableArguments as compileArgumentRecipe,
  coerceVariableArguments as coerceArgumentRecipe,
} from '@gqqql/values/internal';
// @ref LLP 0009#operation-recipes
import { Kind, type Field, type Operation, type SelectionSet } from '@gqqql/ast';
import type { InputType, Object as ObjectType, Schema } from '@gqqql/schema/internal';
import { EMPTY_VALUES, type CoercionResult, type ValueMap } from '@gqqql/values';
import type {
  appliesTo as acceptsTypeCondition,
  collectFields,
  collectIncrementalFields,
  DeferredSelection,
  FieldPlan,
  OperationPlan,
  ScopeIndex,
  SelectionScope,
} from './plan';
import type { DepthPlan } from './depth-plan';
import type { ValidationDocument } from '@gqqql/validation';

export const dispatchStep = Symbol('prepared dispatch step');
type DispatchLeaf = Extract<InputType, { kind: typeof Kind.ScalarType | typeof Kind.EnumType }>;
const inputStep = Symbol('prepared argument layout');
type DispatchField = FieldPlan & {
  readonly [dispatchStep]?: true | DispatchLeaf;
  readonly [inputStep]?: ArgumentLayout;
};

export function preparedArguments(field: FieldPlan) {
  return (field as DispatchField)[inputStep];
}

function step(field: FieldPlan): DispatchField[typeof dispatchStep] {
  if (field.coordinate === undefined || field.parentType.name.startsWith('__')) return;

  const type = field.definition.type;
  if ((type.kind === Kind.NonNullType ? type.type : type).kind !== Kind.NamedType) return;

  const named = field.namedReturnType;
  if (named?.kind === Kind.ObjectType) return true;
  if (named?.kind === Kind.ScalarType || named?.kind === Kind.EnumType) return named;
}

export interface IncrementalGroup {
  readonly type: ObjectType;
  readonly fields: readonly FieldPlan[];
  readonly deferred: readonly DeferredSelection[];
}

export class RecipeScope implements SelectionScope {
  readonly groups: { readonly type: ObjectType; readonly fields: readonly FieldPlan[] }[] = [];
  incrementalGroups?: IncrementalGroup[];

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

  incremental(type: ObjectType): IncrementalGroup | undefined {
    const groups = this.incrementalGroups;
    if (!groups) return;
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      if (group.type === type) return group;
    }
  }
}

type RecipeIndex = WeakMap<SelectionSet, RecipeScope[]>;
type OperationRecipe = (sets: readonly SelectionSet[]) => RecipeScope | undefined;

export const recipeKey = Symbol('operation recipe');
export type RecipeScopeIndex = ScopeIndex & { [recipeKey]?: RecipeScopeMap };

interface SharedPlan {
  readonly schema: WeakRef<Schema>;
  readonly operation: Operation;
  readonly sole: boolean;
  readonly program?: Program;
}

type VariableArguments = NonNullable<ReturnType<typeof compileArgumentRecipe>>;
type ArgumentRecipes = ReadonlyMap<FieldPlan, VariableArguments>;

export interface CompiledRecipe {
  readonly policyFree: boolean;
  readonly policyScopes: number | undefined;
  readonly projectionBudget: number;
  readonly read: OperationRecipe;
  readonly fieldInputs: ArgumentRecipes | undefined;
}

interface Program extends CompiledRecipe {
  readonly asyncLists: boolean;
  readonly delivery: boolean;
  projection?: DepthPlan | null;
  readonly cursorTarget: ObjectType | undefined;
  readonly operation: Operation;
  readonly root: RecipeScope;
  readonly rootType: ObjectType;
  readonly fragments: OperationPlan['fragments'];
}

const programs = new WeakMap<ValidationDocument, 1 | 2 | SharedPlan>();

export function findOperationRecipe(
  document: ValidationDocument,
  schema: Schema,
  selector: string | null,
  selected?: Operation,
): Program | null | undefined {
  const entry = programs.get(document);
  if (entry === undefined) {
    if (!selected) return null;
    programs.set(document, 1);
    return;
  }
  if (entry === 2 || (!selected && entry === 1)) return null;
  if (entry === 1) programs.set(document, 2);
  else if (
    entry.schema.deref() === schema &&
    (selected
      ? entry.operation === selected
      : selector === null
        ? entry.sole
        : entry.operation.name === selector)
  ) {
    return entry.program;
  }
}

export function rememberOperationRecipe(
  template: OperationPlan,
  selector: string | null,
  asyncLists: boolean,
  compiled: CompiledRecipe | undefined,
  delivery = false,
): Program | undefined {
  const root = compiled?.read(template.root.sets);
  let program: Program | undefined;
  if (root && compiled) {
    let cursorTarget: ObjectType | undefined;
    if (!delivery) {
      const fields = root.fields(template.rootType);
      if (fields) {
        for (const { namedReturnType: type } of fields) {
          if (
            type?.kind === Kind.InterfaceType ||
            type?.kind === Kind.UnionType ||
            (type?.kind === Kind.ObjectType && cursorTarget)
          ) {
            cursorTarget = undefined;
            break;
          }
          if (type?.kind === Kind.ObjectType) cursorTarget = type;
        }
      }
    }
    program = {
      ...compiled,
      asyncLists,
      delivery,
      projection: undefined,
      operation: template.operation,
      root,
      rootType: template.rootType,
      fragments: template.fragments,
      cursorTarget,
    };
  }
  programs.set(template.document, {
    schema: new WeakRef(template.schema),
    sole:
      selector === null ||
      !template.document.definitions.some(
        node => node.kind === Kind.Operation && node !== template.operation,
      ),
    operation: template.operation,
    program,
  });
  return program;
}

export function bindArgumentRecipes(
  inputs: ArgumentRecipes,
  variables: ValueMap,
  fallback: (field: FieldPlan) => CoercionResult<ValueMap>,
): (field: FieldPlan) => CoercionResult<ValueMap> {
  return field => {
    const program = inputs.get(field);
    return program ? coerceArgumentRecipe(program, variables) : fallback(field);
  };
}

class RecipeScopeMap implements ScopeIndex {
  #rest?: WeakMap<SelectionSet, ScopeIndex>;
  compiled?: WeakMap<RecipeScope, SelectionScope['concrete']>;
  readonly [recipeKey] = this;

  constructor(readonly program: Program) {}

  get rest(): WeakMap<SelectionSet, ScopeIndex> {
    return (this.#rest ??= new WeakMap());
  }
}

export function useOperationRecipe(
  schema: Schema,
  document: ValidationDocument,
  program: Program,
): OperationPlan {
  const scopes: RecipeScopeIndex = new RecipeScopeMap(program);
  return {
    schema,
    document,
    operation: program.operation,
    rootType: program.rootType,
    root: program.root,
    fragments: program.fragments,
    scopes,
    hasFragmentArguments: false,
  };
}

export function fieldRecord(
  name: string,
  responseKey: string,
  definition: FieldPlan['definition'],
  parentType: ObjectType,
  namedReturnType: FieldPlan['namedReturnType'],
  coordinate: string | undefined,
  nullable: boolean,
  node: Field,
  children: SelectionScope | undefined,
): FieldPlan {
  return {
    name,
    responseKey,
    definition,
    parentType,
    namedReturnType,
    coordinate,
    nullable,
    node,
    children,
  };
}

export function recipeCompiledScope(
  operation: OperationPlan,
  scope: RecipeScope,
): SelectionScope['concrete'] {
  const state = (operation.scopes as RecipeScopeIndex)[recipeKey]!;
  const compiled = (state.compiled ??= new WeakMap());
  let concrete = compiled.get(scope);
  if (!concrete) compiled.set(scope, (concrete = new WeakMap()));
  return concrete;
}

class ResolverSelectionScope implements SelectionScope {
  #concrete?: SelectionScope['concrete'];

  constructor(
    readonly sets: readonly SelectionSet[],
    readonly coordinate?: string,
  ) {}

  get concrete(): SelectionScope['concrete'] {
    return (this.#concrete ??= new WeakMap());
  }
}

export class RecipeResolverViews {
  #scopes?: WeakMap<SelectionScope, SelectionScope>;

  children(field: FieldPlan): SelectionScope | undefined {
    const children = field.children;
    if (!children) return;

    const scopes = (this.#scopes ??= new WeakMap());
    let scope = scopes.get(children);
    if (!scope) {
      scopes.set(
        children,
        (scope = new ResolverSelectionScope(children.sets, children.coordinate)),
      );
    }
    return scope;
  }
}

export function recipeResolverViews(operation: OperationPlan): RecipeResolverViews | undefined {
  if ((operation.scopes as RecipeScopeIndex)[recipeKey]) return new RecipeResolverViews();
}

function lookupRecipe(index: RecipeIndex): OperationRecipe {
  return sets => {
    const scopes = index.get(sets[0]);
    if (!scopes) return;
    for (const scope of scopes) {
      if (scope.sets.length !== sets.length) continue;
      let index = 1;
      while (index < sets.length && scope.sets[index] === sets[index]) index++;
      if (index === sets.length) return scope;
    }
  };
}

function hasVariableDirective(
  node: SelectionSet['selections'][number],
  delivery: boolean,
): boolean {
  return node.directives.some(
    directive =>
      ((directive.name === 'include' || directive.name === 'skip') &&
        directive.arguments.some(
          argument => argument.name === 'if' && argument.value.kind === Kind.Variable,
        )) ||
      (delivery &&
        directive.name === 'defer' &&
        directive.arguments.some(argument => argument.value.kind === Kind.Variable)),
  );
}

const recipeUnitLimit = 256;

export function buildOperationRecipe(
  operation: OperationPlan,
  collect: typeof collectFields,
  appliesTo: typeof acceptsTypeCondition,
  collectIncremental?: typeof collectIncrementalFields,
): CompiledRecipe | undefined {
  if (operation.hasFragmentArguments) return;

  const delivery = collectIncremental !== undefined;
  let units = operation.document.definitions.length;
  const authored = [operation.operation.selectionSet];
  for (const fragment of operation.fragments.values()) authored.push(fragment.selectionSet);
  while (authored.length && units < recipeUnitLimit) {
    const set = authored.pop()!;
    units += set.selections.length;
    for (const node of set.selections) {
      if (node.kind !== Kind.FragmentSpread && node.selectionSet) authored.push(node.selectionSet);
    }
  }

  let remaining = 512 * Math.min(recipeUnitLimit, units) - 160 - operation.fragments.size * 40;
  const index: RecipeIndex = new WeakMap();
  const scopes = new Map<SelectionScope, RecipeScope>();
  function bake(scope: SelectionScope): RecipeScope {
    let baked = scopes.get(scope);
    if (baked) return baked;

    const sets = scope.sets;
    baked = new RecipeScope(sets);
    scopes.set(scope, baked);
    let bucket = index.get(sets[0]);
    if (!bucket) index.set(sets[0], (bucket = []));
    bucket.push(baked);
    return baked;
  }
  let policyFree = true;
  let policyScopes: number | undefined = delivery ? undefined : 0;
  const policies = operation.schema.fieldPolicies;
  const queue = [{ scope: operation.root, type: operation.rootType }];
  const visited = new Map<SelectionScope, Set<ObjectType>>();
  const setsSeen = new Set<SelectionSet>();
  const inspection: SelectionSet[] = [];
  function bakeFields(source: readonly FieldPlan[]): DispatchField[] | undefined {
    const fields: DispatchField[] = [];
    for (const shape of source) {
      const { children, coordinate } = shape;
      const policy = coordinate && policies?.[coordinate];
      if (policy && (policy.pagination || policy.bulkIds)) policyFree = false;
      remaining -=
        264 +
        (shape.coordinate?.length ?? 0) * 2 +
        ((shape.mergedNodes?.length ?? 0) + (children?.sets.length ?? 0)) * 8;
      if (remaining < 0) return;

      const nested = children && bake(children);
      const definition = shape.definition;
      if (definition.arguments.length) {
        const index = fields.length;
        const repeated =
          source[index - 1]?.definition === definition ||
          source[index + 1]?.definition === definition;
        const layout =
          repeated && definition.argumentMap.size === definition.arguments.length
            ? argumentLayout(operation.schema, definition.arguments, shape.node.arguments)
            : undefined;
        fields.push({ ...shape, children: nested, [inputStep]: layout });
      } else {
        fields.push({ ...shape, children: nested, [dispatchStep]: step(shape) });
      }
      const result = shape.namedReturnType;
      if (!children || !result) continue;
      if (result.kind === Kind.ObjectType) queue.push({ scope: children, type: result });
      else if (result.kind === Kind.InterfaceType || result.kind === Kind.UnionType) {
        const possibilities = operation.schema.possibleTypes.get(result.name);
        if (possibilities) {
          remaining -= possibilities.length * 32;
          if (remaining < 0) return;
          for (const candidate of possibilities) queue.push({ scope: children, type: candidate });
        }
      }
    }
    return fields;
  }
  while (queue.length) {
    const { scope, type } = queue.pop()!;
    remaining -= 96 + scope.sets.length * 8;
    if (remaining < 0) return;

    let types = visited.get(scope);
    if (!types) visited.set(scope, (types = new Set()));
    if (types.has(type)) continue;
    types.add(type);
    if (scope.sets.length > 1) policyScopes = undefined;
    else if (policyScopes !== undefined) policyScopes++;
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
        if (hasVariableDirective(node, delivery)) fixed = false;
        if (
          node.kind === Kind.InlineFragment &&
          appliesTo(operation.schema, type, node.typeCondition)
        ) {
          inspection.push(node.selectionSet);
        } else if (node.kind === Kind.FragmentSpread) {
          const fragment = operation.fragments.get(node.name);
          if (fragment && appliesTo(operation.schema, type, fragment.typeCondition)) {
            inspection.push(fragment.selectionSet);
          }
        }
      }
    }

    if (!fixed) {
      policyFree = false;
      continue;
    }
    if (collectIncremental) {
      const partitioned = collectIncremental(operation, scope, type, EMPTY_VALUES);
      const incFields = bakeFields(partitioned.fields);
      if (!incFields) return;

      const bakedDeferred: DeferredSelection[] = [];
      for (const selection of partitioned.deferred) {
        remaining -= 64 + (selection.label?.length ?? 0) * 2 + selection.scope.sets.length * 8;
        if (remaining < 0) return;
        bakedDeferred.push({ scope: bake(selection.scope), label: selection.label });
        queue.push({ scope: selection.scope, type });
      }

      const target = bake(scope);
      (target.incrementalGroups ??= []).push({ type, fields: incFields, deferred: bakedDeferred });
      if (bakedDeferred.length === 0) target.groups.push({ type, fields: incFields });
    } else {
      const fields = bakeFields(collect(operation, scope, type, EMPTY_VALUES));
      if (!fields) return;
      bake(scope).groups.push({ type, fields });
    }
  }

  if (!scopes.size) return;

  let fieldInputs: Map<FieldPlan, VariableArguments> | undefined;
  if (operation.operation.variables.length) {
    const compileFields = (fields: readonly FieldPlan[]) => {
      for (const field of fields) {
        if (fieldInputs?.has(field)) continue;

        const definitions = field.definition.arguments;
        const bytes = (fieldInputs ? 0 : 96) + 64 + definitions.length * 64;
        if (!definitions.length || remaining < bytes) continue;

        const compiled = compileArgumentRecipe(operation.schema, definitions, field.node.arguments);
        if (!compiled) continue;
        (fieldInputs ??= new Map()).set(field, compiled);
        remaining -= bytes;
      }
    };
    for (const scope of scopes.values()) {
      for (const group of scope.groups) compileFields(group.fields);
      if (scope.incrementalGroups) {
        for (const group of scope.incrementalGroups) compileFields(group.fields);
      }
    }
  }
  return {
    read: lookupRecipe(index),
    fieldInputs,
    policyFree,
    policyScopes,
    projectionBudget: remaining,
  };
}
