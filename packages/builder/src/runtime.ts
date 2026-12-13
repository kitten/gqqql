// @ref LLP 0019#builder-composition-and-native-bundle
import {
  Kind,
  resolveFeatures,
  type ConstValue,
  type FeatureProfile,
  type TypeRef,
  type Value,
} from '@gqqql/ast';
import { createLoader } from '@gqqql/execution';
import {
  profileSchemaFromConfig,
  type SchemaConfig,
  type TypeDefinition,
} from '@gqqql/schema/internal';
import type { BuilderOptions } from './types';
const refTag = Symbol.for('@gqqql/builder/v1/ref');
const nonNullTag = Symbol.for('@gqqql/builder/v1/non-null');
const definitionTag = Symbol.for('@gqqql/builder/v1/definition');
const fieldTag = Symbol.for('@gqqql/builder/v1/field');
const inputTag = Symbol.for('@gqqql/builder/v1/input');
const namePattern = /^[_A-Za-z][_0-9A-Za-z]*$/;
type Ref = {
  readonly [refTag]: true;
  readonly kind: string;
  readonly name: string;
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
  readonly [inputTag]: true;
  readonly type: Use;
  readonly description?: string;
  readonly default?: unknown;
  readonly defaultLiteral?: ConstValue;
};
type Field = {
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
type Definition = {
  readonly [definitionTag]: true;
  readonly ref: Ref;
  readonly profile: FeatureProfile;
  readonly fragments: readonly Fragment[];
};
const builtins = new Set(['String', 'ID', 'Int', 'Float', 'Boolean']);
function checkName(name: string): void {
  if (typeof name !== 'string' || !namePattern.test(name) || name.startsWith('__'))
    throw new TypeError('Invalid schema name: ' + name);
}
function ref(kind: string, name: string, loader?: any): Ref {
  checkName(name);
  return Object.freeze({ [refTag]: true as const, kind, name, ...(loader ? { loader } : null) });
}
function getRef(value: Ref | Definition): Ref {
  const r = definitionTag in value ? value.ref : value;
  if (!r || r[refTag] !== true) throw new TypeError('Expected a builder ref');
  return r;
}
function nonNull(type: Use): Use {
  if (nonNullTag in type) throw new TypeError('Type is already non-null');
  return Object.freeze({ [nonNullTag]: true as const, type });
}
function normalize(options: any): Use {
  if (typeof options.nonNull !== 'undefined' && typeof options.nonNull !== 'boolean')
    throw new TypeError('nonNull must be boolean');
  return options.nonNull ? nonNull(options.type) : options.type;
}
function typeNode(use: Use, direction: 'input' | 'output', referenced: Ref[]): TypeRef {
  if (!use || typeof use !== 'object') throw new TypeError('Invalid type use');
  if (Array.isArray(use)) {
    if (use.length !== 1) throw new TypeError('List types require exactly one item');
    return { kind: Kind.ListType, type: typeNode(use[0], direction, referenced) };
  }
  if (nonNullTag in use) {
    const type = typeNode(use.type, direction, referenced);
    if (type.kind === Kind.NonNullType) throw new TypeError('Type is already non-null');
    return { kind: Kind.NonNullType, type };
  }
  const r = use as Ref;
  if (r[refTag] !== true) throw new TypeError('Expected a builder ref');
  if (
    (direction === 'input' && !['scalar', 'enum', 'input'].includes(r.kind)) ||
    (direction === 'output' && r.kind === 'input')
  )
    throw new TypeError('Invalid ' + direction + ' type ' + r.name);
  referenced.push(r);
  return { kind: Kind.NamedType, name: r.name };
}
function description(value: string | undefined) {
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
function checkConstant(value: Value): void {
  if (value.kind === Kind.Variable) throw new TypeError('defaultLiteral must be a constant');
  if (value.kind === Kind.List) for (const v of value.items) checkConstant(v);
  if (value.kind === Kind.Object) for (const f of value.fields) checkConstant(f.value);
}
function inputNode(name: string, f: InputField, refs: Ref[]) {
  checkName(name);
  if (!f || f[inputTag] !== true) throw new TypeError('Expected an input field');
  if (f.default !== undefined && f.defaultLiteral !== undefined)
    throw new TypeError('Choose default or defaultLiteral');
  const value = f.defaultLiteral ?? (f.default !== undefined ? constant(f.default, f.type) : null);
  if (value) checkConstant(value);
  if (nonNullTag in f.type && value?.kind === Kind.Null)
    throw new TypeError('Non-null default cannot be null');
  return {
    kind: Kind.InputValueDefinition as typeof Kind.InputValueDefinition,
    name,
    type: typeNode(f.type, 'input', refs),
    description: description(f.description),
    defaultValue: value,
    directives: [],
  };
}
function makeInput(options: any): InputField {
  if (!options || !options.type) throw new TypeError('Input field requires a type');
  return Object.freeze({ ...options, [inputTag]: true, type: normalize(options) });
}
function makeField(mode: string, options: any, profile: FeatureProfile): Field {
  if (!options || !options.type) throw new TypeError('Field requires a type');
  if (
    mode === 'declaration' &&
    (options.resolve || options.subscribe || options.batch || options.plainResolver !== undefined)
  )
    throw new TypeError('Interface fields are declaration-only');
  if (
    mode === 'subscription' &&
    (typeof options.subscribe !== 'function' || typeof options.resolve !== 'function')
  )
    throw new TypeError('Subscriptions require subscribe and resolve');
  if ((mode === 'batch' || options.resolve !== undefined) && typeof options.resolve !== 'function')
    throw new TypeError('Resolver must be a function');
  return Object.freeze({
    ...options,
    [fieldTag]: true,
    profile,
    mode: mode === 'field' ? (options.resolve ? 'resolve' : 'default') : mode,
    type: normalize(options),
    ...(options.args ? { args: Object.freeze({ ...options.args }) } : null),
  });
}
function fieldBuilder(mode: string, scalars: Record<string, Ref>, profile: FeatureProfile): any {
  const field = (options: any) => makeField(mode, options, profile);
  const f: any = { field };
  for (const [key, type] of Object.entries(scalars))
    f[key] = (options: any = {}) => field({ ...options, type });
  if (mode === 'field') f.batch = (options: any) => makeField('batch', options, profile);
  return Object.freeze(f);
}
function inputBuilder(scalars: Record<string, Ref>): any {
  const f: any = { field: makeInput };
  for (const [key, type] of Object.entries(scalars))
    f[key] = (options: any = {}) => makeInput({ ...options, type });
  return Object.freeze(f);
}
function sameProfile(a: FeatureProfile, b: FeatureProfile) {
  return (
    a.incrementalDelivery === b.incrementalDelivery &&
    a.fragmentArguments === b.fragmentArguments &&
    a.oneOf === b.oneOf
  );
}
const builders = new WeakMap<FeatureProfile, any>();
export function makeBuilder(options: BuilderOptions = {}): any {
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
  const fields = fieldBuilder('field', scalars, profile),
    declarations = fieldBuilder('declaration', scalars, profile),
    inputs = inputBuilder(scalars);
  const source = Object.freeze({
    subscription: (options: any) => makeField('subscription', options, profile),
  });
  function define(role: string, reference: Ref | Definition, config: any): Definition {
    const r = getRef(reference),
      previous = definitionTag in reference ? reference : undefined;
    if (previous && !sameProfile(previous.profile, profile))
      throw new TypeError('Cannot combine builder feature profiles');
    if (role === 'object' && r.loader)
      throw new TypeError('Use loadableObject with loader-backed refs');
    if (role === 'loadable' && !r.loader)
      throw new TypeError('loadableObject requires a loader-backed ref');
    const expected = role === 'loadable' || role === 'subscription' ? 'object' : role;
    if (r.kind !== expected) throw new TypeError('Definition kind does not match ref');
    const raw = config.fields
      ? config.fields(
          role === 'input'
            ? inputs
            : role === 'interface'
              ? declarations
              : role === 'subscription'
                ? source
                : fields,
        )
      : undefined;
    const fragment = Object.freeze({
      ...config,
      role,
      ...(raw ? { fields: Object.freeze({ ...raw }) } : null),
      ...(config.interfaces ? { interfaces: Object.freeze([...config.interfaces]) } : null),
      ...(config.types ? { types: Object.freeze([...config.types]) } : null),
      ...(config.values ? { values: Object.freeze([...config.values]) } : null),
    });
    const fragments = previous ? [...previous.fragments, fragment] : [fragment];
    const keys = new Set<string>();
    for (const p of fragments)
      for (const key of Object.keys(p.fields ?? {})) {
        if (keys.has(key)) throw new TypeError('Duplicate field ' + r.name + '.' + key);
        keys.add(key);
      }
    return Object.freeze({
      [definitionTag]: true as const,
      ref: r,
      profile,
      fragments: Object.freeze(fragments),
    });
  }
  function schema(config: any): any {
    if (!config.query || !Array.isArray(config.types))
      throw new TypeError('schema requires query and types');
    const roots = {
      query: config.query,
      mutation: config.mutation,
      subscription: config.subscription,
    };
    const groups = new Map<Ref, Fragment[]>(),
      byName = new Map<string, Ref>();
    for (const d of [...Object.values(roots).filter(Boolean), ...config.types] as Definition[]) {
      if (!d || d[definitionTag] !== true) throw new TypeError('Expected a builder definition');
      if (!sameProfile(d.profile, profile))
        throw new TypeError('Cannot combine builder feature profiles');
      const prior = byName.get(d.ref.name);
      if (prior && prior !== d.ref) throw new TypeError('Conflicting refs for type ' + d.ref.name);
      byName.set(d.ref.name, d.ref);
      let list = groups.get(d.ref);
      if (!list) groups.set(d.ref, (list = []));
      for (const fragment of d.fragments) if (!list.includes(fragment)) list.push(fragment);
    }
    for (const [role, d] of Object.entries(roots))
      if (d) {
        const actual = (d as Definition).fragments[0].role;
        if (role === 'subscription' ? actual !== 'subscription' : actual !== 'object')
          throw new TypeError('Invalid ' + role + ' root role');
      }
    const refs: Ref[] = [],
      types: TypeDefinition[] = [],
      registries: any = {
        plainResolvers: {},
        resolvers: {},
        batchResolvers: {},
        abstractResolvers: {},
        subscribeResolvers: {},
        objectLoaders: {},
      },
      hooks = new Map(),
      policies: any = {};
    const add = (registry: string, key: string, value: any) => {
      if (Object.hasOwn(registries[registry], key))
        throw new TypeError('Duplicate coordinate ' + key);
      registries[registry][key] = value;
    };
    for (const [r, fragments] of groups) {
      const first = fragments[0],
        role = first.role;
      if (fragments.some((f) => f.role !== role))
        throw new TypeError('Conflicting definition roles for ' + r.name);
      const base = {
        name: r.name,
        description: description(fragments.find((f) => f.description !== undefined)?.description),
        extension: false,
        directives: [] as any[],
      };
      if (role === 'scalar') {
        if (fragments.length !== 1) throw new TypeError('Duplicate scalar ' + r.name);
        hooks.set(r.name, {
          coerceInput: first.coerceInput,
          coerceLiteral: first.coerceLiteral,
          coerceResult: first.coerceResult,
        });
        types.push({ ...base, kind: Kind.ScalarType });
        continue;
      }
      if (role === 'enum') {
        if (fragments.length !== 1 || !first.values?.length)
          throw new TypeError('Invalid enum ' + r.name);
        const seen = new Set();
        types.push({
          ...base,
          kind: Kind.EnumType,
          values: first.values.map((name) => {
            checkName(name);
            if (['true', 'false', 'null'].includes(name) || seen.has(name))
              throw new TypeError('Invalid enum value ' + name);
            seen.add(name);
            return { kind: Kind.EnumValueDefinition, name, description: null, directives: [] };
          }),
        });
        continue;
      }
      if (role === 'union') {
        if (fragments.length !== 1) throw new TypeError('Duplicate union ' + r.name);
        const members = (first.types ?? []).map(getRef);
        refs.push(...members);
        add('abstractResolvers', r.name, first.resolveType);
        types.push({ ...base, kind: Kind.UnionType, members: members.map((m) => m.name) });
        continue;
      }
      const entries = new Map<string, Field | InputField>();
      for (const f of fragments)
        for (const [name, field] of Object.entries(f.fields ?? {})) {
          if (entries.has(name)) throw new TypeError('Duplicate field ' + r.name + '.' + name);
          entries.set(name, field);
        }
      if (role === 'input') {
        const oneOf = first.oneOf === true;
        if (fragments.some((f) => !!f.oneOf !== oneOf))
          throw new TypeError('Conflicting OneOf definitions');
        const fields = [...entries].map(([name, field]) => {
          const node = inputNode(name, field as InputField, refs);
          if (oneOf && (node.type.kind === Kind.NonNullType || node.defaultValue !== null))
            throw new TypeError('OneOf fields must be nullable without defaults');
          return node;
        });
        types.push({
          ...base,
          kind: Kind.InputObjectType,
          fields,
          directives: oneOf ? [{ kind: Kind.Directive, name: 'oneOf', arguments: [] }] : [],
        });
        continue;
      }
      const interfaces = [...new Set(fragments.flatMap((f) => (f.interfaces ?? []).map(getRef)))];
      refs.push(...interfaces);
      const fields = [...entries].map(([name, value]) => {
        checkName(name);
        const field = value as Field;
        if (field[fieldTag] !== true) throw new TypeError('Expected an output field');
        if (!sameProfile(field.profile, profile))
          throw new TypeError('Cannot combine field feature profiles');
        const coordinate = r.name + '.' + name;
        if (
          (role === 'interface' && field.mode !== 'declaration') ||
          (role === 'subscription' && field.mode !== 'subscription') ||
          ((role === 'object' || role === 'loadable') &&
            !['default', 'resolve', 'batch'].includes(field.mode))
        )
          throw new TypeError('Invalid field mode');
        if (field.resolve) {
          const registry =
            field.mode === 'batch'
              ? 'batchResolvers'
              : field.plainResolver === true ||
                  (field.plainResolver === undefined && field.resolve.length < 4)
                ? 'plainResolvers'
                : 'resolvers';
          add(registry, coordinate, field.resolve);
        }
        if (field.subscribe) add('subscribeResolvers', coordinate, field.subscribe);
        if (field.fieldPolicies) policies[coordinate] = field.fieldPolicies;
        const directives =
          field.deprecationReason === undefined
            ? []
            : [
                {
                  kind: Kind.Directive as typeof Kind.Directive,
                  name: 'deprecated',
                  arguments: [
                    {
                      kind: Kind.Argument as typeof Kind.Argument,
                      name: 'reason',
                      value: {
                        kind: Kind.String as typeof Kind.String,
                        value: field.deprecationReason,
                        block: false,
                      },
                    },
                  ],
                },
              ];
        return {
          kind: Kind.FieldDefinition as typeof Kind.FieldDefinition,
          name,
          description: description(field.description),
          type: typeNode(field.type, 'output', refs),
          arguments: Object.entries(field.args ?? {}).map(([arg, entry]) =>
            inputNode(arg, entry, refs),
          ),
          directives,
        };
      });
      if (role === 'interface') {
        const resolve = fragments.find((f) => f.resolveType)?.resolveType;
        if (resolve) add('abstractResolvers', r.name, resolve);
        types.push({
          ...base,
          kind: Kind.InterfaceType,
          interfaces: interfaces.map((i) => i.name),
          fields,
        });
      } else {
        if (role === 'loadable') {
          const classifier =
            fragments.find((f) => f.isKey)?.isKey ??
            ((value: unknown) => typeof value === 'string' || typeof value === 'number');
          add('objectLoaders', r.name, { loader: r.loader, isKey: classifier });
        }
        types.push({
          ...base,
          kind: Kind.ObjectType,
          interfaces: interfaces.map((i) => i.name),
          fields,
        });
      }
    }
    for (const r of refs) {
      if (r.kind === 'scalar' && builtins.has(r.name)) continue;
      if (byName.get(r.name) !== r)
        throw new TypeError('Types referenced but missing from schema({ types }): ' + r.name);
    }
    const ast: SchemaConfig = {
      types,
      roots: Object.fromEntries(
        Object.entries(roots)
          .filter(([, d]) => !!d)
          .map(([role, d]) => [role, (d as Definition).ref.name]),
      ),
      description: config.description ?? null,
      ...(Object.keys(policies).length ? { fieldPolicies: Object.freeze(policies) } : null),
    };
    const result: any = {
      schema: profileSchemaFromConfig(ast, profile),
      root: Object.hasOwn(config, 'root') ? config.root : {},
    };
    for (const [key, registry] of Object.entries(registries))
      if (Object.keys(registry as object).length) result[key] = Object.freeze(registry);
    if (hooks.size) result.scalars = hooks;
    return Object.freeze(result);
  }
  const t: any = { ...scalars, nonNull, loader: createLoader, arg: makeInput, schema };
  for (const kind of ['object', 'interface', 'union', 'enum', 'input', 'scalar']) {
    t[kind + 'Ref'] =
      kind === 'object'
        ? (name?: string, loader?: any) =>
            name === undefined ? (n: string) => ref(kind, n) : ref(kind, name, loader)
        : () => (name: string) => ref(kind, name);
    t[kind] = (reference: Ref | Definition, config: any) => define(kind, reference, config);
    t[kind + 'Type'] = t[kind];
  }
  t.queryType = t.object;
  t.mutationType = t.object;
  t.subscription = (r: Ref | Definition, c: any) => define('subscription', r, c);
  t.subscriptionType = t.subscription;
  t.loadableObject = (r: Ref | Definition, c: any) => define('loadable', r, c);
  Object.freeze(t);
  builders.set(profile, t);
  return t;
}
