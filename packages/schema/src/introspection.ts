// @ref LLP 0007#scope
import {
  Kind,
  type Directive as AppliedDirective,
  type EnumValueDefinition,
  type FieldDefinition,
  type InputValueDefinition,
  type TypeRef,
} from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { defaultDeprecationReason, scalarNames } from './builtins';
import { hasDirective } from './validation-values';
import { schemaProfile } from './definitions';
import type {
  IntrospectionDirective,
  IntrospectionField,
  IntrospectionInput,
  IntrospectionNamedType,
  IntrospectionResult,
  IntrospectionTypeRef,
} from './from-introspection';
import { possibleTypes, unwrapType, type Directive, type NamedType, type Schema } from './model';

export type IntrospectionValue =
  | string
  | boolean
  | null
  | IntrospectionObject
  | readonly IntrospectionValue[];
export interface IntrospectionObject {
  readonly typeName: string;
  read(field: string, includeDeprecated?: boolean): IntrospectionValue | undefined;
}
type TypeKind = IntrospectionNamedType['kind'];
const typeKinds: Record<NamedType['kind'], TypeKind> = {
  [Kind.ScalarType]: 'SCALAR',
  [Kind.ObjectType]: 'OBJECT',
  [Kind.InterfaceType]: 'INTERFACE',
  [Kind.UnionType]: 'UNION',
  [Kind.EnumType]: 'ENUM',
  [Kind.InputObjectType]: 'INPUT_OBJECT',
};
type Described = { readonly name: string; readonly description: { readonly value: string } | null };
type Deprecatable = { readonly directives: readonly AppliedDirective[] };

function stringArgument(
  { directives }: Deprecatable,
  directive: string,
  name: string,
  fallback: string | null = null,
): string | null {
  for (let i = 0; i < directives.length; i++) {
    const application = directives[i];
    if (application.name !== directive) continue;
    const args = application.arguments;
    for (let j = 0; j < args.length; j++) {
      const arg = args[j];
      if (arg.name === name) return arg.value.kind === Kind.String ? arg.value.value : fallback;
    }
    return fallback;
  }
  return null;
}

const defaultText = (node: InputValueDefinition) =>
  node.defaultValue === null ? null : print(node.defaultValue);
const isOneOf = (record: NamedType) =>
  record.kind === Kind.InputObjectType ? record.isOneOf : null;
const composite = (record: NamedType) =>
  record.kind === Kind.ObjectType || record.kind === Kind.InterfaceType;
const interfaces = (record: NamedType) => (composite(record) ? record.interfaces : null);
const wrappingKind = (ref: TypeRef) => (ref.kind === Kind.ListType ? 'LIST' : 'NON_NULL');

function enums<T>(
  record: NamedType,
  include: boolean | undefined,
  project: (item: EnumValueDefinition) => T,
) {
  return record.kind === Kind.EnumType ? visible(record.values, include, project) : null;
}

function inputs<T>(
  record: NamedType,
  include: boolean | undefined,
  project: (item: InputValueDefinition) => T,
) {
  return record.kind === Kind.InputObjectType ? visible(record.fields, include, project) : null;
}

function specifiedByURL(record: NamedType) {
  return record.kind === Kind.ScalarType && !scalarNames.has(record.name)
    ? stringArgument(record, 'specifiedBy', 'url')
    : null;
}

function visible<T extends Deprecatable, U>(
  items: Iterable<T>,
  includeDeprecated: boolean | undefined,
  project: (item: T) => U,
): U[] {
  const result: U[] = [];
  for (const item of items) {
    if (includeDeprecated || !hasDirective(item, 'deprecated')) result.push(project(item));
  }
  return result;
}

const availableTypes = new WeakMap<Schema, ReadonlySet<string>>();

function mentionedScalars(schema: Schema): ReadonlySet<string> {
  const cached = availableTypes.get(schema);
  if (cached) return cached;

  const names = new Set<string>();
  const record = (ref: TypeRef) => {
    const name = unwrapType(ref);
    if (scalarNames.has(name)) names.add(name);
  };
  const recordInputs = (inputs: readonly InputValueDefinition[]) => {
    for (const entry of inputs) record(entry.type);
  };
  for (const type of schema.types.values()) {
    if (names.size === scalarNames.size) break;
    if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      for (const field of type.fields) {
        record(field.type);
        recordInputs(field.arguments);
      }
    } else if (type.kind === Kind.InputObjectType) {
      recordInputs(type.fields);
    }
  }

  for (const directive of schema.directives.values()) {
    if (names.size === scalarNames.size) break;
    recordInputs(directive.arguments);
  }

  availableTypes.set(schema, names);
  return names;
}

export function visibleType(schema: Schema, type: NamedType | undefined): type is NamedType {
  return !!type && (!scalarNames.has(type.name) || mentionedScalars(schema).has(type.name));
}

export function introspectType(schema: Schema, name: string): IntrospectionObject | null {
  const type = schema.types.get(name);
  return visibleType(schema, type) ? context(schema).type(type) : null;
}

/** Options for including descriptions, deprecations and other introspection details. */
export interface IntrospectionOptions {
  readonly descriptions?: boolean;
  readonly specifiedByUrl?: boolean;
  readonly directiveIsRepeatable?: boolean;
  readonly schemaDescription?: boolean;
  readonly inputValueDeprecation?: boolean;
  readonly oneOf?: boolean;
  readonly directiveDeprecation?: boolean;
}

function defaultReason(schema: Schema) {
  const value = schema.directives.get('deprecated')?.argumentMap.get('reason')?.defaultValue;
  return value?.kind === Kind.String ? value.value : defaultDeprecationReason;
}

function named<T>(schema: Schema, name: string | undefined, project: (record: NamedType) => T) {
  const record = schema.types.get(name ?? '');
  return record ? project(record) : null;
}

function types<T>(schema: Schema, project: (record: NamedType) => T) {
  const mentioned = mentionedScalars(schema);
  const result: T[] = [];
  for (const record of schema.types.values()) {
    if (!scalarNames.has(record.name) || mentioned.has(record.name)) result.push(project(record));
  }
  return result;
}

function possible(schema: Schema, record: NamedType) {
  return record.kind === Kind.InterfaceType || record.kind === Kind.UnionType
    ? possibleTypes(schema, record.name)
    : null;
}

const nameOnly = (record: NamedType) => ({ name: record.name });
const typeRef = (record: NamedType) => ({
  kind: typeKinds[record.kind],
  name: record.name,
  ofType: null,
});

type Output<T> = { -readonly [K in keyof T]: T[K] };

export function materializeIntrospection(
  schema: Schema,
  options: IntrospectionOptions = {},
): IntrospectionResult {
  const descriptions = options.descriptions !== false;
  const includeInputs = options.inputValueDeprecation !== false;
  const directives = options.directiveDeprecation !== false;
  const oneOf = schemaProfile(schema)?.oneOf !== false && options.oneOf !== false;
  const reason = defaultReason(schema);

  const namedRef = (name: string) => named(schema, name, typeRef)!;

  function reference(ref: TypeRef): IntrospectionTypeRef {
    if (ref.kind === Kind.NamedType) return namedRef(ref.name);

    const result: Output<IntrospectionTypeRef> = {
      kind: wrappingKind(ref),
      name: null,
      ofType: null,
    };
    let tail = result;
    ref = ref.type;
    while (ref.kind !== Kind.NamedType) {
      tail = tail.ofType = { kind: wrappingKind(ref), name: null, ofType: null };
      ref = ref.type;
    }

    tail.ofType = namedRef(ref.name);
    return result;
  }

  function inputValues(nodes: readonly InputValueDefinition[]) {
    const result: IntrospectionInput[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!includeInputs && hasDirective(node, 'deprecated')) continue;

      const name = node.name;
      const type = reference(node.type);
      const defaultValue = defaultText(node);
      if (includeInputs) {
        const deprecationReason = stringArgument(node, 'deprecated', 'reason', reason);
        const isDeprecated = deprecationReason !== null;
        result.push(
          descriptions
            ? {
                name,
                description: node.description?.value ?? null,
                type,
                defaultValue,
                isDeprecated,
                deprecationReason,
              }
            : { name, type, defaultValue, isDeprecated, deprecationReason },
        );
      } else {
        result.push(
          descriptions
            ? { name, description: node.description?.value ?? null, type, defaultValue }
            : { name, type, defaultValue },
        );
      }
    }
    return result;
  }

  function fieldsOf(nodes: readonly FieldDefinition[]) {
    const result = new Array<IntrospectionField>(nodes.length);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const name = node.name;
      const args = inputValues(node.arguments);
      const type = reference(node.type);
      const deprecationReason = stringArgument(node, 'deprecated', 'reason', reason);
      const isDeprecated = deprecationReason !== null;
      result[i] = descriptions
        ? {
            name,
            description: node.description?.value ?? null,
            args,
            type,
            isDeprecated,
            deprecationReason,
          }
        : { name, args, type, isDeprecated, deprecationReason };
    }
    return result;
  }

  function enumValues(nodes: readonly EnumValueDefinition[]) {
    const result = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const name = node.name;
      const deprecationReason = stringArgument(node, 'deprecated', 'reason', reason);
      const isDeprecated = deprecationReason !== null;
      result.push(
        descriptions
          ? { name, description: node.description?.value ?? null, isDeprecated, deprecationReason }
          : { name, isDeprecated, deprecationReason },
      );
    }
    return result;
  }

  const data = {} as Output<IntrospectionResult['__schema']>;
  if (options.schemaDescription !== false) data.description = schema.description;
  data.queryType = named(schema, schema.roots.query, nameOnly)!;
  data.mutationType = named(schema, schema.roots.mutation, nameOnly);
  data.subscriptionType = named(schema, schema.roots.subscription, nameOnly);
  data.types = types(schema, record => {
    const kind = typeKinds[record.kind];
    const name = record.name;
    const fields = composite(record) ? fieldsOf(record.fields) : null;
    const implemented = interfaces(record)?.map(namedRef) ?? null;
    const possibleTypes = possible(schema, record)?.map(typeRef) ?? null;
    const values = record.kind === Kind.EnumType ? enumValues(record.values) : null;
    const inputFields = record.kind === Kind.InputObjectType ? inputValues(record.fields) : null;
    const description = descriptions ? (record.description?.value ?? null) : undefined;
    const url = options.specifiedByUrl !== false ? specifiedByURL(record) : undefined;
    const result: Output<IntrospectionNamedType> & { ofType: null } =
      description !== undefined
        ? url !== undefined
          ? {
              kind,
              name,
              description,
              specifiedByURL: url,
              fields,
              interfaces: implemented,
              possibleTypes,
              enumValues: values,
              inputFields,
              ofType: null,
            }
          : {
              kind,
              name,
              description,
              fields,
              interfaces: implemented,
              possibleTypes,
              enumValues: values,
              inputFields,
              ofType: null,
            }
        : url !== undefined
          ? {
              kind,
              name,
              specifiedByURL: url,
              fields,
              interfaces: implemented,
              possibleTypes,
              enumValues: values,
              inputFields,
              ofType: null,
            }
          : {
              kind,
              name,
              fields,
              interfaces: implemented,
              possibleTypes,
              enumValues: values,
              inputFields,
              ofType: null,
            };
    if (oneOf) result.isOneOf = isOneOf(record);
    return result;
  });
  const definitions: IntrospectionDirective[] = [];
  for (const node of schema.directives.values()) {
    if (!directives && hasDirective(node, 'deprecated')) continue;

    const name = node.name;
    const locations = node.locations;
    const args = inputValues(node.arguments);
    const result: Output<IntrospectionDirective> = descriptions
      ? { name, description: node.description?.value ?? null, locations, args }
      : { name, locations, args };
    if (options.directiveIsRepeatable !== false) result.isRepeatable = node.repeatable;
    if (directives) {
      const value = stringArgument(node, 'deprecated', 'reason', reason);
      result.isDeprecated = value !== null;
      result.deprecationReason = value;
    }
    definitions.push(result);
  }

  data.directives = definitions;
  return { __schema: data };
}

export function introspectSchema(schema: Schema): IntrospectionObject {
  return context(schema).schema();
}

function context(schema: Schema) {
  const oneOf = schemaProfile(schema)?.oneOf !== false;
  const reason = defaultReason(schema);

  type Subject = Schema | NamedType | TypeRef | (Described & Deprecatable);
  const views = new Map<Subject, IntrospectionObject>();

  function view(
    node: Subject,
    typeName: string,
    read: IntrospectionObject['read'],
  ): IntrospectionObject {
    const value = { typeName, read };
    views.set(node, value);
    return value;
  }

  function ref(typeRef: TypeRef): IntrospectionObject | null {
    if (typeRef.kind === Kind.NamedType) return named(schema, typeRef.name, type);
    return (
      views.get(typeRef) ??
      view(typeRef, '__Type', field => {
        if (field === '__typename') return '__Type';
        if (field === 'kind') return wrappingKind(typeRef);
        if (field === 'ofType') return ref(typeRef.type);
        if (field === 'isOneOf' && !oneOf) return undefined;
        return null;
      })
    );
  }

  function described(node: Described & Deprecatable, field: string) {
    switch (field) {
      case 'name':
        return node.name;
      case 'description':
        return node.description?.value ?? null;
      case 'isDeprecated':
        return hasDirective(node, 'deprecated');
      case 'deprecationReason':
        return stringArgument(node, 'deprecated', 'reason', reason);
      default:
        return undefined;
    }
  }

  function input(node: InputValueDefinition) {
    return (
      views.get(node) ??
      view(node, '__InputValue', field => {
        switch (field) {
          case '__typename':
            return '__InputValue';
          case 'type':
            return ref(node.type);
          case 'defaultValue':
            return defaultText(node);
          default:
            return described(node, field);
        }
      })
    );
  }

  function fieldView(node: FieldDefinition) {
    return (
      views.get(node) ??
      view(node, '__Field', (field, includeDeprecated) => {
        switch (field) {
          case '__typename':
            return '__Field';
          case 'type':
            return ref(node.type);
          case 'args':
            return visible(node.arguments, includeDeprecated, input);
          default:
            return described(node, field);
        }
      })
    );
  }

  function enumView(node: EnumValueDefinition) {
    return (
      views.get(node) ??
      view(node, '__EnumValue', field =>
        field === '__typename' ? '__EnumValue' : described(node, field),
      )
    );
  }

  function directiveView(node: Directive) {
    return (
      views.get(node) ??
      view(node, '__Directive', (field, includeDeprecated) => {
        switch (field) {
          case '__typename':
            return '__Directive';
          case 'isRepeatable':
            return node.repeatable;
          case 'locations':
            return node.locations;
          case 'args':
            return visible(node.arguments, includeDeprecated, input);
          default:
            return described(node, field);
        }
      })
    );
  }

  function type(record: NamedType): IntrospectionObject {
    return (
      views.get(record) ??
      view(record, '__Type', (field, includeDeprecated) => {
        switch (field) {
          case '__typename':
            return '__Type';
          case 'kind':
            return typeKinds[record.kind];
          case 'name':
            return record.name;
          case 'description':
            return record.description?.value ?? null;
          case 'specifiedByURL':
            return specifiedByURL(record);
          case 'isOneOf':
            return oneOf ? isOneOf(record) : undefined;
          case 'ofType':
            return null;
          case 'interfaces':
            return interfaces(record)?.map(name => named(schema, name, type)) ?? null;
          case 'possibleTypes':
            return possible(schema, record)?.map(type) ?? null;
          case 'enumValues':
            return enums(record, includeDeprecated, enumView);
          case 'inputFields':
            return inputs(record, includeDeprecated, input);
          case 'fields':
            return composite(record) ? visible(record.fields, includeDeprecated, fieldView) : null;
          default:
            return undefined;
        }
      })
    );
  }

  return {
    type,
    schema: () =>
      views.get(schema) ??
      view(schema, '__Schema', (field, includeDeprecated) => {
        switch (field) {
          case '__typename':
            return '__Schema';
          case 'description':
            return schema.description;
          case 'queryType':
            return named(schema, schema.roots.query, type);
          case 'mutationType':
            return named(schema, schema.roots.mutation, type);
          case 'subscriptionType':
            return named(schema, schema.roots.subscription, type);
          case 'types':
            return types(schema, type);
          case 'directives':
            return visible(schema.directives.values(), includeDeprecated, directiveView);
          default:
            return undefined;
        }
      }),
  };
}
