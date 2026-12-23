// @ref LLP 0019#builder-composition-and-native-bundle
import {
  EMPTY,
  Kind,
  type EnumValueDefinition,
  type StringValue,
  type FeatureSettings,
  type InputValueDefinition,
  type OperationKind,
} from '@gqqql/ast';
import { resolveFeatures, type FeatureProfile } from '@gqqql/ast/internal';
import { createLoader } from '@gqqql/execution';
import {
  createNativeInputTemplate,
  createNativeFieldTemplate,
  createNativeType,
  bindNativeField,
  bindNativeInput,
  mergeNativeTypes,
  finishBuilderSchema,
  createNativeTypeRef,
  type NativeInputTemplate,
  type NativeFieldTemplate,
  type NamedType,
  type NativeTypeRef,
} from '@gqqql/schema/internal';
import type { Builder, BuilderOptions } from './types';
const refTag = Symbol.for('@gqqql/builder/v1/ref');
const nonNullTag = Symbol.for('@gqqql/builder/v1/non-null');
const definitionTag = Symbol.for('@gqqql/builder/v1/definition');
const fieldTag = Symbol.for('@gqqql/builder/v1/field');
const inputTag = Symbol.for('@gqqql/builder/v1/input');
const typeLeafTag = Symbol.for('@gqqql/builder/v1/type-leaf');
const ownerTag = Symbol.for('@gqqql/builder/v1/owner');
type Ref = NativeTypeRef & {
  readonly [refTag]: true;
  readonly kind: string;
  readonly name: string;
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
type InputField = NativeInputTemplate & {
  readonly [ownerTag]: unknown;
  readonly [inputTag]: true;
  readonly type: Use;
  readonly [typeLeafTag]: Ref;
  readonly literal?: true;
  readonly deprecationReason?: string;
};
type Field = NativeFieldTemplate & {
  readonly [ownerTag]: unknown;
  readonly [fieldTag]: true;
  readonly mode: string;
  readonly profile: FeatureProfile;
  readonly type: Use;
  readonly [typeLeafTag]: Ref;
  readonly argumentRefs?: readonly Ref[];
  readonly literalDefaults?: readonly InputValueDefinition[];
  readonly fieldPolicies?: any;
  readonly resolve?: any;
  readonly subscribe?: any;
  readonly plainResolver?: boolean;
};
type Fragment = {
  readonly role: string;
  readonly native: NamedType;
  readonly refs: readonly Ref[];
  readonly registries?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly scalars?: readonly [string, unknown];
  readonly isKey?: any;
  readonly literalDefaults?: readonly InputValueDefinition[];
};
type Definition = Partial<Fragment> & {
  readonly [ownerTag]: unknown;
  readonly [definitionTag]: true;
  readonly ref: Ref;
  readonly profile: FeatureProfile;
  readonly fragments?: readonly Fragment[];
};
const emptyOptions = {};
const builtins = new Set(['String', 'ID', 'Int', 'Float', 'Boolean']);
function invalidName(name: string): never {
  throw new TypeError('Invalid schema name: ' + name);
}

function checkName(name: string): void {
  if (
    typeof name !== 'string' ||
    !name.length ||
    (name.charCodeAt(0) === 95 && name.charCodeAt(1) === 95)
  ) {
    invalidName(name);
  }
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (
      code !== 95 &&
      !(code >= 65 && code <= 90) &&
      !(code >= 97 && code <= 122) &&
      (i === 0 || code < 48 || code > 57)
    ) {
      invalidName(name);
    }
  }
}

function seal<T extends object>(record: T): T & { readonly [ownerTag]: T } {
  // NOTE(@kitten): Copies inherit the original anchor and cannot reuse opaque metadata.
  (record as any)[ownerTag] = record;
  return record as T & { readonly [ownerTag]: T };
}

function ref(kind: string, name: string, loader?: any): Ref {
  checkName(name);
  const value: any = { [refTag]: true, kind, name, loader };
  return createNativeTypeRef(value, Kind.NamedType, name, kind as Ref['nativeKind'], ownerTag);
}

function getRef(value: Ref | Definition): Ref {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Expected a builder ref or definition');
  }
  if (definitionTag in value) {
    if (value[ownerTag] !== value) throw new TypeError('Expected an original builder definition');
    return value.ref;
  }
  if (value[refTag] !== true || value[ownerTag] !== value) {
    throw new TypeError('Expected a builder ref');
  }
  return value;
}

function needsDefinition(ref: Ref): boolean {
  return ref.kind !== 'scalar' || !builtins.has(ref.name);
}

function compileUse(target: any, type: Use, required: boolean): void {
  if (!type || typeof type !== 'object') throw new TypeError('Invalid type use');
  // NOTE(@kitten): Brent's linked-chain check detects tuple cycles without a visited set.
  let current: any = type,
    depth = 0,
    anchor: unknown = type,
    power = 1,
    span = 0;
  while (Array.isArray(current)) {
    if (current.length !== 1) throw new TypeError('List types require exactly one item');
    depth++;
    current = current[0];
    if (!current || typeof current !== 'object') throw new TypeError('Invalid type use');
    if (current === anchor) throw new TypeError('List types cannot contain a cycle');
    if (++span === power) {
      anchor = current;
      power *= 2;
      span = 0;
    }
  }

  if (current[ownerTag] !== current || (current[refTag] !== true && current[nonNullTag] !== true)) {
    throw new TypeError('Expected an original builder type expression');
  }

  let nativeType = current.nativeType;
  while (depth--) nativeType = { kind: Kind.ListType, type: nativeType };
  target.nativeType = nativeType;
  target.nativeKind = current.nativeKind;
  target[typeLeafTag] = current[typeLeafTag] ?? current;
  if (required) createNativeTypeRef(target, Kind.NonNullType, target);
}

function nonNull(type: Use): Use {
  const wrapper: any = { [nonNullTag]: true, type };
  compileUse(wrapper, type, true);
  return seal(wrapper);
}

function text(value: string, block: boolean): StringValue {
  if (typeof value !== 'string') throw new TypeError('Expected a string for schema metadata');
  return { kind: Kind.String, value, block };
}

function directive(
  name: 'deprecated' | 'specifiedBy',
  value: string,
): InputValueDefinition['directives'] {
  return [
    {
      kind: Kind.Directive,
      name,
      arguments: [
        {
          kind: Kind.Argument,
          name: name === 'deprecated' ? 'reason' : 'url',
          value: text(value, false),
        },
      ],
    },
  ];
}

function bindInput(name: string, input: InputField, owner?: string): InputValueDefinition {
  if (input.deprecationReason === undefined) return bindNativeInput(name, input);
  if (input.nativeType.kind === Kind.NonNullType && input.nativeDefaultValue === null) {
    throw new TypeError(
      (owner ? owner + '.' + name : 'Argument ' + name) + ': required inputs cannot be deprecated',
    );
  }
  return {
    kind: Kind.InputValueDefinition,
    name,
    type: input.nativeType,
    description: input.nativeDescription,
    defaultValue: input.nativeDefaultValue,
    directives: directive('deprecated', input.deprecationReason),
  };
}

function makeInput(typeOverride: Ref | undefined, options: any = emptyOptions): InputField {
  if (!options) throw new TypeError('Input field requires a type');
  if (ownerTag in options) {
    throw new TypeError('Expected input configuration, not a finished builder value');
  }

  const type = typeOverride ?? options.type;
  if (!type) throw new TypeError('Input field requires a type');

  const result: any = { [inputTag]: true, type };
  const reason = options.deprecationReason;
  if (reason !== undefined) result.deprecationReason = reason;
  const literal = options.defaultLiteral;
  if (literal !== undefined) result.literal = true;
  compileUse(result, type, options.nonNull === true);
  const value = options.default;
  if (value !== undefined) {
    const leaf = result[typeLeafTag] as Ref;
    if (leaf.kind === 'input' || (leaf.kind === 'scalar' && !builtins.has(leaf.name))) {
      throw new TypeError(leaf.name + ': named inputs and custom scalars require defaultLiteral');
    }
  }
  return createNativeInputTemplate(result, result, value, literal, options.description, ownerTag);
}
const arg = makeInput.bind(null, undefined);

function makeField(
  mode: string,
  profile: FeatureProfile,
  typeOverride: Ref | undefined,
  subscribe: unknown,
  options: any = emptyOptions,
): Field {
  if (mode === 'subscription' && typeof subscribe !== 'function') {
    throw new TypeError(
      'Expected a source function as the first argument to f.subscription(subscribe, options)',
    );
  }
  if (!options) throw new TypeError('Field requires a type');
  if (ownerTag in options) {
    throw new TypeError('Expected field configuration, not a finished builder value');
  }

  const type = typeOverride ?? options.type;
  if (!type) throw new TypeError('Field requires a type');

  const resolve = options.resolve,
    plainResolver = options.plainResolver;
  const result: any = {
    [fieldTag]: true,
    profile,
    mode,
    type,
    resolve,
    subscribe,
    plainResolver,
    fieldPolicies: options.fieldPolicies,
  };
  compileUse(result, type, options.nonNull === true);
  const args = options.args;
  let nativeArguments: ReturnType<typeof bindNativeInput>[] | undefined;
  let argumentMap: Map<string, ReturnType<typeof bindNativeInput>> | undefined;
  let literalDefaults: InputValueDefinition[] | undefined;
  if (args) {
    let argumentRefs: Ref[] | undefined;
    for (const name in args) {
      if (Object.hasOwn(args, name)) {
        checkName(name);
        const input = args[name] as InputField;
        if (!input || input[inputTag] !== true || input[ownerTag] !== input) {
          throw new TypeError('Expected an original input field for argument ' + name);
        }

        const native = bindInput(name, input);
        (nativeArguments ??= []).push(native);
        (argumentMap ??= new Map()).set(name, native);
        const leaf = input[typeLeafTag];
        if (needsDefinition(leaf)) (argumentRefs ??= []).push(leaf);
        if (input.literal) (literalDefaults ??= []).push(native);
      }
    }
    if (argumentRefs) result.argumentRefs = argumentRefs;
  }
  if (literalDefaults) result.literalDefaults = literalDefaults;
  return createNativeFieldTemplate(
    result,
    result,
    nativeArguments ?? EMPTY,
    argumentMap,
    options.description,
    options.deprecationReason,
    ownerTag,
  );
}

function fieldBuilder(mode: string, scalars: Record<string, Ref>, profile: FeatureProfile): any {
  const f: any = {
    field: makeField.bind(null, mode, profile, undefined, undefined),
    string: makeField.bind(null, mode, profile, scalars.string, undefined),
    id: makeField.bind(null, mode, profile, scalars.id, undefined),
    int: makeField.bind(null, mode, profile, scalars.int, undefined),
    float: makeField.bind(null, mode, profile, scalars.float, undefined),
    boolean: makeField.bind(null, mode, profile, scalars.boolean, undefined),
  };
  if (mode === 'field') f.batch = makeField.bind(null, 'batch', profile, undefined, undefined);
  return f;
}

function inputBuilder(scalars: Record<string, Ref>): any {
  return {
    field: arg,
    string: makeInput.bind(null, scalars.string),
    id: makeInput.bind(null, scalars.id),
    int: makeInput.bind(null, scalars.int),
    float: makeInput.bind(null, scalars.float),
    boolean: makeInput.bind(null, scalars.boolean),
  };
}

function sameProfile(a: FeatureProfile, b: FeatureProfile) {
  return (
    a.incrementalDelivery === b.incrementalDelivery &&
    a.fragmentArguments === b.fragmentArguments &&
    a.oneOf === b.oneOf
  );
}

function addRegistry(
  registries: Record<string, Record<string, unknown>>,
  registry: string,
  key: string,
  value: unknown,
): void {
  (registries[registry] ??= {})[key] = value;
}

function compileSchema(profile: FeatureProfile, config: any): any {
  if (ownerTag in config) {
    throw new TypeError('Expected schema configuration, not a finished builder value');
  }

  type Group = { ref: Ref; role?: never; fragments: Fragment[]; seen?: Set<Fragment> };
  const groups = new Map<string, Definition | Group>();
  function add(d: Definition) {
    if (!d || d[definitionTag] !== true || d[ownerTag] !== d) {
      throw new TypeError('Expected an original builder definition');
    }
    if (d.profile !== profile && !sameProfile(d.profile, profile)) {
      throw new TypeError('Cannot combine builder feature profiles for ' + d.ref.name);
    }

    const prior = groups.get(d.ref.name);
    if (!prior) {
      groups.set(d.ref.name, d);
      return;
    }
    if (prior === d) return;
    if (prior.ref !== d.ref) throw new TypeError('Conflicting refs for type ' + d.ref.name);

    let group: Group;
    if (definitionTag in prior) {
      if (!prior.fragments && !d.fragments) {
        groups.set(d.ref.name, { ref: prior.ref, fragments: [prior as Fragment, d as Fragment] });
        return;
      }
      group = {
        ref: prior.ref,
        fragments: prior.fragments ? [...prior.fragments] : [prior as Fragment],
      };
      groups.set(d.ref.name, group);
    } else group = prior;

    const seen = (group.seen ??= new Set(group.fragments));
    for (const fragment of d.fragments ?? [d as Fragment]) {
      if (seen.has(fragment)) continue;
      seen.add(fragment);
      group.fragments.push(fragment);
    }
  }
  const { query, mutation, subscription } = config;
  add(query);
  const rootNames: Partial<Record<OperationKind, string>> = { query: query.ref.name };
  if (mutation) {
    add(mutation);
    rootNames.mutation = mutation.ref.name;
  }
  if (subscription) {
    add(subscription);
    rootNames.subscription = subscription.ref.name;
  }
  const definitions = config.types;
  if (!Array.isArray(definitions)) {
    throw new TypeError(
      'schema requires a types tuple. Use types: [] when only roots are declared.',
    );
  }
  for (const type of definitions) add(type);
  const types = new Map<string, NamedType>(),
    registries: Record<string, Record<string, unknown>> = {};
  let policies: Record<string, any> | undefined, scalars: Map<string, unknown> | undefined;
  let literalDefaults: InputValueDefinition[] | undefined;
  for (const d of groups.values()) {
    const fragments = d.fragments;
    const first = (fragments ? fragments[0] : d) as Fragment;
    const count = fragments?.length ?? 1;
    if (count > 1 && (first.role === 'enum' || first.role === 'union' || first.role === 'scalar')) {
      throw new TypeError('Duplicate ' + first.role + ' definition for ' + d.ref.name);
    }

    const native =
      fragments && fragments.length > 1
        ? mergeNativeTypes(
            fragments.length === 2
              ? [first.native, fragments[1].native]
              : fragments.map(fragment => fragment.native),
          )
        : first.native;
    if (count > 1 && first.role === 'input') {
      throw new TypeError('Duplicate input definition for ' + d.ref.name);
    }
    for (let i = 0; i < count; i++) {
      const fragment = fragments ? fragments[i] : first;
      for (const r of fragment.refs) {
        const definition = groups.get(r.name);
        if (
          definition?.ref !== r ||
          (definition.fragments ? definition.fragments[0] : definition).role === 'subscription'
        ) {
          throw new TypeError('Types referenced but missing from schema({ types }): ' + r.name);
        }
      }
      if (fragment.registries) {
        for (const registry of Object.keys(fragment.registries)) {
          if (registry === 'fieldPolicies') {
            Object.assign((policies ??= {}), fragment.registries[registry]);
          } else if (registry === 'abstractResolvers') {
            const target = (registries[registry] ??= {});
            for (const name of Object.keys(fragment.registries[registry])) {
              if (!Object.hasOwn(target, name)) target[name] = fragment.registries[registry][name];
            }
          } else Object.assign((registries[registry] ??= {}), fragment.registries[registry]);
        }
      }
      if (fragment.scalars) (scalars ??= new Map()).set(fragment.scalars[0], fragment.scalars[1]);
      if (fragment.literalDefaults) (literalDefaults ??= []).push(...fragment.literalDefaults);
    }

    if (first.role === 'loadable') {
      const isKey = fragments ? fragments.find(fragment => fragment.isKey)?.isKey : first.isKey;
      addRegistry(registries, 'objectLoaders', d.ref.name, {
        loader: d.ref.loader,
        isKey: isKey || primitiveKey,
      });
    }
    if (builtins.has(native.name)) {
      throw new TypeError(
        'Invalid GraphQL schema: ' + native.name + ': A built-in scalar name is reserved.',
      );
    }
    if (!profile.oneOf && native.kind === Kind.InputObjectType && native.isOneOf) {
      throw new TypeError('The @oneOf directive is disabled.');
    }
    types.set(native.name, native);
  }

  const schema = finishBuilderSchema(
    types,
    rootNames,
    profile,
    config.description ?? null,
    policies,
    literalDefaults,
  );
  const result: any = {
    schema,
    root: Object.hasOwn(config, 'root') ? config.root : {},
  };
  for (const registry of Object.keys(registries)) result[registry] = registries[registry];
  if (scalars) result.scalars = scalars;
  return result;
}
const objectName = ref.bind(null, 'object');
function objectRef(name?: string, loader?: any): Ref | ((name: string) => Ref) {
  if (name === undefined) return objectName;
  if (loader === undefined) {
    throw new TypeError("Use t.objectRef<Model>()('Name') or t.objectRef(name, loader)");
  }
  return ref('object', name, loader);
}

function interfaceName(name: string): Ref {
  return ref('interface', name);
}

function unionName(name: string): Ref {
  return ref('union', name);
}

function enumName(name: string): Ref {
  return ref('enum', name);
}

function inputName(name: string): Ref {
  return ref('input', name);
}

function scalarName(name: string): Ref {
  return ref('scalar', name);
}

function interfaceRef() {
  return interfaceName;
}

function unionRef() {
  return unionName;
}

function enumRef() {
  return enumName;
}

function inputRef() {
  return inputName;
}

function scalarRef() {
  return scalarName;
}
type BuilderTools = {
  profile: FeatureProfile;
  scalars: Record<string, Ref>;
  fields: any;
  declarations: any;
  inputs: any;
  source: any;
};
function primitiveKey(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'number';
}

function checkRecalledFields(name: string, fragments: readonly Fragment[]): void {
  const added = fragments[fragments.length - 1].native;
  if (!('fields' in added)) return;
  for (const field of added.fields) {
    for (let i = 0; i < fragments.length - 1; i++) {
      const prior = fragments[i].native;
      if ('fieldMap' in prior && prior.fieldMap.has(field.name)) {
        throw new TypeError('Duplicate field ' + name + '.' + field.name);
      }
    }
  }
}

function nativeEnum(typeName: string, entries: unknown, description?: string): NamedType {
  if (!Array.isArray(entries) || !entries.length) {
    throw new TypeError('Invalid enum ' + typeName + ': expected a non-empty values tuple');
  }
  const values: EnumValueDefinition[] = [];
  const valueMap = new Map<string, EnumValueDefinition>();
  for (const entry of entries) {
    const name = typeof entry === 'string' ? entry : entry?.name;
    checkName(name);
    if (name === 'true' || name === 'false' || name === 'null' || valueMap.has(name)) {
      throw new TypeError('Invalid enum value ' + name + ' on ' + typeName);
    }
    if (typeof entry !== 'string' && entry.value !== undefined) {
      throw new TypeError('Mapped enum values are unsupported: ' + typeName + '.' + name);
    }

    const description = typeof entry === 'string' ? undefined : entry.description;
    const reason = typeof entry === 'string' ? undefined : entry.deprecationReason;
    const value: EnumValueDefinition = {
      kind: Kind.EnumValueDefinition,
      name,
      description: description === undefined ? null : text(description, true),
      directives: reason === undefined ? EMPTY : directive('deprecated', reason),
    };
    values.push(value);
    valueMap.set(name, value);
  }
  return {
    kind: Kind.EnumType,
    name: typeName,
    extension: false,
    values,
    valueMap,
    description: description === undefined ? null : text(description, true),
    directives: EMPTY,
  };
}

function defineType(
  tools: BuilderTools,
  role: string,
  reference: Ref | Definition,
  config: any,
): Definition {
  if (ownerTag in config) {
    throw new TypeError('Expected type configuration, not a finished builder value');
  }

  const { profile, scalars } = tools;
  const r = getRef(reference);
  const previous = definitionTag in reference ? reference : undefined;
  if (previous && previous.profile !== profile && !sameProfile(previous.profile, profile)) {
    throw new TypeError('Cannot combine builder feature profiles for ' + r.name);
  }
  if (previous && (previous.fragments ? previous.fragments[0] : previous).role !== role) {
    throw new TypeError('Cannot change definition roles through recall for ' + r.name);
  }
  if (previous && (role === 'input' || role === 'enum' || role === 'scalar' || role === 'union')) {
    throw new TypeError(
      'Cannot recall ' + role + ' ' + r.name + '. Pass the original ref and define it once.',
    );
  }

  const interfaces = config.interfaces;
  if (role === 'subscription' && interfaces?.length) {
    throw new TypeError('Subscription types cannot implement interfaces');
  }

  let refs: Set<Ref> | undefined;
  let names: readonly string[] = EMPTY;
  if (role === 'union' || interfaces) {
    const values = role === 'union' ? (config.types ?? EMPTY) : interfaces;
    const memberNames = role === 'union' ? new Set<string>() : undefined;
    for (const value of values) {
      const member = getRef(value);
      if (memberNames?.has(member.name)) {
        throw new TypeError('Duplicate union member ' + member.name + ' in ' + r.name);
      }
      memberNames?.add(member.name);
      (refs ??= new Set()).add(member);
    }
    if (refs) names = Array.from(refs, value => value.name);
  }
  const kind =
    role === 'input'
      ? Kind.InputObjectType
      : role === 'interface'
        ? Kind.InterfaceType
        : role === 'union'
          ? Kind.UnionType
          : role === 'enum'
            ? Kind.EnumType
            : role === 'scalar'
              ? Kind.ScalarType
              : Kind.ObjectType;
  const oneOf = config.oneOf;
  if (role === 'input' && oneOf !== undefined && typeof oneOf !== 'boolean') {
    throw new TypeError('Conflicting OneOf definitions');
  }

  const fields = config.fields;
  const raw = fields
    ? fields(
        role === 'input'
          ? (tools.inputs ??= inputBuilder(scalars))
          : role === 'interface'
            ? (tools.declarations ??= fieldBuilder('declaration', scalars, profile))
            : role === 'subscription'
              ? (tools.source ??= {
                  subscription: makeField.bind(null, 'subscription', profile, undefined),
                })
              : (tools.fields ??= fieldBuilder('field', scalars, profile)),
      )
    : undefined;
  type NativeMember = ReturnType<typeof bindNativeField> | ReturnType<typeof bindNativeInput>;
  const nativeFields: NativeMember[] | undefined = raw ? [] : undefined;
  const fieldMap = raw ? new Map<string, NativeMember>() : undefined;
  let registries: Record<string, Record<string, unknown>> | undefined;
  let literalDefaults: InputValueDefinition[] | undefined;
  if (raw) {
    for (const name in raw) {
      if (!Object.hasOwn(raw, name)) continue;
      checkName(name);
      const field = raw[name];
      if (role === 'input') {
        if (!field || field[inputTag] !== true || field[ownerTag] !== field) {
          throw new TypeError('Expected an original input field for ' + r.name + '.' + name);
        }

        const leaf = field[typeLeafTag];
        if (needsDefinition(leaf)) (refs ??= new Set()).add(leaf);
        const native = bindInput(name, field, r.name);
        if (
          oneOf === true &&
          (native.type.kind === Kind.NonNullType || native.defaultValue !== null)
        ) {
          throw new TypeError(
            'OneOf fields must be nullable without defaults: ' + r.name + '.' + name,
          );
        }
        nativeFields!.push(native);
        fieldMap!.set(name, native);
        if (field.literal) (literalDefaults ??= []).push(native);
        continue;
      }
      const output = field as Field;
      if (!output || output[fieldTag] !== true || output[ownerTag] !== output) {
        throw new TypeError('Expected an original output field for ' + r.name + '.' + name);
      }
      if (output.profile !== profile && !sameProfile(output.profile, profile)) {
        throw new TypeError('Cannot combine field feature profiles at ' + r.name + '.' + name);
      }

      const leaf = output[typeLeafTag];
      if (needsDefinition(leaf)) (refs ??= new Set()).add(leaf);
      if (output.argumentRefs) for (const ref of output.argumentRefs) (refs ??= new Set()).add(ref);
      if (output.literalDefaults) (literalDefaults ??= []).push(...output.literalDefaults);
      const native = bindNativeField(name, output);
      nativeFields!.push(native);
      fieldMap!.set(name, native);
      if (output.resolve || output.subscribe || output.fieldPolicies) {
        const coordinate = r.name + '.' + name;
        registries ??= {};
        if (output.resolve) {
          addRegistry(
            registries,
            output.mode === 'batch'
              ? 'batchResolvers'
              : output.plainResolver === true ||
                  (output.plainResolver === undefined && output.resolve.length < 4)
                ? 'plainResolvers'
                : 'resolvers',
            coordinate,
            output.resolve,
          );
        }
        if (output.subscribe) {
          addRegistry(registries, 'subscribeResolvers', coordinate, output.subscribe);
        }
        if (output.fieldPolicies) {
          addRegistry(registries, 'fieldPolicies', coordinate, output.fieldPolicies);
        }
      }
    }
  }
  if (role === 'interface' || role === 'union') {
    const resolveType = config.resolveType;
    if (resolveType) addRegistry((registries ??= {}), 'abstractResolvers', r.name, resolveType);
  }
  const url = role === 'scalar' ? config.specifiedByURL : undefined;
  const description = config.description;
  const native: NamedType =
    role === 'enum'
      ? nativeEnum(r.name, config.values, description)
      : url === undefined
        ? createNativeType(
            kind,
            r.name,
            description,
            names,
            nativeFields ?? EMPTY,
            oneOf === true,
            fieldMap,
          )
        : {
            kind: Kind.ScalarType,
            name: r.name,
            extension: false,
            directives: directive('specifiedBy', url),
            description: description === undefined ? null : text(description, true),
          };
  const dependencies = refs ? [...refs] : EMPTY;
  const hooks: Fragment['scalars'] = role === 'scalar' ? [r.name, config] : undefined;
  const isKey = role === 'loadable' ? config.isKey : undefined;
  if (!previous) {
    return seal({
      role,
      native,
      refs: dependencies,
      registries,
      literalDefaults,
      scalars: hooks,
      isKey,
      [definitionTag]: true as const,
      ref: r,
      profile,
    });
  }

  const fragment: Fragment = {
    role,
    native,
    refs: dependencies,
    registries,
    literalDefaults,
    isKey,
  };
  const fragments = [...(previous.fragments ?? [previous as Fragment]), fragment];
  checkRecalledFields(r.name, fragments);
  return seal({ [definitionTag]: true as const, ref: r, profile, fragments });
}
const builders = new WeakMap<FeatureProfile, any>();
/** Creates a typed schema builder for a context and feature profile. */
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings & {
    readonly incrementalDelivery: true;
  };
}): Readonly<Builder<C, true>>;
export function createBuilder<C = unknown>(options?: {
  readonly features?: FeatureSettings & {
    readonly incrementalDelivery?: false;
  };
}): Readonly<Builder<C, false>>;
export function createBuilder<C = unknown>(options: BuilderOptions): Readonly<Builder<C, boolean>>;
export function createBuilder(
  options: BuilderOptions = {},
): Readonly<Builder<unknown, boolean> | Builder<unknown, true> | Builder<unknown, false>> {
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
  const tools: BuilderTools = {
    profile,
    scalars,
    fields: undefined,
    declarations: undefined,
    inputs: undefined,
    source: undefined,
  };

  const object = defineType.bind(null, tools, 'object'),
    interfaceType = defineType.bind(null, tools, 'interface'),
    union = defineType.bind(null, tools, 'union'),
    enumType = defineType.bind(null, tools, 'enum'),
    input = defineType.bind(null, tools, 'input'),
    scalar = defineType.bind(null, tools, 'scalar'),
    subscription = defineType.bind(null, tools, 'subscription'),
    loadableObject = defineType.bind(null, tools, 'loadable');
  const t: any = {
    string: scalars.string,
    id: scalars.id,
    int: scalars.int,
    float: scalars.float,
    boolean: scalars.boolean,
    nonNull,
    loader: createLoader,
    arg,
    schema: compileSchema.bind(null, profile),
    objectRef,
    interfaceRef,
    unionRef,
    enumRef,
    inputRef,
    scalarRef,
    object,
    objectType: object,
    queryType: object,
    mutationType: object,
    interface: interfaceType,
    interfaceType,
    union,
    unionType: union,
    enum: enumType,
    enumType,
    input,
    inputType: input,
    scalar,
    scalarType: scalar,
    subscription,
    subscriptionType: subscription,
    loadableObject,
  };
  builders.set(profile, t);
  return t;
}
