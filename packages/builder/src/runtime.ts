// @ref LLP 0019#builder-composition-and-native-bundle
import {
  EMPTY,
  Kind,
  resolveFeatures,
  type ConstValue,
  type FeatureProfile,
  type FeatureSettings,
  type FieldDefinition,
  type OperationKind,
  type TypeRef,
  type Value,
} from '@gqqql/ast';
import { createLoader } from '@gqqql/execution';
import {
  profileSchemaFromOwnedTypes,
  type TypeDefinition,
} from '@gqqql/schema/internal';
import type { Builder, BuilderOptions } from './types';
const refTag = Symbol.for('@gqqql/builder/v1/ref');
const nonNullTag = Symbol.for('@gqqql/builder/v1/non-null');
const definitionTag = Symbol.for('@gqqql/builder/v1/definition');
const fieldTag = Symbol.for('@gqqql/builder/v1/field');
const inputTag = Symbol.for('@gqqql/builder/v1/input');
const typeNodeTag = Symbol.for('@gqqql/builder/v1/type-node');
const typeLeafTag = Symbol.for('@gqqql/builder/v1/type-leaf');
const ownerTag = Symbol.for('@gqqql/builder/v1/owner');
type Ref = {
  readonly [refTag]: true;
  readonly kind: string;
  readonly name: string;
  readonly [typeNodeTag]: TypeRef;
  readonly [ownerTag]: unknown;
  readonly loader?: any;
};
type Use =
  | Ref
  | readonly [Use]
  | {
      readonly [nonNullTag]: true;
      readonly type: Use;
    };
type InputField = {
  readonly [ownerTag]: unknown;
  readonly [inputTag]: true;
  readonly type: Use;
  readonly description?: string;
  readonly default?: unknown;
  readonly defaultLiteral?: ConstValue;
};
type Field = {
  readonly [ownerTag]: unknown;
  readonly [fieldTag]: true;
  readonly mode: string;
  readonly profile: FeatureProfile;
  readonly type: Use;
  readonly args?: Record<string, InputField>;
  readonly description?: string;
  readonly deprecationReason?: string;
  readonly fieldPolicies?: any;
  readonly resolve?: any;
  readonly subscribe?: any;
  readonly plainResolver?: boolean;
};
type Fragment = {
  readonly role: string;
  readonly fields?: Record<string, Field | InputField>;
  readonly interfaces?: readonly (Ref | Definition)[];
  readonly types?: readonly (Ref | Definition)[];
  readonly values?: readonly string[];
  readonly description?: string;
  readonly resolveType?: any;
  readonly isKey?: any;
  readonly oneOf?: boolean;
  readonly coerceInput?: any;
  readonly coerceLiteral?: any;
  readonly coerceResult?: any;
};
type Definition = Partial<Fragment> & {
  readonly [ownerTag]: unknown;
  readonly [definitionTag]: true;
  readonly ref: Ref;
  readonly profile: FeatureProfile;
  readonly fragments?: readonly Fragment[];
};
const builtins = new Set(['String', 'ID', 'Int', 'Float', 'Boolean']);
const rootRoles = ['query', 'mutation', 'subscription'] as const;
const EMPTY_FIELDS: Readonly<Record<string, Field | InputField>> = Object.freeze({});
function invalidName(name: string): never {
  throw new TypeError('Invalid schema name: ' + name);
}
function checkName(name: string): void {
  if (typeof name !== 'string' || !name.length ||
      (name.charCodeAt(0) === 95 && name.charCodeAt(1) === 95)) invalidName(name);
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code !== 95 && !(code >= 65 && code <= 90) && !(code >= 97 && code <= 122) &&
        (i === 0 || code < 48 || code > 57)) invalidName(name);
  }
}

function seal<T extends object>(record: T): T & { readonly [ownerTag]: T } {
  // NOTE(@kitten): Copies inherit the original anchor and cannot reuse opaque metadata.
  (record as any)[ownerTag] = record;
  return Object.freeze(record) as T & { readonly [ownerTag]: T };
}
function ref(kind: string, name: string, loader?: any): Ref {
  checkName(name);
  const value: any = { [refTag]: true as const, kind, name, [typeNodeTag]: Object.freeze({ kind: Kind.NamedType as typeof Kind.NamedType, name }), ...(loader ? { loader } : null) };
  return seal(value);
}
function getRef(value: Ref | Definition): Ref {
  if (definitionTag in value && value[ownerTag] !== value) throw new TypeError('Expected an original builder definition');
  const r = definitionTag in value ? value.ref : value;
  if (!r || r[refTag] !== true || r[ownerTag] !== r) throw new TypeError('Expected a builder ref');
  return r;
}
const nonNullTypes = new WeakMap<object, Use>();
function wrapType(required: boolean, type: Use): Use {
  if (!type || typeof type !== 'object') throw new TypeError('Invalid type use');
  if (required) {
    const cached = nonNullTypes.get(type);
    if (cached) return cached;
  }
  // NOTE(@kitten): Brent's linked-chain check detects tuple cycles without a visited set.
  let current: any = type, depth = 0, anchor: unknown = type, power = 1, span = 0;
  while (!current[typeNodeTag]) {
    if (!Array.isArray(current)) throw new TypeError('Expected a builder ref');
    if (current.length !== 1) throw new TypeError('List types require exactly one item');
    depth++;
    current = current[0];
    if (!current || typeof current !== 'object') throw new TypeError('Invalid type use');
    if (current === anchor) throw new TypeError('List types cannot contain a cycle');
    if (++span === power) { anchor = current; power *= 2; span = 0; }
  }
  if (current[ownerTag] !== current) throw new TypeError('Expected an original builder type expression');
  let node = current[typeNodeTag] as TypeRef;
  const leaf = (current[typeLeafTag] ?? current) as Ref;
  if (leaf[refTag] !== true || leaf[ownerTag] !== leaf) throw new TypeError('Expected a builder ref');
  let snapshot = current as Use;
  while (depth--) {
    node = Object.freeze({ kind: Kind.ListType, type: node });
    const list: any = [snapshot];
    list[typeNodeTag] = node;
    list[typeLeafTag] = leaf;
    snapshot = seal(list);
  }
  if (!required) return snapshot;
  if (node.kind === Kind.NonNullType) throw new TypeError('Type is already non-null');
  const wrapper: any = {
    [nonNullTag]: true as const,
    type: snapshot,
    [typeNodeTag]: Object.freeze({ kind: Kind.NonNullType, type: node }),
    [typeLeafTag]: leaf,
  };
  const result = seal(wrapper);
  nonNullTypes.set(snapshot, result);
  return result;
}
const nonNull = wrapType.bind(null, true);

function description(value: string | undefined) {
  if (value !== undefined && typeof value !== 'string')
    throw new TypeError('Description must be a string');
  return value === undefined
    ? null
    : { kind: Kind.String as typeof Kind.String, value, block: true };
}
function constant(value: unknown, type: Use): ConstValue {
  if (value === null) return { kind: Kind.Null };
  if (nonNullTag in type) return constant(value, type.type);
  if (Array.isArray(type)) {
    if (!Array.isArray(value)) throw new TypeError('Expected a list constant');
    return { kind: Kind.List, items: value.map((item) => constant(item, type[0])) };
  }
  const r = type as Ref;
  if (r.kind === 'enum') {
    if (typeof value !== 'string') throw new TypeError('Expected enum name');
    return { kind: Kind.Enum, value };
  }
  if (r.kind !== 'scalar' || !builtins.has(r.name))
    throw new TypeError('Named inputs and custom scalars require defaultLiteral');
  if (r.name === 'Boolean') {
    if (typeof value !== 'boolean') throw new TypeError('Expected Boolean constant');
    return { kind: Kind.Boolean, value };
  }
  if (r.name === 'Int' || r.name === 'Float') {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      (r.name === 'Int' && !Number.isInteger(value))
    )
      throw new TypeError('Expected numeric constant');
    return { kind: r.name === 'Int' ? Kind.Int : Kind.Float, value: String(value) };
  }
  if (typeof value !== 'string') throw new TypeError('Expected string constant');
  return { kind: Kind.String, value, block: false };
}
function copyConstant(value: Value): ConstValue {
  function copy(value: any): any {
    if (value === null || typeof value !== 'object') return value;
    if (value.kind === Kind.Variable) throw new TypeError('defaultLiteral must be a constant');
    if (Array.isArray(value)) return value.map(copy);
    const result: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      const child = copy(value[key]);
      if (key === '__proto__')
        Object.defineProperty(result, key, {
          value: child,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      else result[key] = child;
    }
    return result;
  }
  return copy(value);
}
function inputNode(name: string, f: InputField, state: OutputAssembly) {
  checkName(name);
  if (!f || f[inputTag] !== true || f[ownerTag] !== f) throw new TypeError('Expected an original input field');
  if (f.default !== undefined && f.defaultLiteral !== undefined)
    throw new TypeError('Choose default or defaultLiteral');
  const value =
    f.defaultLiteral !== undefined
      ? copyConstant(f.defaultLiteral)
      : f.default !== undefined
        ? constant(f.default, f.type)
        : null;
  const type = (f.type as any)[typeNodeTag] as TypeRef;
  const leaf = ((f.type as any)[typeLeafTag] ?? f.type) as Ref;
  if (type.kind === Kind.NonNullType && value?.kind === Kind.Null)
    throw new TypeError('Non-null default cannot be null');
  if (leaf.kind !== 'scalar' && leaf.kind !== 'enum' && leaf.kind !== 'input')
    throw new TypeError('Invalid input type ' + leaf.name);
  if ((leaf.kind !== 'scalar' || !builtins.has(leaf.name)) && state.groups.get(leaf.name)?.ref !== leaf)
    throw new TypeError('Types referenced but missing from schema({ types }): ' + leaf.name);
  return {
    kind: Kind.InputValueDefinition as typeof Kind.InputValueDefinition,
    name,
    type,
    description: f.description === undefined ? null : description(f.description),
    defaultValue: value,
    directives: EMPTY,
  };
}
function makeInput(typeOverride: Ref | undefined, options: any = {}): InputField {
  if (!options) throw new TypeError('Input field requires a type');
  if (ownerTag in options) throw new TypeError('Expected input configuration, not a finished builder value');
  const type = typeOverride ?? options.type;
  if (!type) throw new TypeError('Input field requires a type');
  if (type[typeNodeTag] && type[ownerTag] !== type)
    throw new TypeError('Expected an original builder type expression');
  const nonNull = options.nonNull;
  if (nonNull !== undefined && typeof nonNull !== 'boolean')
    throw new TypeError('nonNull must be boolean');
  const result: any = {
    [inputTag]: true,
    type: nonNull === true ? wrapType(true, type) : type[typeNodeTag] ? type : wrapType(false, type),
  };
  const text = options.description, value = options.default, literal = options.defaultLiteral;
  if (text !== undefined) result.description = text;
  if (value !== undefined) result.default = value;
  if (literal !== undefined) result.defaultLiteral = literal;
  return seal(result);
}
const arg = makeInput.bind(null, undefined);

function validateFieldMode(mode: string, resolve: unknown, subscribe: unknown, batch: unknown, plainResolver: unknown): void {
  if (
    mode === 'declaration' &&
    (resolve || subscribe || batch || plainResolver !== undefined)
  )
    throw new TypeError('Interface fields are declaration-only');
  if (
    mode === 'subscription' &&
    (typeof subscribe !== 'function' || typeof resolve !== 'function')
  )
    throw new TypeError('Subscriptions require subscribe and resolve');
}
function makeField(mode: string, profile: FeatureProfile, typeOverride: Ref | undefined, options: any = {}): Field {
  if (!options) throw new TypeError('Field requires a type');
  if (ownerTag in options) throw new TypeError('Expected field configuration, not a finished builder value');
  const type = typeOverride ?? options.type;
  if (!type) throw new TypeError('Field requires a type');
  if (type[typeNodeTag] && type[ownerTag] !== type)
    throw new TypeError('Expected an original builder type expression');
  const deprecationReason = options.deprecationReason;
  const resolve = options.resolve, subscribe = options.subscribe, plainResolver = options.plainResolver;
  if (deprecationReason !== undefined && typeof deprecationReason !== 'string')
    throw new TypeError('Deprecation reason must be a string');
  if (mode !== 'field') validateFieldMode(mode, resolve, subscribe, options.batch, plainResolver);
  if ((mode === 'batch' || resolve !== undefined) && typeof resolve !== 'function')
    throw new TypeError('Resolver must be a function');
  const nonNull = options.nonNull;
  if (nonNull !== undefined && typeof nonNull !== 'boolean')
    throw new TypeError('nonNull must be boolean');
  const result: any = {
    [fieldTag]: true,
    profile,
    mode: mode === 'field' ? (resolve ? 'resolve' : 'default') : mode,
    type: nonNull === true ? wrapType(true, type) : type[typeNodeTag] ? type : wrapType(false, type),
  };
  const args = options.args, text = options.description, policies = options.fieldPolicies;
  if (args) result.args = Object.freeze({ ...args });
  if (text !== undefined) result.description = text;
  if (deprecationReason !== undefined) result.deprecationReason = deprecationReason;
  if (policies !== undefined) result.fieldPolicies = policies;
  if (resolve !== undefined) result.resolve = resolve;
  if (subscribe !== undefined) result.subscribe = subscribe;
  if (plainResolver !== undefined) result.plainResolver = plainResolver;
  return seal(result);
}
function fieldBuilder(mode: string, scalars: Record<string, Ref>, profile: FeatureProfile): any {
  const f: any = {
    field: makeField.bind(null, mode, profile, undefined),
    string: makeField.bind(null, mode, profile, scalars.string),
    id: makeField.bind(null, mode, profile, scalars.id),
    int: makeField.bind(null, mode, profile, scalars.int),
    float: makeField.bind(null, mode, profile, scalars.float),
    boolean: makeField.bind(null, mode, profile, scalars.boolean),
  };
  if (mode === 'field') f.batch = makeField.bind(null, 'batch', profile, undefined);
  return Object.freeze(f);
}
function inputBuilder(scalars: Record<string, Ref>): any {
  return Object.freeze({
    field: arg,
    string: makeInput.bind(null, scalars.string),
    id: makeInput.bind(null, scalars.id),
    int: makeInput.bind(null, scalars.int),
    float: makeInput.bind(null, scalars.float),
    boolean: makeInput.bind(null, scalars.boolean),
  });
}

function sameProfile(a: FeatureProfile, b: FeatureProfile) {
  return (
    a.incrementalDelivery === b.incrementalDelivery &&
    a.fragmentArguments === b.fragmentArguments &&
    a.oneOf === b.oneOf
  );
}
function enumDefinition(base: any, r: Ref, fragments: readonly Fragment[]): TypeDefinition {
  const first = fragments[0];
  if (fragments.length !== 1 || !first.values?.length)
    throw new TypeError('Invalid enum ' + r.name);
  const seen = new Set<string>();
  return {
    ...base,
    kind: Kind.EnumType,
    values: first.values.map((name) => {
      checkName(name);
      if (name === 'true' || name === 'false' || name === 'null' || seen.has(name))
        throw new TypeError('Invalid enum value ' + name);
      seen.add(name);
      return { kind: Kind.EnumValueDefinition, name, description: null, directives: EMPTY };
    }),
  };
}
function unionDefinition(
  base: any,
  r: Ref,
  fragments: readonly Fragment[],
  state: OutputAssembly,
): TypeDefinition {
  if (fragments.length !== 1) throw new TypeError('Duplicate union ' + r.name);
  const first = fragments[0];
  const members = (first.types ?? EMPTY).map(getRef);
  for (const member of members) if (member.kind !== 'scalar' || !builtins.has(member.name)) {
    const definition = state.groups.get(member.name);
    if (definition?.ref !== member || (definition.fragments ? definition.fragments[0] : definition).role === 'subscription')
      throw new TypeError('Types referenced but missing from schema({ types }): ' + member.name);
  }
  addRegistry(state, 'abstractResolvers', r.name, first.resolveType);
  return { ...base, kind: Kind.UnionType, members: members.map((member) => member.name) };
}
type OutputAssembly = {
  profile: FeatureProfile;
  groups: ReadonlyMap<string, Definition>;
  registries?: Record<string, Record<string, unknown>>;
  policies: Record<string, any> | undefined;
  scalars: Map<string, any> | undefined;
};
function addRegistry(state: OutputAssembly, registry: string, key: string, value: unknown): void {
  const target = (state.registries ??= {})[registry] ??= {};
  if (Object.hasOwn(target, key)) throw new TypeError('Duplicate coordinate ' + key);
  target[key] = value;
}
function outputMetadata(coordinate: string, field: Field, state: OutputAssembly): void {
  if (field.resolve) {
    const registry = field.mode === 'batch' ? 'batchResolvers' : field.plainResolver === true || field.plainResolver === undefined && field.resolve.length < 4 ? 'plainResolvers' : 'resolvers';
    addRegistry(state, registry, coordinate, field.resolve);
  }
  if (field.subscribe) addRegistry(state, 'subscribeResolvers', coordinate, field.subscribe);
  if (field.fieldPolicies) (state.policies ??= {})[coordinate] = field.fieldPolicies;
}
function outputFields(r: Ref, role: string, fields: Readonly<Record<string, Field | InputField>>, state: OutputAssembly): FieldDefinition[] {
  const result: FieldDefinition[] = [];
  const names = Object.keys(fields);
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    checkName(name);
    const field = fields[name] as Field;
    if (field[fieldTag] !== true || field[ownerTag] !== field) throw new TypeError('Expected an original output field');
    if (field.profile !== state.profile && !sameProfile(field.profile, state.profile)) throw new TypeError('Cannot combine field feature profiles');
    if ((role === 'interface' && field.mode !== 'declaration') ||
        (role === 'subscription' && field.mode !== 'subscription') ||
        ((role === 'object' || role === 'loadable') && field.mode !== 'default' && field.mode !== 'resolve' && field.mode !== 'batch')) throw new TypeError('Invalid field mode');
    if (field.resolve || field.subscribe || field.fieldPolicies)
      outputMetadata(r.name + '.' + name, field, state);
    let args: ReturnType<typeof inputNode>[] | undefined;
    if (field.args) {
      args = [];
      for (const arg of Object.keys(field.args)) args.push(inputNode(arg, field.args[arg], state));
    }
    const directives = field.deprecationReason === undefined ? EMPTY : [{kind: Kind.Directive as typeof Kind.Directive, name: 'deprecated', arguments: [{kind: Kind.Argument as typeof Kind.Argument, name: 'reason', value: {kind: Kind.String as typeof Kind.String,value: field.deprecationReason,block: false}}]}];
    const text = field.description === undefined ? null : description(field.description);
    const leaf = ((field.type as any)[typeLeafTag] ?? field.type) as Ref;
    if (leaf.kind === 'input') throw new TypeError('Invalid output type ' + leaf.name);
    if (leaf.kind !== 'scalar' || !builtins.has(leaf.name)) {
      const definition = state.groups.get(leaf.name);
      if (definition?.ref !== leaf || (definition.fragments ? definition.fragments[0] : definition).role === 'subscription')
        throw new TypeError('Types referenced but missing from schema({ types }): ' + leaf.name);
    }
    result.push({kind: Kind.FieldDefinition,name,description: text,type: (field.type as any)[typeNodeTag] as TypeRef,arguments: args?.length ? args : EMPTY,directives});
  }
  return result;
}
function implementedInterfaces(first: Fragment, fragments: readonly Fragment[] | undefined, state: OutputAssembly): readonly string[] {
  const values = !fragments || fragments.length === 1 ? first.interfaces ?? EMPTY : fragments.flatMap((f) => f.interfaces ?? EMPTY);
  if (!values.length) return EMPTY;
  const interfaces = [...new Set(values.map(getRef))];
  for (const implementation of interfaces) if (implementation.kind !== 'scalar' || !builtins.has(implementation.name)) {
    const definition = state.groups.get(implementation.name);
    if (definition?.ref !== implementation || (definition.fragments ? definition.fragments[0] : definition).role === 'subscription')
      throw new TypeError('Types referenced but missing from schema({ types }): ' + implementation.name);
  }
  return interfaces.map((i) => i.name);
}
function otherDefinition(base: any, r: Ref, fragments: readonly Fragment[], fieldMap: Readonly<Record<string, Field | InputField>>, state: OutputAssembly): TypeDefinition {
  const first = fragments[0], role = first.role;
  if (role === 'scalar') {
    if (fragments.length !== 1) throw new TypeError('Duplicate scalar ' + r.name);
    (state.scalars ??= new Map()).set(r.name, { coerceInput: first.coerceInput, coerceLiteral: first.coerceLiteral, coerceResult: first.coerceResult });
    return { ...base, kind: Kind.ScalarType };
  }
  if (role === 'enum') return enumDefinition(base, r, fragments);
  if (role === 'union') return unionDefinition(base, r, fragments, state);
  if (role === 'input') {
    const oneOf = first.oneOf === true;
    if (fragments.some((f) => !!f.oneOf !== oneOf)) throw new TypeError('Conflicting OneOf definitions');
    const fields = Object.keys(fieldMap).map((name) => {
      const node = inputNode(name, fieldMap[name] as InputField, state);
      if (oneOf && (node.type.kind === Kind.NonNullType || node.defaultValue !== null))
        throw new TypeError('OneOf fields must be nullable without defaults');
      return node;
    });
    return { ...base, kind: Kind.InputObjectType, fields, directives: oneOf ? [{ kind: Kind.Directive, name: 'oneOf', arguments: [] }] : EMPTY };
  }
  const interfaces = fragments.length === 1 && !first.interfaces?.length ? EMPTY : implementedInterfaces(first, fragments, state), fields = outputFields(r, role, fieldMap, state);
  if (role === 'interface') {
    const resolve = fragments.find((f) => f.resolveType)?.resolveType;
    if (resolve) addRegistry(state, 'abstractResolvers', r.name, resolve);
    return { ...base, kind: Kind.InterfaceType, interfaces, fields };
  }
  if (role === 'loadable') {
    const isKey = fragments.find((f) => f.isKey)?.isKey ?? ((value: unknown) => typeof value === 'string' || typeof value === 'number');
    addRegistry(state, 'objectLoaders', r.name, { loader: r.loader, isKey });
  }
  return { ...base, kind: Kind.ObjectType, interfaces, fields };
}
function mergeDefinitions(prior: Definition, added: Definition): Definition {
  const fragments = prior.fragments ? [...prior.fragments] : [prior as Fragment];
  for (const fragment of added.fragments ?? [added as Fragment]) if (!fragments.includes(fragment)) fragments.push(fragment);
  return seal({ ...prior, fragments });
}
function fragmentParts(typeName: string, fragments: readonly Fragment[]): { text: string | undefined; fields: Record<string, Field | InputField> } {
  let text: string | undefined;
  const role = fragments[0].role, fields: Record<string, Field | InputField> = Object.create(null);
  for (const fragment of fragments) {
    if (fragment.role !== role) throw new TypeError('Conflicting definition roles for ' + typeName);
    if (text === undefined && fragment.description !== undefined) text = fragment.description;
    for (const name of Object.keys(fragment.fields ?? EMPTY_FIELDS)) {
      if (Object.hasOwn(fields, name)) throw new TypeError('Duplicate field ' + typeName + '.' + name);
      fields[name] = fragment.fields![name];
    }
  }
  return { text, fields };
}

function compileSchema(profile: FeatureProfile, config: any): any {
  if (ownerTag in config) throw new TypeError('Expected schema configuration, not a finished builder value');
  if (config.description != null && typeof config.description !== 'string')
    throw new TypeError('Description must be a string');
  if (!config.query || !Array.isArray(config.types))
    throw new TypeError('schema requires query and types');
  const groups = new Map<string, Definition>();
  const definitions: Definition[] = [config.query];
  if (config.mutation) definitions.push(config.mutation);
  if (config.subscription) definitions.push(config.subscription);
  definitions.push(...config.types);
  for (const d of definitions) {
    if (!d || d[definitionTag] !== true || d[ownerTag] !== d) throw new TypeError('Expected an original builder definition');
    if (!d.ref || d.ref[refTag] !== true || d.ref[ownerTag] !== d.ref)
      throw new TypeError('Expected a builder ref');
    if (d.profile !== profile && !sameProfile(d.profile, profile)) throw new TypeError('Cannot combine builder feature profiles');
    const prior = groups.get(d.ref.name);
    if (prior && prior.ref !== d.ref) throw new TypeError('Conflicting refs for type ' + d.ref.name);
    groups.set(d.ref.name, prior && prior !== d ? mergeDefinitions(prior, d) : d);
  }
  const rootNames: Partial<Record<OperationKind, string>> = {};
  for (const role of rootRoles) {
    const d = config[role] as Definition | undefined;
    if (d) {
      const actual = (d.fragments ? d.fragments[0] : d).role;
      if (role === 'subscription' ? actual !== 'subscription' : actual !== 'object')
        throw new TypeError('Invalid ' + role + ' root role');
      rootNames[role] = d.ref.name;
    }
  }
  const types: TypeDefinition[] = [];
  const assembly: OutputAssembly = { profile, groups, policies: undefined, scalars: undefined };
  for (const d of groups.values()) {
    const { ref: r, fragments } = d;
    const first = (fragments ? fragments[0] : d) as Fragment, role = first.role;
    let text = first.description, fields = first.fields ?? EMPTY_FIELDS;
    if (fragments && fragments.length !== 1) ({ text, fields } = fragmentParts(r.name, fragments));
    if (role !== 'object') {
      const base = {
        name: r.name,
        description: text === undefined ? null : description(text),
        extension: false,
        directives: EMPTY as readonly any[],
      };
      types.push(otherDefinition(base, r, fragments!, fields, assembly));
      continue;
    }
    const interfaces = (!fragments || fragments.length === 1) && !first.interfaces?.length ? EMPTY : implementedInterfaces(first, fragments, assembly);
    types.push({ kind: Kind.ObjectType, name: r.name, description: text === undefined ? null : description(text), extension: false, interfaces, fields: outputFields(r, role, fields, assembly), directives: EMPTY });
  }
  const ast = {
    types,
    roots: rootNames,
    description: config.description ?? null,
    ...(assembly.policies ? { fieldPolicies: Object.freeze(assembly.policies) } : null),
  };
  const result: any = {
    schema: profileSchemaFromOwnedTypes(ast, profile),
    root: Object.hasOwn(config, 'root') ? config.root : {},
  };
  if (assembly.registries) for (const key of Object.keys(assembly.registries))
    result[key] = Object.freeze(assembly.registries[key]);
  if (assembly.scalars) result.scalars = assembly.scalars;
  return Object.freeze(result);
}
const objectName = ref.bind(null, 'object');
function objectRef(name?: string, loader?: any): Ref | ((name: string) => Ref) {
  return name === undefined ? objectName : ref('object', name, loader);
}

function interfaceName(name: string): Ref { return ref('interface', name); }
function unionName(name: string): Ref { return ref('union', name); }
function enumName(name: string): Ref { return ref('enum', name); }
function inputName(name: string): Ref { return ref('input', name); }
function scalarName(name: string): Ref { return ref('scalar', name); }
function interfaceRef() { return interfaceName; }
function unionRef() { return unionName; }
function enumRef() { return enumName; }
function inputRef() { return inputName; }
function scalarRef() { return scalarName; }
type BuilderTools = {
  profile: FeatureProfile;
  scalars: Record<string, Ref>;
  fields: any;
  declarations: any;
  inputs: any;
  source: any;
};
function checkRecalledFields(name: string, fragments: readonly Fragment[]): void {
    const keys = new Set<string>();
    for (const p of fragments)
      for (const key of Object.keys(p.fields ?? {})) {
        if (keys.has(key)) throw new TypeError('Duplicate field ' + name + '.' + key);
        keys.add(key);
      }
}
function definitionMetadata(fragment: any, config: any): void {
  if (config.types) fragment.types = Object.freeze([...config.types]);
  if (config.values) fragment.values = Object.freeze([...config.values]);
  for (const name of ['resolveType', 'isKey', 'oneOf', 'coerceInput', 'coerceLiteral', 'coerceResult'])
    if (config[name] !== undefined) fragment[name] = config[name];
}
function defineObject(tools: BuilderTools, reference: Ref | Definition, config: any): Definition {
  if (ownerTag in config) throw new TypeError('Expected type configuration, not a finished builder value');
  if (definitionTag in reference) return defineType(tools, 'object', reference, config);
  const r = reference as Ref;
  if (!r || r[refTag] !== true || r[ownerTag] !== r) throw new TypeError('Expected a builder ref');
  if (r.loader) throw new TypeError('Use loadableObject with loader-backed refs');
  if (r.kind !== 'object') throw new TypeError('Definition kind does not match ref');
  const raw = config.fields ? config.fields(tools.fields ??= fieldBuilder('field', tools.scalars, tools.profile)) : undefined;
  return seal({
    [definitionTag]: true as const, ref: r, profile: tools.profile, role: 'object',
    fields: raw ? Object.freeze({ ...raw }) : undefined,
    description: config.description,
    interfaces: config.interfaces ? Object.freeze([...config.interfaces]) : undefined,
  });
}
function defineType(tools: BuilderTools, role: string, reference: Ref | Definition, config: any): Definition {
  if (ownerTag in config) throw new TypeError('Expected type configuration, not a finished builder value');
  const { profile, scalars } = tools;
  const previous = definitionTag in reference ? reference : undefined;
  if (previous && previous[ownerTag] !== previous) throw new TypeError('Expected an original builder definition');
  const r = previous ? previous.ref : reference as Ref;
  if (!r || r[refTag] !== true || r[ownerTag] !== r) throw new TypeError('Expected a builder ref');
  if (previous && previous.profile !== profile && !sameProfile(previous.profile, profile))
    throw new TypeError('Cannot combine builder feature profiles');
  if (previous && (previous.fragments ? previous.fragments[0] : previous).role !== role)
    throw new TypeError('Cannot change definition roles through recall');
  if (role === 'object' && r.loader)
    throw new TypeError('Use loadableObject with loader-backed refs');
  if (role === 'loadable' && !r.loader)
    throw new TypeError('loadableObject requires a loader-backed ref');
  if (role === 'subscription' && r.loader)
    throw new TypeError('Subscription types cannot use loader-backed refs');
  if (role === 'subscription' && config.interfaces?.length)
    throw new TypeError('Subscription types cannot implement interfaces');
  const expected = role === 'loadable' || role === 'subscription' ? 'object' : role;
  if (r.kind !== expected) throw new TypeError('Definition kind does not match ref');
  const raw = config.fields
    ? config.fields(
        role === 'input'
          ? (tools.inputs ??= inputBuilder(scalars))
          : role === 'interface'
            ? (tools.declarations ??= fieldBuilder('declaration', scalars, profile))
            : role === 'subscription'
              ? (tools.source ??= Object.freeze({subscription: makeField.bind(null, 'subscription', profile, undefined)}))
              : (tools.fields ??= fieldBuilder('field', scalars, profile)),
      )
    : undefined;
  const fragment: any = { role, fields: raw ? Object.freeze({ ...raw }) : undefined };
  if (config.description !== undefined) fragment.description = config.description;
  if (config.interfaces) fragment.interfaces = Object.freeze([...config.interfaces]);
  if (role !== 'object') definitionMetadata(fragment, config);
  Object.freeze(fragment);
  const fragments = previous ? [...(previous.fragments ?? [previous as Fragment]), fragment] : [fragment];
  if (previous) checkRecalledFields(r.name, fragments);
  return seal({
    [definitionTag]: true as const,
    ref: r,
    profile,
    fragments: Object.freeze(fragments),
  });
}
const builders = new WeakMap<FeatureProfile, any>();
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings & {
    readonly incrementalDelivery: true;
  };
}): Builder<C, true>;
export function createBuilder<C = unknown>(options?: {
  readonly features?: FeatureSettings & {
    readonly incrementalDelivery?: false;
  };
}): Builder<C, false>;
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings;
}): Builder<C, boolean>;
export function createBuilder(options: BuilderOptions = {}): Builder<unknown, boolean> {
  const profile = resolveFeatures(options.features);
  const existing = builders.get(profile);
  if (existing) return existing;
  const scalars = {
    string: ref('scalar', 'String'),
    id: ref('scalar', 'ID'),
    int: ref('scalar', 'Int'),
    float: ref('scalar', 'Float'),
    boolean: ref('scalar', 'Boolean'),
  };
  const tools: BuilderTools = { profile, scalars, fields: undefined, declarations: undefined, inputs: undefined, source: undefined };

  const object = defineObject.bind(null, tools),
    interfaceType = defineType.bind(null, tools, 'interface'),
    union = defineType.bind(null, tools, 'union'),
    enumType = defineType.bind(null, tools, 'enum'),
    input = defineType.bind(null, tools, 'input'),
    scalar = defineType.bind(null, tools, 'scalar'),
    subscription = defineType.bind(null, tools, 'subscription'),
    loadableObject = defineType.bind(null, tools, 'loadable');
  const t: any = {
    string: scalars.string, id: scalars.id, int: scalars.int, float: scalars.float, boolean: scalars.boolean,
    nonNull, loader: createLoader, arg, schema: compileSchema.bind(null, profile),
    objectRef, interfaceRef, unionRef, enumRef, inputRef, scalarRef,
    object, objectType: object, queryType: object, mutationType: object,
    interface: interfaceType, interfaceType,
    union, unionType: union,
    enum: enumType, enumType,
    input, inputType: input,
    scalar, scalarType: scalar,
    subscription, subscriptionType: subscription,
    loadableObject,
  };
  Object.freeze(t);
  builders.set(profile, t);
  return t;
}
