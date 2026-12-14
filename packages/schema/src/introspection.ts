// @ref LLP 0007#scope
import { Kind, type Directive as AppliedDirective, type EnumValueDefinition, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { defaultDeprecationReason, scalarNames } from './builtins';
import { hasDirective } from './validation-values';
import { schemaProfile } from './definitions';
import type { IntrospectionNamedType, IntrospectionResult, IntrospectionTypeRef } from './from-introspection';
import { possibleTypes, unwrapType, type NamedType, type Schema } from './model';

export type IntrospectionValue = string | boolean | null | IntrospectionObject | readonly IntrospectionValue[];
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

function stringArgument(node: Deprecatable, directive: string, name: string, fallback: string | null = null): string | null {
  const application = node.directives.find(item => item.name === directive);
  if (!application) return null;
  const value = application.arguments.find(arg => arg.name === name)?.value;
  return value?.kind === Kind.String ? value.value : fallback;
}

const defaultText = (node: InputValueDefinition) => node.defaultValue === null ? null : print(node.defaultValue);
const isOneOf = (record: NamedType) => record.kind === Kind.InputObjectType ? record.isOneOf : null;
const composite = (record: NamedType) => record.kind === Kind.ObjectType || record.kind === Kind.InterfaceType;
const interfaces = (record: NamedType) => composite(record) ? record.interfaces : null;
const wrappingKind = (ref: TypeRef) => ref.kind === Kind.ListType ? 'LIST' : 'NON_NULL';

function enums<T>(record: NamedType, include: boolean | undefined, project: (item: EnumValueDefinition) => T) {
  return record.kind === Kind.EnumType ? visible(record.values, include, project) : null;
}

function inputs<T>(record: NamedType, include: boolean | undefined, project: (item: InputValueDefinition) => T) {
  return record.kind === Kind.InputObjectType ? visible(record.fields, include, project) : null;
}

function specifiedByURL(record: NamedType) {
  return record.kind === Kind.ScalarType && !scalarNames.has(record.name) ? stringArgument(record, 'specifiedBy', 'url') : null;
}

function view(typeName: string, read: IntrospectionObject['read']): IntrospectionObject {
  return {
    typeName,
    read: (field, includeDeprecated) => field === '__typename' ? typeName : read(field, includeDeprecated),
  };
}

function visible<T extends Deprecatable, U>(items: Iterable<T>, includeDeprecated: boolean | undefined, project: (item: T) => U): U[] {
  const result: U[] = [];
  for (const item of items) if (includeDeprecated || !hasDirective(item, 'deprecated')) result.push(project(item));
  return result;
}

const availableTypes = new WeakMap<Schema, ReadonlySet<string>>();

function mentionedScalars(schema: Schema): ReadonlySet<string> {
  const cached = availableTypes.get(schema);
  if (cached) return cached;
  const names = new Set<string>();
  const recordInputs = (inputs: readonly InputValueDefinition[]) => {
    for (const entry of inputs) names.add(unwrapType(entry.type));
  };
  for (const type of schema.types.values()) {
    if (type.kind === Kind.ObjectType || type.kind === Kind.InterfaceType) {
      for (const field of type.fields) {
        names.add(unwrapType(field.type));
        recordInputs(field.arguments);
      }
    } else if (type.kind === Kind.InputObjectType) {
      recordInputs(type.fields);
    }
  }
  for (const directive of schema.directives.values()) recordInputs(directive.arguments);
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

export interface IntrospectionOptions {
  descriptions?: boolean;
  specifiedByUrl?: boolean;
  directiveIsRepeatable?: boolean;
  schemaDescription?: boolean;
  inputValueDeprecation?: boolean;
  oneOf?: boolean;
  directiveDeprecation?: boolean;
}

export function materializeIntrospection(schema: Schema, options?: IntrospectionOptions): IntrospectionResult {
  return context(schema).materialize(options);
}

export function introspectSchema(schema: Schema): IntrospectionObject {
  return context(schema).schema();
}

function context(schema: Schema) {
  const oneOf = schemaProfile(schema)?.oneOf !== false;
  const defaultValue = schema.directives.get('deprecated')?.argumentMap.get('reason')?.defaultValue;
  const reason = defaultValue?.kind === Kind.String ? defaultValue.value : defaultDeprecationReason;

  function named<T>(name: string | undefined, project: (record: NamedType) => T) {
    const record = schema.types.get(name ?? '');
    return record ? project(record) : null;
  }

  function types<T>(project: (record: NamedType) => T) {
    const result: T[] = [];
    for (const record of schema.types.values()) if (visibleType(schema, record)) result.push(project(record));
    return result;
  }

  const deprecationReason = (node: Deprecatable) => stringArgument(node, 'deprecated', 'reason', reason);
  const possible = (record: NamedType) => record.kind === Kind.InterfaceType || record.kind === Kind.UnionType ?
    possibleTypes(schema, record.name) : null;

  function ref(typeRef: TypeRef): IntrospectionObject | null {
    if (typeRef.kind === Kind.NamedType) return named(typeRef.name, type);
    return view('__Type', field => {
      if (field === 'kind') return wrappingKind(typeRef);
      if (field === 'ofType') return ref(typeRef.type);
      if (field === 'isOneOf' && !oneOf) return undefined;
      return null;
    });
  }

  function described(typeName: string, node: Described & Deprecatable, extra?: IntrospectionObject['read']): IntrospectionObject {
    return view(typeName, (field, includeDeprecated) => {
      switch (field) {
        case 'name': return node.name;
        case 'description': return node.description?.value ?? null;
        case 'isDeprecated': return hasDirective(node, 'deprecated');
        case 'deprecationReason': return deprecationReason(node);
        default: return extra?.(field, includeDeprecated);
      }
    });
  }

  const input = (node: InputValueDefinition) => described('__InputValue', node, field => {
    switch (field) {
      case 'type': return ref(node.type);
      case 'defaultValue': return defaultText(node);
      default: return undefined;
    }
  });

  function type(record: NamedType): IntrospectionObject {
    return view('__Type', (field, includeDeprecated) => {
      switch (field) {
        case 'kind': return typeKinds[record.kind];
        case 'name': return record.name;
        case 'description': return record.description?.value ?? null;
        case 'specifiedByURL': return specifiedByURL(record);
        case 'isOneOf': return oneOf ? isOneOf(record) : undefined;
        case 'ofType': return null;
        case 'interfaces': return interfaces(record)?.map(name => named(name, type)) ?? null;
        case 'possibleTypes': return possible(record)?.map(type) ?? null;
        case 'enumValues': return enums(record, includeDeprecated, node => described('__EnumValue', node));
        case 'inputFields': return inputs(record, includeDeprecated, input);
        case 'fields': return composite(record) ? visible(record.fields, includeDeprecated, node =>
          described('__Field', node, (field, showDeprecated) => {
            if (field === 'type') return ref(node.type);
            if (field === 'args') return visible(node.arguments, showDeprecated, input);
            return undefined;
          })) : null;
        default: return undefined;
      }
    });
  }

  function materialize(options: IntrospectionOptions = {}): IntrospectionResult {
    const descriptions = options.descriptions !== false;
    const includeInputs = options.inputValueDeprecation !== false;
    const directives = options.directiveDeprecation !== false;

    const nameOnly = (record: NamedType) => ({ name: record.name });
    const typeRef = (record: NamedType) => ({ kind: typeKinds[record.kind], name: record.name, ofType: null });

    function reference(ref: TypeRef): IntrospectionTypeRef {
      if (ref.kind === Kind.NamedType) return named(ref.name, typeRef)!;
      return { kind: wrappingKind(ref), name: null, ofType: reference(ref.type) };
    }

    function metadata(node: Described) {
      return descriptions ? { name: node.name, description: node.description?.value ?? null } : { name: node.name };
    }

    function deprecation(node: Deprecatable) {
      const value = deprecationReason(node);
      return { isDeprecated: value !== null, deprecationReason: value };
    }

    function argument(node: InputValueDefinition) {
      return {
        ...metadata(node), type: reference(node.type), defaultValue: defaultText(node),
        ...includeInputs && deprecation(node),
      };
    }

    return { __schema: {
      ...options.schemaDescription !== false && { description: schema.description },
      queryType: named(schema.roots.query, nameOnly)!, mutationType: named(schema.roots.mutation, nameOnly),
      subscriptionType: named(schema.roots.subscription, nameOnly),
      types: types(record => ({
        kind: typeKinds[record.kind], ...metadata(record),
        ...options.specifiedByUrl !== false && { specifiedByURL: specifiedByURL(record) },
        fields: composite(record) ? record.fields.map(node => ({
          ...metadata(node), args: visible(node.arguments, includeInputs, argument), type: reference(node.type), ...deprecation(node),
        })) : null,
        interfaces: interfaces(record)?.map(name => named(name, typeRef)!) ?? null,
        possibleTypes: possible(record)?.map(typeRef) ?? null,
        enumValues: enums(record, true, node => ({ ...metadata(node), ...deprecation(node) })),
        inputFields: inputs(record, includeInputs, argument),
        ofType: null,
        ...oneOf && options.oneOf !== false && { isOneOf: isOneOf(record) },
      })),
      directives: visible(schema.directives.values(), directives, node => ({
        ...metadata(node), locations: [...node.locations], args: visible(node.arguments, includeInputs, argument),
        ...options.directiveIsRepeatable !== false && { isRepeatable: node.repeatable },
        ...directives && deprecation(node),
      })),
    } };
  }

  return {
    type,
    materialize,
    schema: () => view('__Schema', (field, includeDeprecated) => {
      switch (field) {
        case 'description': return schema.description;
        case 'queryType': return named(schema.roots.query, type);
        case 'mutationType': return named(schema.roots.mutation, type);
        case 'subscriptionType': return named(schema.roots.subscription, type);
        case 'types': return types(type);
        case 'directives':
          return visible(schema.directives.values(), includeDeprecated, node => described('__Directive', node, (field, showDeprecated) => {
            if (field === 'isRepeatable') return node.repeatable;
            if (field === 'locations') return node.locations;
            if (field === 'args') return visible(node.arguments, showDeprecated, input);
            return undefined;
          }));
        default: return undefined;
      }
    }),
  };
}
