// @ref LLP 0009#string-enum-mappings
import { Kind, type ScalarType } from '@gqqql/ast';
import { ownsSchema, type Enum, type Schema } from '@gqqql/schema/internal';

interface EnumMapping {
  readonly input: ReadonlyMap<string, string>;
  readonly output: Enum['valueMap'];
}

export type EnumMappings = ReadonlyMap<Enum['valueMap'], EnumMapping>;

const snapshot = Symbol.for('@gqqql/values/v1/enum-values');

/** Public enum names and their resolver strings, indexed by enum type. */
export type EnumValues = ReadonlyMap<string, ReadonlyMap<string, string>>;

/** A reusable mapping compiled for one schema's type definitions. */
export interface CompiledEnumValues {
  readonly [snapshot]: {
    readonly types: Schema['types'];
    readonly mappings: EnumMappings | undefined;
  };
}

/** Checks and snapshots enum mappings for repeated execution against a native schema. */
export function compileEnumValues(schema: Schema, values: EnumValues): CompiledEnumValues {
  if (!ownsSchema(schema)) throw new TypeError('Expected a native schema.');
  return { [snapshot]: { types: schema.types, mappings: compileMaps(schema, values) } };
}

function compileEnum(
  type: Enum | ScalarType,
  members: ReadonlyMap<string, string>,
): EnumMapping | undefined {
  if (type.kind !== Kind.EnumType || type.name.startsWith('__')) {
    throw new TypeError(`Expected an application enum type for "${type.name}".`);
  }
  if (!(members instanceof Map)) throw new TypeError(`Expected a Map for enum "${type.name}".`);

  let input: Map<string, string> | undefined;
  for (const [name, value] of members) {
    if (typeof name !== 'string') {
      throw new TypeError(`Expected a member name for enum "${type.name}".`);
    }
    if (!type.valueMap.has(name)) {
      throw new TypeError(`Unknown enum member "${type.name}.${name}".`);
    }
    if (typeof value !== 'string') {
      throw new TypeError(`Expected a string for enum member "${type.name}.${name}".`);
    }
    if (value !== name) (input ??= new Map()).set(name, value);
  }

  if (!input) return;

  const output = new Map<string, Enum['values'][number]>();
  for (const member of type.values) {
    const name = member.name;
    const value = input.get(name) ?? name;
    const previous = output.get(value);
    if (previous) {
      throw new TypeError(
        `Ambiguous internal value for "${type.name}.${previous.name}" and "${type.name}.${name}".`,
      );
    }
    input.set(name, value);
    output.set(value, member);
  }

  return { input, output };
}

function compileMaps(schema: Schema, values: EnumValues): EnumMappings | undefined {
  if (!(values instanceof Map)) throw new TypeError('enumValues must be a Map.');
  let mappings: Map<Enum['valueMap'], EnumMapping> | undefined;
  for (const [name, members] of values) {
    if (typeof name !== 'string') throw new TypeError('Expected an enum type name.');
    const type = schema.types.get(name);
    if (type?.kind !== Kind.EnumType) throw new TypeError(`Unknown enum type "${name}".`);
    const mapping = compileEnum(type, members);
    if (mapping) (mappings ??= new Map()).set(type.valueMap, mapping);
  }
  return mappings;
}

export function resolveEnumValues(
  schema: Schema,
  values: EnumValues | CompiledEnumValues | undefined,
): EnumMappings | undefined {
  if (values === undefined) return;
  if (values && typeof values === 'object' && snapshot in values) {
    const compiled = values[snapshot];
    if (compiled.types !== schema.types) {
      throw new TypeError('Enum mappings belong to a different schema.');
    }
    return compiled.mappings;
  }
  return compileMaps(schema, values);
}

export function leafEnumMapping(
  type: Enum | ScalarType,
  values: EnumValues | CompiledEnumValues | undefined,
) {
  if (values === undefined) return;
  if (values && typeof values === 'object' && snapshot in values) {
    const compiled = values[snapshot];
    if (compiled.types.get(type.name) !== type) {
      throw new TypeError('Enum mappings belong to a different schema.');
    }
    return type.kind === Kind.EnumType ? compiled.mappings?.get(type.valueMap) : undefined;
  }
  if (!(values instanceof Map)) throw new TypeError('enumValues must be a Map.');
  if (values.has(type.name)) return compileEnum(type, values.get(type.name));
}
