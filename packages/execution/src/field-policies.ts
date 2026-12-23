// @ref LLP 0018#before-execution
import {
  Kind,
  type Directive,
  type Field,
  type Fragment,
  type FragmentSpread,
  type InputValueDefinition,
  type SelectionSet,
  type TypeRef,
  type Value,
  type VariableDefinition,
} from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import {
  getField,
  unwrapType,
  type Field as SchemaField,
  type InputObject,
  type NamedType,
  type Object as ObjectType,
  type Schema,
} from '@gqqql/schema/internal';
import { type CoercionResult, type ValueMap } from '@gqqql/values';
import {
  builtinArguments,
  compileArgumentCoercion,
  InputPlan,
  isConstant,
  type ScalarHooks,
} from '@gqqql/values/internal';
import {
  deadlinePassed,
  inputDeadlineExceeded,
  type DeadlineOptions,
  type operationDeadline,
} from './deadline';
import type { Coercion } from './engine';
import {
  fieldRecord,
  RecipeScope,
  type ChildCost,
  type InputRecipe,
  type CostPlan,
} from './operation-recipe';
import {
  appliesTo,
  collectFields,
  FragmentArgumentError,
  guardedInputs,
  literal,
  requestAborted,
  rootFieldSchedule,
  type CollectionStop,
  type FieldPlan,
  type OperationPlan,
} from './plan';
import type { AbortSource } from './stream';
import { fieldShape, fieldShapes } from './request-field';

type FieldPolicy = NonNullable<Schema['fieldPolicies']>[string];

function inputIssue(message: string): ErrorRecord {
  return { message, extensions: { code: 'INPUT_LIMIT_EXCEEDED' } };
}

function costIssue(): ErrorRecord {
  return {
    message: 'GraphQL operation exceeds maxOperationCost.',
    extensions: { code: 'OPERATION_LIMIT_EXCEEDED' },
  };
}

interface AppliedField {
  readonly result: CoercionResult<ValueMap>;
  readonly pageSize?: number;
}

interface CostTrace {
  scopes: number;
  pagination?: true;
  conditions?: Set<string>;
  root?: { readonly page: number; readonly weight: number };
}

const maxConditions = 4;

function rememberCost(
  recipe: InputRecipe,
  trace: CostTrace,
  variables: ValueMap,
  total: number,
  slot: 'cost' | 'inputs',
): void {
  const conditions = trace.conditions;
  if (conditions && conditions.size > maxConditions) return;

  let plan = recipe[slot];
  let parent: Extract<CostPlan, { variable: string }> | undefined;
  let side: 'yes' | 'no' = 'yes';
  while (plan) {
    if (!('variable' in plan) || !conditions?.delete(plan.variable)) return;
    parent = plan;
    side = InputPlan.variable(variables, plan.variable) === true ? 'yes' : 'no';
    plan = plan[side];
  }

  const bytes = 64 * (1 + (conditions?.size ?? 0));
  if (recipe.budget.remaining < bytes) return;

  let branch: CostPlan = !trace.root
    ? { total, scopes: trace.scopes, ...(trace.pagination && { pagination: true as const }) }
    : { perItem: (total - trace.root.weight) / trace.root.page, scopes: trace.scopes - 1 };
  if (conditions) {
    const names = Array.from(conditions);
    for (let i = names.length - 1; i >= 0; i--) {
      const variable = names[i];
      branch =
        InputPlan.variable(variables, variable) === true
          ? { variable, yes: branch }
          : { variable, no: branch };
    }
  }
  recipe.budget.remaining -= bytes;
  if (parent) parent[side] = branch;
  else recipe[slot] = branch;
}

function listDepth(field: SchemaField): number {
  let depth = 0;
  for (let type = field.type; type.kind !== Kind.NamedType; type = type.type) {
    if (type.kind === Kind.ListType) depth++;
  }
  return depth;
}

function sameTypeRef(a: TypeRef, b: TypeRef): boolean {
  for (;;) {
    if (a === b) return true;
    if (a.kind !== b.kind) return false;
    if (a.kind === Kind.NamedType) return a.name === (b as typeof a).name;
    b = (b as typeof a).type;
    a = a.type;
  }
}

function sameValue(a: Value | null, b: Value | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  const stack: [Value, Value][] = [[a, b]];
  while (stack.length) {
    const [left, right] = stack.pop()!;
    if (left === right) continue;
    if (left.kind !== right.kind) return false;
    switch (left.kind) {
      case Kind.Null:
        continue;
      case Kind.Variable:
        if (left.name !== (right as typeof left).name) return false;
        continue;
      case Kind.Int:
      case Kind.Float:
      case Kind.String:
      case Kind.Boolean:
      case Kind.Enum:
        if (left.value !== (right as typeof left).value) return false;
        continue;
      case Kind.List: {
        const other = right as typeof left;
        if (left.items.length !== other.items.length) return false;
        for (let i = 0; i < left.items.length; i++) {
          stack.push([left.items[i], other.items[i]]);
        }
        continue;
      }
      case Kind.Object: {
        const other = right as typeof left;
        if (left.fields.length !== other.fields.length) return false;
        for (let i = 0; i < left.fields.length; i++) {
          if (left.fields[i].name !== other.fields[i].name) return false;
          stack.push([left.fields[i].value, other.fields[i].value]);
        }
        continue;
      }
    }
  }
  return true;
}

function sameArguments(
  a: readonly InputValueDefinition[],
  b: readonly InputValueDefinition[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].name !== b[i].name ||
      !sameTypeRef(a[i].type, b[i].type) ||
      !sameValue(a[i].defaultValue, b[i].defaultValue)
    ) {
      return false;
    }
  }
  return true;
}

function hasInputPolicy(policy: FieldPolicy | undefined): boolean {
  return policy !== undefined && ('pagination' in policy || 'bulkIds' in policy);
}

function usesArguments(policy: FieldPolicy | undefined, costed: boolean): boolean {
  return hasInputPolicy(policy) || (costed && typeof policy?.costMultiplier === 'object');
}

function sameCost(a: FieldPolicy, b: FieldPolicy): boolean {
  if ((a.costWeight ?? 1) !== (b.costWeight ?? 1)) return false;

  const ma = a.costMultiplier;
  const mb = b.costMultiplier;
  if (ma !== mb) {
    if (typeof ma !== 'object' || typeof mb !== 'object' || ma.length !== mb.length) {
      return false;
    }
    for (let i = 0; i < ma.length; i++) {
      if (ma[i] !== mb[i]) return false;
    }
  }

  return true;
}

function samePolicy(
  a: FieldPolicy | undefined,
  b: FieldPolicy | undefined,
  costed: boolean,
): boolean {
  if (a === b) return true;
  if (costed && (!a || !b || !sameCost(a, b))) return false;

  const pa = a?.pagination;
  const pb = b?.pagination;
  if (pa !== pb) {
    if (
      !pa ||
      !pb ||
      pa.sizeArgument !== pb.sizeArgument ||
      (pa.defaultSize ?? 20) !== (pb.defaultSize ?? 20) ||
      (pa.maxSize ?? 100) !== (pb.maxSize ?? 100)
    ) {
      return false;
    }
  }

  const ba = a?.bulkIds;
  const bb = b?.bulkIds;
  if (ba !== bb) {
    if (!ba || !bb || ba.argument !== bb.argument || (ba.maxIds ?? 50) !== (bb.maxIds ?? 50)) {
      return false;
    }
  }
  return true;
}

function typeRefKey(type: TypeRef): string {
  let prefix = '';
  let suffix = '';
  for (;;) {
    if (type.kind === Kind.NamedType) return prefix + type.name + suffix;
    if (type.kind === Kind.ListType) {
      prefix += '[';
      suffix = ']' + suffix;
    } else {
      suffix = '!' + suffix;
    }
    type = type.type;
  }
}

function valueKey(value: Value | null): string {
  if (!value) return '_';
  switch (value.kind) {
    case Kind.Null:
      return 'n';
    case Kind.Variable:
      return 'v:' + value.name;
    case Kind.Int:
      return 'i:' + value.value;
    case Kind.Float:
      return 'f:' + value.value;
    case Kind.String:
      return 's:' + JSON.stringify(value.value);
    case Kind.Boolean:
      return value.value ? 't' : 'F';
    case Kind.Enum:
      return 'e:' + value.value;
    case Kind.List: {
      let out = '[';
      for (let i = 0; i < value.items.length; i++) {
        if (i) out += ',';
        out += valueKey(value.items[i]);
      }
      return out + ']';
    }
    case Kind.Object: {
      let out = '{';
      for (let i = 0; i < value.fields.length; i++) {
        if (i) out += ',';
        out += JSON.stringify(value.fields[i].name) + ':' + valueKey(value.fields[i].value);
      }
      return out + '}';
    }
  }
}

function argumentsSignature(cache: SchemaPolicyCache, field: SchemaField): string {
  const existing = cache.argKeys.get(field);
  if (existing !== undefined) return existing;

  let key = '';
  const defs = field.arguments;
  for (let i = 0; i < defs.length; i++) {
    if (i) key += ';';
    key +=
      JSON.stringify(defs[i].name) +
      ':' +
      typeRefKey(defs[i].type) +
      '=' +
      valueKey(defs[i].defaultValue);
  }

  cache.argKeys.set(field, key);
  return key;
}

function policySignature(policyKeys: Map<FieldPolicy, string>, policy: FieldPolicy): string {
  const existing = policyKeys.get(policy);
  if (existing !== undefined) return existing;

  const p = policy.pagination;
  const b = policy.bulkIds;
  const key =
    (p
      ? 'p:' +
        JSON.stringify(p.sizeArgument) +
        ':' +
        (p.defaultSize ?? 20) +
        ':' +
        (p.maxSize ?? 100)
      : '') +
    '|' +
    (b ? 'b:' + JSON.stringify(b.argument) + ':' + (b.maxIds ?? 50) : '');
  policyKeys.set(policy, key);
  return key;
}

interface FieldIndex {
  readonly costed: boolean;
  readonly ends: Map<string, readonly number[]>;
  readonly narrowed: Map<string, PolicyGroups | null>;
}

interface PolicyGroups {
  readonly objects: readonly ObjectType[];
  readonly owner?: NamedType;
  inputOnly?: FieldIndex;
  withCost?: FieldIndex;
  readonly conditions: Map<string, readonly number[]>;
  readonly whole: readonly number[];
}

interface SchemaPolicyCache {
  readonly byType: Map<NamedType, PolicyGroups>;
  readonly bySignature: Map<string, PolicyGroups[]>;
  derivedCount: number;
  readonly argKeys: WeakMap<SchemaField, string>;
  policyFieldNames?: ReadonlySet<string>;
  costArguments?: ReadonlyMap<string, ReadonlySet<string>>;
}

const DERIVED_GROUP_CAP = 256;
const cacheBySchema = new WeakMap<Schema, SchemaPolicyCache>();

function schemaCache(schema: Schema): SchemaPolicyCache {
  let cache = cacheBySchema.get(schema);
  if (!cache) {
    cache = {
      byType: new Map(),
      bySignature: new Map(),
      derivedCount: 0,
      argKeys: new WeakMap(),
    };
    cacheBySchema.set(schema, cache);
  }
  return cache;
}

function sameObjects(a: readonly ObjectType[], b: readonly ObjectType[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isUniformSlice(objects: readonly ObjectType[], start: number, end: number): boolean {
  const first = objects[start];
  if (objects[end - 1] !== first) return false;
  for (let i = start + 1; i < end - 1; i++) {
    if (objects[i] !== first) return false;
  }
  return true;
}

function createPolicyGroups(objects: readonly ObjectType[], owner?: NamedType): PolicyGroups {
  return {
    objects,
    owner,
    conditions: new Map(),
    whole: objects.length ? [objects.length] : [],
  };
}

function registerSignature(cache: SchemaPolicyCache, groups: PolicyGroups): void {
  const { objects } = groups;
  if (!objects.length) return;

  const sig = objects.length + ':' + objects[0].name + ':' + objects[objects.length - 1].name;
  let bucket = cache.bySignature.get(sig);
  if (!bucket) cache.bySignature.set(sig, (bucket = []));
  bucket.push(groups);
}

function policyGroups(schema: Schema, cache: SchemaPolicyCache, type: NamedType): PolicyGroups {
  let groups = cache.byType.get(type);
  if (!groups) {
    const objects = schema.possibleTypes.get(type.name) ?? [];
    groups = createPolicyGroups(objects, type);
    cache.byType.set(type, groups);
    registerSignature(cache, groups);
  }
  return groups;
}

function internNarrowedGroup(
  cache: SchemaPolicyCache,
  parent: PolicyGroups,
  targets: readonly ObjectType[],
  complete: boolean,
): PolicyGroups | undefined {
  if (complete) {
    if (sameObjects(targets, parent.objects)) return parent;
    const sig = targets.length + ':' + targets[0].name + ':' + targets[targets.length - 1].name;
    const bucket = cache.bySignature.get(sig);
    if (bucket) {
      for (const candidate of bucket) {
        if (sameObjects(targets, candidate.objects)) return candidate;
      }
    }
  }
  if (cache.derivedCount >= DERIVED_GROUP_CAP) return undefined;
  cache.derivedCount++;
  const derived = createPolicyGroups(targets);
  if (complete) registerSignature(cache, derived);
  return derived;
}

function boundaries(
  schema: Schema,
  cache: SchemaPolicyCache,
  groups: PolicyGroups,
  fields: FieldIndex,
  name: string,
  condition: boolean,
  deadline: DeadlineOptions[typeof operationDeadline],
  trace: CostTrace | undefined,
): readonly number[] {
  const index = condition ? groups.conditions : fields.ends;
  const known = index.get(name);
  if (known) return known;
  if (deadlinePassed(deadline)) throw inputDeadlineExceeded;

  const { objects } = groups;
  const changes: number[] = [];
  let schemaName = condition ? schema.types.get(name)?.name : undefined;
  let previousCondition = false;
  let previousField: SchemaField | undefined;
  let previousReturn: NamedType | undefined;
  let previousDepth = 0;
  let previousPolicy: FieldPolicy | undefined;
  let targets: ObjectType[] | undefined;
  let fallbackTarget: ObjectType | undefined;
  let targetsComplete = true;
  let splitOnNarrowed = false;

  for (let i = 0; i < objects.length; i++) {
    const object = objects[i];
    if (condition) {
      const applies = appliesTo(schema, object, name);
      if (i && previousCondition !== applies) changes.push(i);
      previousCondition = applies;
      continue;
    }

    const field = getField(schema, object, name);
    schemaName ??= field?.name;
    const returnType = field ? schema.types.get(unwrapType(field.type)) : undefined;
    const depth = field ? listDepth(field) : 0;
    const policy = schema.fieldPolicies?.[object.name + '.' + name];
    const input = usesArguments(policy, fields.costed);

    if (i) {
      let split =
        Boolean(previousField) !== Boolean(field) ||
        previousDepth !== depth ||
        !samePolicy(previousPolicy, policy, fields.costed) ||
        (input &&
          (!previousField || !field || !sameArguments(previousField.arguments, field.arguments)));

      if (!split && previousReturn !== returnType) {
        if (
          !splitOnNarrowed &&
          previousReturn?.kind === Kind.ObjectType &&
          returnType?.kind === Kind.ObjectType
        ) {
          if (!targets) {
            if (cache.derivedCount >= DERIVED_GROUP_CAP) {
              splitOnNarrowed = true;
              split = true;
            } else {
              fallbackTarget = returnType;
              targets = new Array<ObjectType>(objects.length);
              for (let j = 0; j < i; j++) {
                const priorField = getField(schema, objects[j], name);
                const priorReturn = priorField
                  ? schema.types.get(unwrapType(priorField.type))
                  : undefined;
                if (priorReturn?.kind === Kind.ObjectType) targets[j] = priorReturn;
                else {
                  targets[j] = fallbackTarget;
                  targetsComplete = false;
                }
              }
            }
          }
        } else {
          split = true;
        }
      }
      if (split) changes.push(i);
    }

    if (targets) {
      if (returnType?.kind === Kind.ObjectType) targets[i] = returnType;
      else {
        targets[i] = fallbackTarget!;
        targetsComplete = false;
      }
    }

    previousField = field;
    previousReturn = returnType;
    previousDepth = depth;
    previousPolicy = policy;
  }

  let narrowedGroup: PolicyGroups | null = null;
  if (targets) {
    const interned = internNarrowedGroup(cache, groups, targets, targetsComplete);
    if (interned) {
      narrowedGroup = interned;
    } else {
      // NOTE(@kitten): Derived-group cap reached; split narrowed concrete types individually.
      changes.length = 0;
      let prevRet: NamedType | undefined;
      let prevF: SchemaField | undefined;
      let prevD = 0;
      let prevP: FieldPolicy | undefined;
      for (let i = 0; i < objects.length; i++) {
        const object = objects[i];
        const field = getField(schema, object, name);
        const ret = field ? schema.types.get(unwrapType(field.type)) : undefined;
        const depth = field ? listDepth(field) : 0;
        const policy = schema.fieldPolicies?.[object.name + '.' + name];
        const input = usesArguments(policy, fields.costed);
        if (
          i &&
          (Boolean(prevF) !== Boolean(field) ||
            prevRet !== ret ||
            prevD !== depth ||
            !samePolicy(prevP, policy, fields.costed) ||
            (input && (!prevF || !field || !sameArguments(prevF.arguments, field.arguments))))
        ) {
          changes.push(i);
        }
        prevF = field;
        prevRet = ret;
        prevD = depth;
        prevP = policy;
      }
    }
  }

  if (changes.length) changes.push(objects.length);
  const ends = changes.length ? changes : groups.whole;
  if (schemaName) {
    index.set(schemaName, ends);
    if (!condition) fields.narrowed.set(schemaName, narrowedGroup);
  } else if (trace) {
    // NOTE(@kitten): An absent field has no schema-owned key for the next boundary lookup.
    trace.scopes++;
  }
  return ends;
}

function singletonEnds(start: number, end: number): readonly number[] {
  const result = new Array<number>(end - start);
  for (let i = start; i < end; i++) result[i - start] = i + 1;
  return result;
}

// NOTE(@kitten): Adjacent objects preserve traversal order when a later group reports an input error.
function groupEnds(
  operation: OperationPlan,
  cache: SchemaPolicyCache,
  sets: readonly SelectionSet[],
  groups: PolicyGroups,
  fields: FieldIndex,
  start: number,
  end: number,
  deadline: DeadlineOptions[typeof operationDeadline],
  trace: CostTrace | undefined,
): { readonly ends: readonly number[]; readonly narrowed: boolean } {
  const limit = end - start;
  if (limit <= 1) return { ends: limit ? [end] : [], narrowed: false };

  const full = start === 0 && end === groups.objects.length;
  let ends: readonly number[] = full ? groups.whole : [end];
  let merged: Set<number> | undefined;
  let fragments: Set<SelectionSet> | undefined;
  let pending: SelectionSet[] | undefined;
  let narrowed = false;
  let i = 0;

  scan: while (ends.length < limit && (i < sets.length || pending?.length)) {
    const set = i < sets.length ? sets[i++] : pending!.pop()!;
    for (const node of set.selections) {
      let next: readonly number[];
      if (node.kind === Kind.Field) {
        next = boundaries(
          operation.schema,
          cache,
          groups,
          fields,
          node.name,
          false,
          deadline,
          trace,
        );
        if (node.selectionSet && fields.narrowed.get(node.name)) narrowed = true;
      } else {
        const fragment =
          node.kind === Kind.InlineFragment ? node : operation.fragments.get(node.name);
        if (!fragment || fragments?.has(fragment.selectionSet)) continue;
        next = fragment.typeCondition
          ? boundaries(
              operation.schema,
              cache,
              groups,
              fields,
              fragment.typeCondition,
              true,
              deadline,
              trace,
            )
          : groups.whole;
        (fragments ??= new Set()).add(fragment.selectionSet);
        (pending ??= []).push(fragment.selectionSet);
      }

      if (next === groups.whole) continue;
      if (full) {
        if (next.length === limit) return { ends: next, narrowed: false };
        if (next === ends) continue;
        if (ends === groups.whole) ends = next;
        else {
          merged ??= new Set(ends);
          for (const boundary of next) merged.add(boundary);
          if (merged.size === limit) return { ends: singletonEnds(start, end), narrowed: false };
        }
      } else {
        for (const boundary of next) {
          if (boundary <= start) continue;
          if (boundary >= end) break;
          if (!merged) {
            merged = new Set();
            merged.add(end);
          }
          merged.add(boundary);
          if (merged.size === limit) {
            break scan;
          }
        }
      }
    }
  }

  if (merged) {
    if (merged.size === limit) return { ends: singletonEnds(start, end), narrowed: false };
    return { ends: Array.from(merged).sort((a, b) => a - b), narrowed };
  }
  return { ends, narrowed };
}

function policyFieldNames(schema: Schema, cache: SchemaPolicyCache): ReadonlySet<string> {
  if (cache.policyFieldNames) return cache.policyFieldNames;

  const names = new Set<string>();
  const policies = schema.fieldPolicies;
  if (policies) {
    for (const coordinate of Object.keys(policies)) {
      if (!hasInputPolicy(policies[coordinate])) continue;
      const dot = coordinate.indexOf('.');
      if (dot !== -1) names.add(coordinate.slice(dot + 1));
    }
  }
  cache.policyFieldNames = names;
  return names;
}

function costArgumentNames(schema: Schema, cache: SchemaPolicyCache) {
  if (cache.costArguments) return cache.costArguments;

  const names = new Map<string, Set<string>>();
  const policies = schema.fieldPolicies;
  if (policies) {
    for (const coordinate of Object.keys(policies)) {
      const multiplier = policies[coordinate].costMultiplier;
      if (typeof multiplier !== 'object') continue;

      const field = coordinate.slice(coordinate.indexOf('.') + 1);
      let args = names.get(field);
      if (!args) names.set(field, (args = new Set()));
      for (const name of multiplier) args.add(name);
    }
  }
  cache.costArguments = names;
  return names;
}

function collectVariablesInValue(value: Value, target: Set<string>): void {
  if (value.kind === Kind.Variable) {
    target.add(value.name);
    return;
  }
  if (value.kind !== Kind.List && value.kind !== Kind.Object) return;

  const stack: Value[] = [value];
  while (stack.length) {
    const current = stack.pop()!;
    if (current.kind === Kind.Variable) {
      target.add(current.name);
    } else if (current.kind === Kind.List) {
      for (const item of current.items) stack.push(item);
    } else if (current.kind === Kind.Object) {
      for (const field of current.fields) stack.push(field.value);
    }
  }
}

function collectDirectiveVariables(directives: readonly Directive[], target: Set<string>): void {
  for (const directive of directives) {
    if (directive.name !== 'skip' && directive.name !== 'include') continue;
    for (const arg of directive.arguments) {
      if (arg.name === 'if') {
        collectVariablesInValue(arg.value, target);
        break;
      }
    }
  }
}

function typeHasCustomScalar(
  schema: Schema,
  type: TypeRef,
  scalars: ReadonlyMap<string, ScalarHooks>,
): boolean {
  const named = schema.types.get(unwrapType(type));
  if (!named) return false;
  if (named.kind === Kind.ScalarType) return scalars.has(named.name);
  if (named.kind !== Kind.InputObjectType) return false;

  const seen = new Set<string>([named.name]);
  const stack: InputObject[] = [named];
  while (stack.length) {
    const current = stack.pop()!;
    for (const field of current.fields) {
      const next = schema.types.get(unwrapType(field.type));
      if (!next) continue;
      if (next.kind === Kind.ScalarType) {
        if (scalars.has(next.name)) return true;
      } else if (next.kind === Kind.InputObjectType && !seen.has(next.name)) {
        seen.add(next.name);
        stack.push(next);
      }
    }
  }

  return false;
}

function isSafeDynamicType(schema: Schema, type: TypeRef): boolean {
  for (;;) {
    if (type.kind === Kind.NonNullType) return false;
    if (type.kind === Kind.NamedType) {
      const named = schema.types.get(type.name);
      return named?.kind === Kind.ScalarType || named?.kind === Kind.EnumType;
    }
    type = type.type;
  }
}

interface FragmentAnalysis {
  readonly relevant: Map<Fragment, readonly VariableDefinition[]>;
  readonly spreads: Map<
    FragmentSpread,
    {
      readonly coerceDefs: readonly VariableDefinition[];
      readonly relevantDefs: readonly VariableDefinition[];
      readonly allDefs: boolean;
    }
  >;
}

interface SpreadEdge {
  readonly owner: Fragment | undefined;
  readonly ownerVars: ReadonlyMap<string, VariableDefinition>;
  readonly spread: FragmentSpread;
  readonly target: Fragment;
  readonly argMap: Map<string, Value>;
  readonly fallibleParams: Set<string>;
}

function analyzeFragmentArguments(
  operation: OperationPlan,
  cache: SchemaPolicyCache,
  scalars: ReadonlyMap<string, ScalarHooks> | undefined,
  validated: boolean,
  costed: boolean,
): FragmentAnalysis {
  const relevant = new Map<Fragment, readonly VariableDefinition[]>();
  const spreads = new Map<
    FragmentSpread,
    {
      readonly coerceDefs: readonly VariableDefinition[];
      readonly relevantDefs: readonly VariableDefinition[];
      readonly allDefs: boolean;
    }
  >();

  if (!validated) {
    for (const fragment of operation.fragments.values()) {
      if (fragment.variables.length) relevant.set(fragment, fragment.variables);
    }

    const sets: SelectionSet[] = [operation.operation.selectionSet];
    for (const fragment of operation.fragments.values()) sets.push(fragment.selectionSet);
    const seenSets = new Set<SelectionSet>();
    while (sets.length) {
      const set = sets.pop()!;
      if (seenSets.has(set)) continue;
      seenSets.add(set);
      for (const node of set.selections) {
        if (node.kind === Kind.Field) {
          if (node.selectionSet) sets.push(node.selectionSet);
        } else if (node.kind === Kind.InlineFragment) {
          sets.push(node.selectionSet);
        } else {
          const target = operation.fragments.get(node.name);
          if (target?.variables.length) {
            spreads.set(node, {
              coerceDefs: target.variables,
              relevantDefs: target.variables,
              allDefs: true,
            });
          }
        }
      }
    }

    return { relevant, spreads };
  }

  const schema = operation.schema;
  const fieldNames = policyFieldNames(schema, cache);
  const costArguments = costed ? costArgumentNames(schema, cache) : undefined;
  const hasScalars = Boolean(scalars?.size);
  const opVarDefs = new Map<string, VariableDefinition>();
  for (const def of operation.operation.variables) opVarDefs.set(def.name, def);

  const relevantNames = new Map<Fragment, Set<string>>();
  const fragmentVarDefs = new Map<Fragment, Map<string, VariableDefinition>>();
  for (const fragment of operation.fragments.values()) {
    const defs = new Map<string, VariableDefinition>();
    for (const def of fragment.variables) defs.set(def.name, def);
    fragmentVarDefs.set(fragment, defs);
    relevantNames.set(fragment, new Set());
  }

  const edges: SpreadEdge[] = [];
  const usedVars = new Set<string>();

  function scanRoot(
    owner: Fragment | undefined,
    ownerVars: ReadonlyMap<string, VariableDefinition>,
    rootSet: SelectionSet,
  ): void {
    const ownerRelevant = owner ? relevantNames.get(owner)! : undefined;
    const stack: SelectionSet[] = [rootSet];
    while (stack.length) {
      const set = stack.pop()!;
      for (const node of set.selections) {
        if (ownerRelevant && node.directives.length) {
          usedVars.clear();
          collectDirectiveVariables(node.directives, usedVars);
          for (const name of usedVars) {
            if (ownerVars.has(name)) ownerRelevant.add(name);
          }
        }
        if (node.kind === Kind.Field) {
          if (ownerRelevant && fieldNames.has(node.name)) {
            if (hasScalars && owner && owner.variables.length) {
              // NOTE(@kitten): Custom scalar hooks receive all declared variables in scope.
              for (const def of owner.variables) ownerRelevant.add(def.name);
            } else {
              usedVars.clear();
              for (const arg of node.arguments) collectVariablesInValue(arg.value, usedVars);
              for (const name of usedVars) {
                if (ownerVars.has(name)) ownerRelevant.add(name);
              }
            }
          } else if (ownerRelevant && costArguments) {
            const names = costArguments.get(node.name);
            if (names) {
              for (const arg of node.arguments) {
                if (
                  names.has(arg.name) &&
                  arg.value.kind === Kind.Variable &&
                  ownerVars.has(arg.value.name)
                ) {
                  ownerRelevant.add(arg.value.name);
                }
              }
            }
          }
          if (node.selectionSet) stack.push(node.selectionSet);
        } else if (node.kind === Kind.InlineFragment) {
          stack.push(node.selectionSet);
        } else {
          const target = operation.fragments.get(node.name);
          if (!target || !target.variables.length) continue;

          const argMap = new Map<string, Value>();
          for (const arg of node.arguments) argMap.set(arg.name, arg.value);
          const fallibleParams = new Set<string>();
          for (const param of target.variables) {
            const argValue = argMap.get(param.name);
            const custom = hasScalars && typeHasCustomScalar(schema, param.type, scalars!);
            let mayFail = custom;
            if (!mayFail) {
              if (argValue === undefined) {
                mayFail = param.type.kind === Kind.NonNullType && param.defaultValue === null;
              } else if (!isConstant(argValue)) {
                if (!isSafeDynamicType(schema, param.type)) {
                  if (argValue.kind === Kind.Variable) {
                    const callerDef = ownerVars.get(argValue.name) ?? opVarDefs.get(argValue.name);
                    mayFail = !callerDef || !sameTypeRef(callerDef.type, param.type);
                  } else {
                    mayFail = true;
                  }
                }
              }
            }
            if (mayFail) {
              fallibleParams.add(param.name);
              if (ownerRelevant) {
                if (custom && owner && owner.variables.length) {
                  for (const def of owner.variables) ownerRelevant.add(def.name);
                } else if (argValue) {
                  usedVars.clear();
                  collectVariablesInValue(argValue, usedVars);
                  for (const name of usedVars) {
                    if (ownerVars.has(name)) ownerRelevant.add(name);
                  }
                }
              }
            }
          }

          edges.push({ owner, ownerVars, spread: node, target, argMap, fallibleParams });
        }
      }
    }
  }

  scanRoot(undefined, opVarDefs, operation.operation.selectionSet);
  for (const fragment of operation.fragments.values()) {
    scanRoot(fragment, fragmentVarDefs.get(fragment)!, fragment.selectionSet);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      if (!edge.owner) continue;
      const targetRelevant = relevantNames.get(edge.target)!;
      if (!targetRelevant.size) continue;
      const ownerRelevant = relevantNames.get(edge.owner)!;
      for (const paramName of targetRelevant) {
        const argValue = edge.argMap.get(paramName);
        if (!argValue) continue;
        usedVars.clear();
        collectVariablesInValue(argValue, usedVars);
        for (const name of usedVars) {
          if (edge.ownerVars.has(name) && !ownerRelevant.has(name)) {
            ownerRelevant.add(name);
            changed = true;
          }
        }
      }
    }
  }

  for (const fragment of operation.fragments.values()) {
    if (!fragment.variables.length) continue;
    const relSet = relevantNames.get(fragment)!;
    const relDefs =
      relSet.size === fragment.variables.length
        ? fragment.variables
        : fragment.variables.filter(def => relSet.has(def.name));
    relevant.set(fragment, relDefs);
  }

  for (const edge of edges) {
    const targetRelSet = relevantNames.get(edge.target)!;
    const targetRelDefs = relevant.get(edge.target)!;
    let coerceCount = 0;
    for (const def of edge.target.variables) {
      if (targetRelSet.has(def.name) || edge.fallibleParams.has(def.name)) coerceCount++;
    }

    const allDefs = coerceCount === edge.target.variables.length;
    const coerceDefs = allDefs
      ? edge.target.variables
      : coerceCount === targetRelDefs.length
        ? targetRelDefs
        : edge.target.variables.filter(
            def => targetRelSet.has(def.name) || edge.fallibleParams.has(def.name),
          );
    spreads.set(edge.spread, {
      coerceDefs,
      relevantDefs: targetRelDefs,
      allDefs,
    });
  }

  return { relevant, spreads };
}

function allows(
  directives: readonly Directive[],
  variables: Readonly<Record<string, unknown>>,
  trace: CostTrace | undefined,
): boolean {
  for (const directive of directives) {
    if (directive.name !== 'skip' && directive.name !== 'include') continue;
    let value: unknown;
    for (const arg of directive.arguments) {
      if (arg.name === 'if') {
        if (trace && arg.value.kind === Kind.Variable) {
          const names = (trace.conditions ??= new Set());
          if (names.size <= maxConditions) names.add(arg.value.name);
        }
        value = literal(arg.value, variables);
        break;
      }
    }
    if (directive.name === 'skip' ? value === true : value !== true) return false;
  }
  return true;
}

interface SharedPolicyBinding {
  readonly locals: ValueMap;
  scope?: ValueMap;
  branches?: Map<string, Map<unknown, SharedPolicyBinding>>;
}

const negativeZero = Symbol();

function sharePolicyBinding(
  shared: Map<Fragment, SharedPolicyBinding>,
  fragment: Fragment,
  relevantDefs: readonly VariableDefinition[],
  locals: ValueMap,
): SharedPolicyBinding {
  const root = shared.get(fragment);
  if (!root) {
    const binding = { locals };
    shared.set(fragment, binding);
    return binding;
  }

  let binding: SharedPolicyBinding = root;
  for (const { name } of relevantDefs) {
    const value = locals[name];
    if (Object.is(value, binding.locals[name])) continue;

    const branches = (binding.branches ??= new Map<string, Map<unknown, SharedPolicyBinding>>());
    let children = branches.get(name);
    if (!children) branches.set(name, (children = new Map()));

    const key = Object.is(value, -0) ? negativeZero : value;
    const child = children.get(key);
    if (!child) {
      children.set(key, (binding = { locals }));
      break;
    }
    binding = child;
  }
  return binding;
}

interface ScopedSelection {
  readonly set: SelectionSet;
  readonly variables: ValueMap;
}

interface WalkField {
  readonly name: string;
  readonly responseKey: string;
  readonly definition: SchemaField;
  readonly node: Field;
  readonly variables: ValueMap;
  readonly children: SelectionSet | SelectionSet[] | undefined;
  readonly childEntries?: ScopedSelection[];
}

function directCostFields({ selections }: SelectionSet): readonly Field[] | undefined {
  if (selections.length > 12) return;
  for (let i = 0; i < selections.length; i++) {
    const node = selections[i];
    if (node.kind !== Kind.Field || node.directives.length) return;
    const key = node.alias ?? node.name;
    for (let j = 0; j < i; j++) {
      const prior = selections[j] as Field;
      if ((prior.alias ?? prior.name) === key) return;
    }
  }
  return selections as readonly Field[];
}

type MemoKey = NamedType | PolicyGroups;

interface TotalsTable {
  first: MemoKey | undefined;
  value: number | undefined;
  rest: Map<MemoKey, number> | undefined;
  slices?: Map<PolicyGroups, Map<number, Map<number, number>>>;
}

function createTotals(): TotalsTable {
  return { first: undefined, value: undefined, rest: undefined, slices: undefined };
}

function getTotal(totals: TotalsTable, key: MemoKey): number | undefined {
  return totals.first === key ? totals.value : totals.rest?.get(key);
}

function setTotal(totals: TotalsTable, key: MemoKey, value: number): void {
  if (totals.first === undefined || totals.first === key) {
    totals.first = key;
    totals.value = value;
  } else {
    (totals.rest ??= new Map()).set(key, value);
  }
}

function getSliceTotal(
  totals: TotalsTable,
  group: PolicyGroups,
  start: number,
  end: number,
): number | undefined {
  return totals.slices?.get(group)?.get(start)?.get(end);
}

function setSliceTotal(
  totals: TotalsTable,
  group: PolicyGroups,
  start: number,
  end: number,
  value: number,
): void {
  const slices = (totals.slices ??= new Map());
  let byStart = slices.get(group);
  if (!byStart) slices.set(group, (byStart = new Map()));
  let byEnd = byStart.get(start);
  if (!byEnd) byStart.set(start, (byEnd = new Map()));
  byEnd.set(end, value);
}

interface SetTrie {
  readonly next: Map<object, SetTrie>;
  totals?: TotalsTable;
}

function plainTotals(
  singles: Map<SelectionSet, TotalsTable>,
  merged: SetTrie,
  sets: readonly SelectionSet[],
): TotalsTable {
  if (sets.length === 1) {
    let totals = singles.get(sets[0]);
    if (!totals) singles.set(sets[0], (totals = createTotals()));
    return totals;
  }
  let node = merged;
  for (let i = 0; i < sets.length; i++) {
    const key = sets[i];
    let next = node.next.get(key);
    if (!next) node.next.set(key, (next = { next: new Map() }));
    node = next;
  }
  return (node.totals ??= createTotals());
}

function boundTotals(
  singles: Map<SelectionSet, Map<ValueMap, TotalsTable>>,
  merged: SetTrie,
  entries: readonly ScopedSelection[],
): TotalsTable {
  if (entries.length === 1) {
    const { set, variables } = entries[0];
    let byVar = singles.get(set);
    if (!byVar) singles.set(set, (byVar = new Map()));
    let totals = byVar.get(variables);
    if (!totals) byVar.set(variables, (totals = createTotals()));
    return totals;
  }
  let node = merged;
  for (let i = 0; i < entries.length; i++) {
    const { set, variables } = entries[i];
    let afterSet = node.next.get(set);
    if (!afterSet) node.next.set(set, (afterSet = { next: new Map() }));
    let afterVar = afterSet.next.get(variables);
    if (!afterVar) afterSet.next.set(variables, (afterVar = { next: new Map() }));
    node = afterVar;
  }
  return (node.totals ??= createTotals());
}

type WalkVisit =
  | {
      readonly kind: 'object';
      readonly sets: readonly SelectionSet[];
      readonly entries: readonly ScopedSelection[] | undefined;
      readonly type: ObjectType;
      readonly parent?: WalkVisit;
      readonly size: number;
      readonly fromGroup: boolean;
      readonly multiplier: number;
      readonly totals: TotalsTable;
      readonly root?: boolean;
      cost?: number;
    }
  | {
      readonly kind: 'group';
      readonly sets: readonly SelectionSet[];
      readonly entries: readonly ScopedSelection[] | undefined;
      readonly group: PolicyGroups;
      readonly start: number;
      readonly end: number;
      readonly parent?: WalkVisit;
      readonly size: number;
      readonly toParentGroupCost: boolean;
      readonly multiplier: number;
      readonly totals: TotalsTable;
      cost?: number;
    }
  | {
      readonly kind: 'slice';
      readonly sets: readonly SelectionSet[];
      readonly entries: readonly ScopedSelection[] | undefined;
      readonly group: PolicyGroups;
      readonly start: number;
      readonly end: number;
      readonly parent: Extract<WalkVisit, { kind: 'group' }>;
      readonly size: number;
      readonly multiplier: number;
      readonly totals: TotalsTable;
      cost?: number;
      groupCost?: number;
    };

function estimatedSize(
  names: readonly string[],
  field: FieldPlan | WalkField,
  variables: ValueMap,
): number | ErrorRecord | undefined {
  const args = field.node.arguments;
  const indexed = args.length > 1 ? new Map(args.map(arg => [arg.name, arg.value])) : undefined;
  const single = args[0];
  let size: number | undefined;
  for (const name of names) {
    const supplied = indexed ? indexed.get(name) : single?.name === name ? single.value : undefined;
    let value =
      supplied?.kind === Kind.Int
        ? Number(supplied.value)
        : supplied?.kind === Kind.Null
          ? null
          : literal(supplied, variables);
    if (value === undefined) {
      const fallback = field.definition.argumentMap.get(name)?.defaultValue;
      if (fallback?.kind === Kind.Int) value = Number(fallback.value);
    }
    if (value == null) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      return inputIssue('The GraphQL cost size must be a non-negative integer.');
    }
    size = Math.max(size ?? 0, value);
  }

  return size;
}

function applyFieldPolicy(
  coercion: Coercion,
  policies: Readonly<Record<string, FieldPolicy>>,
  field: FieldPlan,
): AppliedField {
  const result = coercion.arguments(field);
  if (!result.ok) return { result };

  const policy = field.coordinate && policies[field.coordinate];
  if (!policy) return { result };
  if (policy.bulkIds) {
    const ids = result.value[policy.bulkIds.argument];
    if (Array.isArray(ids) && ids.length > (policy.bulkIds.maxIds ?? 50)) {
      return {
        result: { ok: false, error: inputIssue('The GraphQL bulk ID input is too large.') },
      };
    }
  }
  if (policy.pagination) {
    const { sizeArgument, defaultSize = 20, maxSize = 100 } = policy.pagination;
    const requested = result.value[sizeArgument] as number | null | undefined;
    if (requested != null && requested < 0) {
      return {
        result: { ok: false, error: inputIssue('The GraphQL page size must be non-negative.') },
      };
    }
    const value = requested ?? (defaultSize === Infinity ? undefined : defaultSize);
    if (value === undefined) {
      if (maxSize !== Infinity) {
        return {
          result: { ok: false, error: inputIssue('The GraphQL page size must be specified.') },
        };
      }
    } else {
      const pageSize = Math.min(value, maxSize);
      return {
        result:
          requested === pageSize
            ? result
            : { ok: true, value: { __proto__: null, ...result.value, [sizeArgument]: pageSize } },
        pageSize,
      };
    }
  }
  return { result };
}

function wrapPolicyCoercion(
  coercion: Coercion,
  policies: Readonly<Record<string, FieldPolicy>>,
  rootApplied: Map<FieldPlan, CoercionResult<ValueMap>> | undefined,
): Coercion {
  return {
    ...coercion,
    arguments(field) {
      const cached = rootApplied?.get(field);
      if (cached) return cached;
      const policy = field.coordinate && policies[field.coordinate];
      if (!policy || (!policy.pagination && !policy.bulkIds)) return coercion.arguments(field);
      return applyFieldPolicy(coercion, policies, field).result;
    },
  };
}

export function prepareFieldPolicies(
  operation: OperationPlan,
  variables: ValueMap,
  coercion: Coercion,
  ceiling: number,
  deadline: DeadlineOptions[typeof operationDeadline],
  validated: boolean,
  recipe?: InputRecipe,
  signal?: AbortSource,
): Coercion | ErrorRecord {
  let plan = ceiling === Infinity ? recipe?.inputs : recipe?.cost;
  while (plan && 'variable' in plan) {
    plan = InputPlan.variable(variables, plan.variable) === true ? plan.yes : plan.no;
  }

  if (
    ceiling === Infinity &&
    recipe?.policyFree &&
    (deadline === undefined || recipe.policyScopes !== undefined)
  ) {
    checkScopes(deadline, recipe.policyScopes ?? 0);
    return coercion;
  }
  // NOTE(@kitten): A tighter ceiling may stop at an earlier deadline checkpoint.
  if (plan && 'total' in plan && plan.total <= ceiling) {
    checkScopes(deadline, plan.scopes);
    return plan.pagination
      ? wrapPolicyCoercion(coercion, operation.schema.fieldPolicies!, undefined)
      : coercion;
  }
  return walkFieldPolicies(
    operation,
    variables,
    coercion,
    ceiling,
    deadline,
    validated,
    plan ? undefined : recipe,
    plan && 'perItem' in plan ? plan : undefined,
    signal,
  );
}

function checkScopes(deadline: DeadlineOptions[typeof operationDeadline], count: number): void {
  if (deadline === undefined) return;
  for (let i = 0; i < count; i++) {
    if (deadlinePassed(deadline)) throw inputDeadlineExceeded;
  }
}

function walkFieldPolicies(
  operation: OperationPlan,
  variables: ValueMap,
  coercion: Coercion,
  ceiling: number,
  deadline: DeadlineOptions[typeof operationDeadline],
  validated: boolean,
  recipe: InputRecipe | undefined,
  childCost: ChildCost | undefined,
  signal?: AbortSource,
): Coercion | ErrorRecord {
  const schema = operation.schema;
  const policies = schema.fieldPolicies;
  const cache = schemaCache(schema);
  const mode = ceiling === Infinity ? 'inputOnly' : 'withCost';
  const fragmentBindings = operation.bindings;
  let trace: CostTrace | undefined = recipe && !fragmentBindings ? { scopes: 0 } : undefined;
  const analysis = fragmentBindings
    ? analyzeFragmentArguments(
        operation,
        cache,
        fragmentBindings.inputs.scalars,
        validated,
        ceiling !== Infinity,
      )
    : undefined;

  let walkApplied: Map<Field, Map<string, Map<ValueMap, AppliedField>>> | undefined;
  let walkPolicyKeys: Map<FieldPolicy, string> | undefined;
  let rootApplied: Map<FieldPlan, CoercionResult<ValueMap>> | undefined;
  let hasPolicies = false;

  const spreadPlans = fragmentBindings
    ? new Map<FragmentSpread, ReturnType<typeof compileArgumentCoercion>>()
    : undefined;
  const spreadMemo = fragmentBindings
    ? new Map<FragmentSpread, Map<ValueMap, ValueMap>>()
    : undefined;
  const sharedBindings = fragmentBindings ? new Map<Fragment, SharedPolicyBinding>() : undefined;

  let stopReason: CollectionStop;
  const stopped =
    signal !== undefined || deadline !== undefined
      ? (pollClock = true): CollectionStop =>
          (stopReason ??= signal?.aborted
            ? 'abort'
            : pollClock && deadline !== undefined && deadlinePassed(deadline)
              ? 'timeout'
              : undefined)
      : undefined;

  function resolveSpreadVariables(
    spread: FragmentSpread,
    fragment: Fragment,
    caller: ValueMap,
  ): ValueMap {
    if (!fragment.variables.length) return fragmentBindings!.variables;

    const info = analysis!.spreads.get(spread);
    if (!info || !info.coerceDefs.length) return fragmentBindings!.variables;

    let byCaller = spreadMemo!.get(spread);
    const memoized = byCaller?.get(caller);
    if (memoized) return memoized;

    const custom = stopped !== undefined && !builtinArguments(schema, info.coerceDefs);
    if (custom) {
      const before = stopped();
      if (before === 'abort') throw requestAborted;
      if (before === 'timeout') throw inputDeadlineExceeded;
    }

    let plan = spreadPlans!.get(spread);
    if (!plan) {
      plan = custom
        ? compileArgumentCoercion(
            schema,
            info.allDefs ? fragment.variables : info.coerceDefs,
            spread.arguments,
            guardedInputs(fragmentBindings!.inputs, stopped),
            info.allDefs ? fragmentBindings!.inputs.program(spread) : undefined,
          )
        : info.allDefs
          ? fragmentBindings!.inputs.arguments(schema, spread, fragment.variables)
          : compileArgumentCoercion(
              schema,
              info.coerceDefs,
              spread.arguments,
              fragmentBindings!.inputs,
            );
      spreadPlans!.set(spread, plan);
    }

    const result = plan.coerce(caller);
    if (custom) {
      const after = stopped();
      if (after === 'abort') throw requestAborted;
      if (after === 'timeout') throw inputDeadlineExceeded;
    }
    if (!result.ok) throw new FragmentArgumentError(result.error);

    let values: ValueMap;
    if (!info.relevantDefs.length) {
      values = fragmentBindings!.variables;
    } else {
      const shared = sharePolicyBinding(sharedBindings!, fragment, info.relevantDefs, result.value);
      values =
        shared.scope ??
        (shared.scope = fragmentBindings!.inputs.fragmentScope(
          fragment.variables,
          fragmentBindings!.variables,
          shared.locals,
        ));
    }
    if (!byCaller) spreadMemo!.set(spread, (byCaller = new Map()));
    byCaller.set(caller, values);
    return values;
  }

  function checkField(
    node: Field,
    type: ObjectType,
    definition: SchemaField,
    policy: FieldPolicy,
    bound: ValueMap,
    existingPlan?: FieldPlan,
  ): AppliedField {
    hasPolicies = true;
    const sigKey =
      argumentsSignature(cache, definition) +
      '#' +
      policySignature((walkPolicyKeys ??= new Map()), policy);
    walkApplied ??= new Map();
    let bySig = walkApplied.get(node);
    if (!bySig) walkApplied.set(node, (bySig = new Map()));
    let byBound = bySig.get(sigKey);
    if (!byBound) bySig.set(sigKey, (byBound = new Map()));
    const existing = byBound.get(bound);
    if (existing) return existing;

    let fieldPlan = existingPlan;
    if (!fieldPlan) {
      const shape = fieldShape(fieldShapes(schema, type), schema, type, definition);
      fieldPlan = fieldRecord(node, definition, type, shape, undefined);
      if (fragmentBindings) fragmentBindings.fields.set(fieldPlan, bound);
    }
    const applied = applyFieldPolicy(coercion, policies!, fieldPlan);
    byBound.set(bound, applied);
    return applied;
  }

  function collectWalkFields(
    sets: readonly SelectionSet[],
    entries: readonly ScopedSelection[] | undefined,
    type: ObjectType,
  ): WalkField[] {
    const fields: WalkField[] = [];
    let indexes: Map<string, number> | undefined;
    let visited: Set<string> | undefined;
    let pending: { set: SelectionSet; variables: ValueMap; index: number }[] | undefined;
    const needLeaves = ceiling !== Infinity;
    const policyNames = !needLeaves && policies ? policyFieldNames(schema, cache) : undefined;

    for (let entry = 0; entry < sets.length; entry++) {
      let set = sets[entry];
      let currentVariables = entries ? entries[entry].variables : variables;
      let nodes = set.selections;
      let index = 0;
      if (entries) visited = undefined;

      for (;;) {
        if (index === nodes.length) {
          const parent = pending?.pop();
          if (!parent) break;
          ({ set, variables: currentVariables, index } = parent);
          nodes = set.selections;
          continue;
        }
        const node = nodes[index++];
        if (node.kind === Kind.Field) {
          if (node.directives.length && !allows(node.directives, currentVariables, trace)) continue;
          if (!needLeaves && !node.selectionSet && (!policyNames || !policyNames.has(node.name))) {
            continue;
          }

          const definition = getField(schema, type, node.name);
          if (!definition) continue;

          const key = node.alias ?? node.name;
          let slot = 0;
          if (indexes) slot = indexes.get(key) ?? fields.length;
          else {
            while (slot < fields.length && fields[slot].responseKey !== key) slot++;
            if (slot === fields.length && slot === 8) {
              indexes = new Map();
              for (let i = 0; i < fields.length; i++) indexes.set(fields[i].responseKey, i);
            }
          }
          if (slot === fields.length) {
            indexes?.set(key, slot);
            fields.push({
              name: node.name,
              responseKey: key,
              definition,
              node,
              variables: currentVariables,
              children: node.selectionSet ?? undefined,
              childEntries:
                node.selectionSet && fragmentBindings
                  ? [{ set: node.selectionSet, variables: currentVariables }]
                  : undefined,
            });
          } else if (node.selectionSet) {
            const first = fields[slot];
            if (first.children) {
              if (first.childEntries) {
                first.childEntries.push({ set: node.selectionSet, variables: currentVariables });
              }
              if (Array.isArray(first.children)) {
                first.children.push(node.selectionSet);
              } else {
                fields[slot] = {
                  ...first,
                  children: [first.children, node.selectionSet],
                };
              }
            }
          }
          continue;
        }

        if (node.directives.length && !allows(node.directives, currentVariables, trace)) continue;

        const fragment =
          node.kind === Kind.FragmentSpread ? operation.fragments.get(node.name) : undefined;
        if (node.kind === Kind.FragmentSpread && (!fragment || visited?.has(node.name))) continue;

        const target = node.kind === Kind.InlineFragment ? node : fragment!;
        if (!appliesTo(schema, type, target.typeCondition)) continue;

        const nextVariables =
          fragmentBindings && node.kind === Kind.FragmentSpread
            ? resolveSpreadVariables(node, fragment!, currentVariables)
            : currentVariables;
        if (node.kind === Kind.FragmentSpread) (visited ??= new Set()).add(node.name);
        (pending ??= []).push({ set, variables: currentVariables, index });
        set = target.selectionSet;
        nodes = set.selections;
        currentVariables = nextVariables;
        index = 0;
      }
    }

    return fields;
  }

  let cost = 0;

  function chargeField(
    visit: WalkVisit,
    field: FieldPlan | WalkField,
    bound: ValueMap,
    policy: FieldPolicy | undefined,
    applied: AppliedField | undefined,
    soleRoot = false,
  ): number | ErrorRecord {
    const fixedPage =
      trace &&
      applied &&
      !trace.root &&
      !('root' in visit && visit.root) &&
      policy?.pagination &&
      !policy.bulkIds &&
      applied.pageSize !== undefined &&
      applied.pageSize > 0 &&
      field.definition.arguments.length === 1 &&
      field.node.arguments.every(arg => isConstant(arg.value));
    if (trace && fixedPage) trace.pagination = true;
    if (ceiling === Infinity) {
      if (applied && !fixedPage) trace = undefined;
      return 1;
    }

    const multiplier = policy?.costMultiplier;
    const size =
      typeof multiplier === 'object'
        ? estimatedSize(multiplier, field, bound)
        : (multiplier ?? applied?.pageSize);
    if (typeof size === 'object') return size;
    if (!visit.multiplier) return 0;

    const depth = listDepth(field.definition);
    const page = size === 0 && !depth ? 1 : (size ?? 1);
    const unknownLayers =
      typeof multiplier === 'number' ? 0 : size === undefined ? depth : Math.max(0, depth - 1);
    const weight = Math.max(1, page) * (policy?.costWeight ?? 1) + page * unknownLayers;
    if (
      trace &&
      ((applied && !fixedPage) ||
        (typeof multiplier === 'object' &&
          (!page || field.node.arguments.some(arg => arg.value.kind === Kind.Variable))))
    ) {
      if (soleRoot && page > 0) trace.root = { page, weight };
      else trace = undefined;
    }
    visit.cost! += weight;
    cost += visit.multiplier * weight;
    return cost > ceiling ? costIssue() : page;
  }

  const directCost = validated && ceiling !== Infinity && !policies && !fragmentBindings;
  const plainSingles = new Map<SelectionSet, TotalsTable>();
  const boundSingles = fragmentBindings
    ? new Map<SelectionSet, Map<ValueMap, TotalsTable>>()
    : undefined;
  const mergedTrie: SetTrie = { next: new Map() };
  // NOTE(@kitten): Below a zero multiplicity mark a scope checked without a reusable cost.
  const marks = ceiling !== Infinity;

  const rootSets = operation.root.sets;
  const rootEntries: readonly ScopedSelection[] | undefined = fragmentBindings
    ? rootSets.map(set => ({ set, variables }))
    : undefined;
  const pending: WalkVisit[] = [
    {
      kind: 'object',
      sets: rootSets,
      entries: rootEntries,
      type: operation.rootType,
      size: 1,
      fromGroup: false,
      multiplier: 1,
      totals: createTotals(),
      root: true,
    },
  ];

  function pushChild(
    parent: WalkVisit,
    childSets: readonly SelectionSet[],
    childEntries: readonly ScopedSelection[] | undefined,
    namedReturnType: NamedType,
    narrowedGroup: PolicyGroups | undefined,
    narrowedStart: number,
    narrowedEnd: number,
    page: number,
    multiplier: number,
  ): void {
    const nextMultiplier = multiplier * page;
    const split = validated && childSets.length > 1 && (ceiling === Infinity || !nextMultiplier);
    const count = split ? childSets.length : 1;
    for (let index = 0; index < count; index++) {
      const nextSets = split ? [childSets[index]] : childSets;
      const nextEntries = childEntries ? (split ? [childEntries[index]] : childEntries) : undefined;
      const nextTotals = nextEntries
        ? boundTotals(boundSingles!, mergedTrie, nextEntries)
        : plainTotals(plainSingles, mergedTrie, nextSets);
      if (narrowedGroup) {
        pending.push({
          kind: 'group',
          sets: nextSets,
          entries: nextEntries,
          group: narrowedGroup,
          start: narrowedStart,
          end: narrowedEnd,
          parent,
          size: page,
          toParentGroupCost: true,
          multiplier: nextMultiplier,
          totals: nextTotals,
        });
      } else if (namedReturnType.kind === Kind.ObjectType) {
        pending.push({
          kind: 'object',
          sets: nextSets,
          entries: nextEntries,
          type: namedReturnType,
          parent,
          size: page,
          fromGroup: false,
          multiplier: nextMultiplier,
          totals: nextTotals,
        });
      } else {
        const group = policyGroups(schema, cache, namedReturnType);
        pending.push({
          kind: 'group',
          sets: nextSets,
          entries: nextEntries,
          group,
          start: 0,
          end: group.objects.length,
          parent,
          size: page,
          toParentGroupCost: false,
          multiplier: nextMultiplier,
          totals: nextTotals,
        });
      }
    }
  }

  if (fragmentBindings) {
    fragmentBindings.prepared = new WeakMap();
    fragmentBindings.shared = new WeakMap();
  }

  try {
    while (pending.length) {
      const visit = pending[pending.length - 1];

      if (visit.kind === 'slice') {
        if (visit.cost !== undefined) {
          const peers = visit.size - 1;
          if (trace) trace.scopes += peers;
          checkScopes(deadline, peers);
          if (visit.multiplier && peers) {
            cost += visit.multiplier * peers * visit.cost;
            if (cost > ceiling) return costIssue();
          }
          visit.parent.cost! += visit.size * visit.cost + visit.groupCost!;
          pending.pop();
          continue;
        }

        if (deadlinePassed(deadline)) throw inputDeadlineExceeded;
        if (trace) trace.scopes++;
        visit.cost = 0;
        visit.groupCost = 0;

        const rep = visit.group.objects[visit.end - 1];
        const fields = collectWalkFields(visit.sets, visit.entries, rep);
        for (const field of fields) {
          const coordinate = field.name.startsWith('__') ? undefined : rep.name + '.' + field.name;
          const policy = coordinate && policies?.[coordinate];
          const applied =
            policy && (policy.pagination || policy.bulkIds)
              ? checkField(field.node, rep, field.definition, policy, field.variables)
              : undefined;
          if (applied && !applied.result.ok) return applied.result.error;

          const page = chargeField(visit, field, field.variables, policy || undefined, applied);
          if (typeof page !== 'number') return page;

          if (!field.children) continue;

          const namedReturnType = schema.types.get(unwrapType(field.definition.type));
          if (!namedReturnType) continue;

          const childSets = Array.isArray(field.children) ? field.children : [field.children];
          const targetGroup = visit.group[mode]!.narrowed.get(field.name) ?? undefined;
          const isNarrowed =
            targetGroup !== undefined &&
            !isUniformSlice(targetGroup.objects, visit.start, visit.end);
          pushChild(
            visit,
            childSets,
            field.childEntries,
            namedReturnType,
            isNarrowed ? targetGroup : undefined,
            visit.start,
            visit.end,
            page,
            visit.multiplier,
          );
        }

        continue;
      }

      if (visit.kind === 'group') {
        const { group, start, end, multiplier, parent, size, totals } = visit;
        const full = start === 0 && end === group.objects.length;
        const memoKey: MemoKey | undefined = full ? (group.owner ?? group) : undefined;
        const unit =
          visit.cost ??
          (memoKey ? getTotal(totals, memoKey) : getSliceTotal(totals, group, start, end));
        if (unit !== undefined && (unit !== -1 || !multiplier)) {
          if (visit.cost === undefined && multiplier) {
            cost += multiplier * unit;
            if (cost > ceiling) return costIssue();
          }
          if (visit.cost !== undefined) {
            const stored = marks && !multiplier ? -1 : unit;
            if (memoKey) setTotal(totals, memoKey, stored);
            else setSliceTotal(totals, group, start, end, stored);
          }
          if (parent && size && unit !== -1) {
            if (visit.toParentGroupCost && parent.kind === 'slice') {
              parent.groupCost! += size * unit;
            } else {
              parent.cost! += size * unit;
            }
          }
          pending.pop();
          continue;
        }

        visit.cost = 0;
        // NOTE(@kitten): An unvalidated cyclic scope reaches itself while open and costs without bound.
        if (memoKey) setTotal(totals, memoKey, Infinity);
        else setSliceTotal(totals, group, start, end, Infinity);

        const fields = (group[mode] ??= {
          costed: ceiling !== Infinity,
          ends: new Map(),
          narrowed: new Map(),
        });
        const partitioned = groupEnds(
          operation,
          cache,
          visit.sets,
          group,
          fields,
          start,
          end,
          deadline,
          trace,
        );
        let sliceStart = start;
        for (const sliceEnd of partitioned.ends) {
          const sliceSize = sliceEnd - sliceStart;
          if (partitioned.narrowed && sliceSize > 1) {
            pending.push({
              kind: 'slice',
              sets: visit.sets,
              entries: visit.entries,
              group,
              start: sliceStart,
              end: sliceEnd,
              parent: visit,
              size: sliceSize,
              multiplier,
              totals,
            });
          } else {
            pending.push({
              kind: 'object',
              sets: visit.sets,
              entries: visit.entries,
              type: group.objects[sliceEnd - 1],
              parent: visit,
              size: sliceSize,
              fromGroup: true,
              multiplier,
              totals,
            });
          }
          sliceStart = sliceEnd;
        }

        continue;
      }

      const { type, multiplier, parent, size, totals } = visit;
      const unit = visit.cost ?? getTotal(totals, type);
      if (unit !== undefined && (unit !== -1 || !multiplier)) {
        // NOTE(@kitten): A nested input error precedes a later sibling's cost failure.
        const peers = visit.fromGroup ? size - 1 : 0;
        if (trace) trace.scopes += peers;
        checkScopes(deadline, peers);
        const remaining = visit.cost === undefined ? peers + 1 : peers;
        if (multiplier && remaining) {
          cost += multiplier * remaining * unit;
          if (cost > ceiling) return costIssue();
        }
        if (visit.cost !== undefined) setTotal(totals, type, marks && !multiplier ? -1 : unit);
        if (parent && size && unit !== -1) parent.cost! += size * unit;
        pending.pop();
        continue;
      }

      visit.cost = 0;
      setTotal(totals, type, Infinity);
      if (trace) trace.scopes++;
      if (deadlinePassed(deadline)) throw inputDeadlineExceeded;

      if (
        visit.root &&
        !(operation.root instanceof RecipeScope) &&
        operation.operation.operation !== 'subscription'
      ) {
        const single = operation.operation.operation === 'query' && rootFieldSchedule(operation);
        const fields = single
          ? [single]
          : collectFields(
              operation,
              operation.root,
              type,
              variables,
              false,
              undefined,
              false,
              undefined,
              false,
              true,
              undefined,
              stopped,
            );
        if (stopReason === 'abort') throw requestAborted;
        if (stopReason === 'timeout') throw inputDeadlineExceeded;
        if (!operation.delivery) coercion.rootFields = fields;

        for (const field of fields) {
          const policy = field.coordinate && policies?.[field.coordinate];
          const bound = fragmentBindings?.fields.get(field) ?? variables;
          const applied =
            policy && (policy.pagination || policy.bulkIds)
              ? checkField(field.node, type, field.definition, policy, bound, field)
              : undefined;
          if (applied) {
            if (!applied.result.ok) return applied.result.error;
            (rootApplied ??= new Map()).set(field, applied.result);
          }

          const page = chargeField(visit, field, bound, policy || undefined, applied);
          if (typeof page !== 'number') return page;

          const { children, namedReturnType } = field;
          if (!children || !namedReturnType) continue;

          const childEntries = fragmentBindings
            ? (fragmentBindings.scopes.get(children) ??
              children.sets.map(set => ({ set, variables })))
            : undefined;
          pushChild(
            visit,
            children.sets,
            childEntries,
            namedReturnType,
            undefined,
            0,
            0,
            page,
            multiplier,
          );
        }

        continue;
      }

      const direct =
        directCost && !visit.root && multiplier > 0 && visit.sets.length === 1
          ? directCostFields(visit.sets[0])
          : undefined;
      if (direct) {
        for (const node of direct) {
          const definition = getField(schema, type, node.name);
          if (!definition) continue;

          const weight = 1 + listDepth(definition);
          visit.cost += weight;
          cost += multiplier * weight;
          if (cost > ceiling) return costIssue();
          if (!node.selectionSet) continue;

          const namedReturnType = schema.types.get(unwrapType(definition.type));
          if (namedReturnType) {
            pushChild(
              visit,
              [node.selectionSet],
              undefined,
              namedReturnType,
              undefined,
              0,
              0,
              1,
              multiplier,
            );
          }
        }
        continue;
      }

      const fields = collectWalkFields(visit.sets, visit.entries, type);
      for (const field of fields) {
        const coordinate = field.name.startsWith('__') ? undefined : type.name + '.' + field.name;
        const policy = coordinate && policies?.[coordinate];
        const applied =
          policy && (policy.pagination || policy.bulkIds)
            ? checkField(field.node, type, field.definition, policy, field.variables)
            : undefined;
        if (applied && !applied.result.ok) return applied.result.error;

        const soleRoot = visit.root === true && fields.length === 1;
        const page = chargeField(
          visit,
          field,
          field.variables,
          policy || undefined,
          applied,
          soleRoot,
        );
        if (typeof page !== 'number') return page;

        if (soleRoot && childCost && page > 0 && cost + page * childCost.perItem <= ceiling) {
          checkScopes(deadline, childCost.scopes);
          return applied ? wrapPolicyCoercion(coercion, policies!, undefined) : coercion;
        }
        if (!field.children) continue;

        const namedReturnType = schema.types.get(unwrapType(field.definition.type));
        if (!namedReturnType) continue;

        const childSets = Array.isArray(field.children) ? field.children : [field.children];
        pushChild(
          visit,
          childSets,
          field.childEntries,
          namedReturnType,
          undefined,
          0,
          0,
          page,
          multiplier,
        );
      }
    }
  } catch (cause) {
    if (!(cause instanceof FragmentArgumentError)) throw cause;
    return cause.error;
  } finally {
    if (fragmentBindings) {
      // NOTE(@kitten): Replace grown WeakMaps so V8 does not retain large empty ephemeron tables.
      const priorScopes = fragmentBindings.scopes;
      const priorFields = fragmentBindings.fields;
      const scopes: typeof priorScopes = new WeakMap();
      const fields: typeof priorFields = new WeakMap();
      if (coercion.rootFields) {
        for (const field of coercion.rootFields) {
          const bound = priorFields.get(field);
          if (bound) fields.set(field, bound);
          if (field.children) {
            const entries = priorScopes.get(field.children);
            if (entries) scopes.set(field.children, entries);
          }
        }
      }
      fragmentBindings.scopes = scopes;
      fragmentBindings.fields = fields;
      fragmentBindings.prepared = undefined;
      fragmentBindings.shared = undefined;
    }
  }

  if (recipe && trace) {
    rememberCost(recipe, trace, variables, cost, ceiling === Infinity ? 'inputs' : 'cost');
  }
  if (!hasPolicies) return coercion;
  return wrapPolicyCoercion(coercion, policies!, rootApplied);
}
