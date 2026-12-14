// @ref LLP 0007#scope
import { Kind, type Directive as AppliedDirective, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { defaultDeprecationReason, scalarNames } from './builtins';
import { schemaProfile } from './definitions';
import type { IntrospectionResult, IntrospectionNamedType, IntrospectionTypeRef } from './from-introspection';
import { possibleTypes, unwrapType, type NamedType, type Schema } from './model';

export type IntrospectionValue = string | boolean | null | IntrospectionObject | readonly IntrospectionValue[];
export interface IntrospectionObject {
  readonly typeName: string;
  read(field: string, includeDeprecated?: boolean): IntrospectionValue | undefined;
}
type TypeKind = 'SCALAR' | 'OBJECT' | 'INTERFACE' | 'UNION' | 'ENUM' | 'INPUT_OBJECT';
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

function hasDirective(node: Deprecatable, name: string): boolean {
  return node.directives.some(directive => directive.name === name);
}

function stringArgument(node: Deprecatable, directive: string, name: string, fallback: string | null = null): string | null {
  const application = node.directives.find(item => item.name === directive);
  if (!application) return null;
  const value = application.arguments.find(arg => arg.name === name)?.value;
  return value?.kind === Kind.String ? value.value : fallback;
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

function visible<T extends Deprecatable, U>(items: readonly T[], includeDeprecated: boolean | undefined, project: (item: T) => U): U[] {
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

interface IntrospectionOptions {
  descriptions?: boolean;
  specifiedByUrl?: boolean;
  directiveIsRepeatable?: boolean;
  schemaDescription?: boolean;
  inputValueDeprecation?: boolean;
  oneOf?: boolean;
  directiveDeprecation?: boolean;
}

export function introspectSchema(schema: Schema) {
  return context(schema).schema();
}

function context(schema: Schema) {
  const oneOf = schemaProfile(schema)?.oneOf !== false;
  const defaultValue = schema.directives.get('deprecated')?.argumentMap.get('reason')?.defaultValue;
  const reason = defaultValue?.kind === Kind.String ? defaultValue.value : defaultDeprecationReason;

  function namedValue(name: string): IntrospectionObject | null {
    const record = schema.types.get(name);
    return record ? type(record) : null;
  }

  function ref(typeRef: TypeRef): IntrospectionObject | null {
    if (typeRef.kind === Kind.NamedType) return namedValue(typeRef.name);
    return view('__Type', field => {
      if (field === 'kind') return typeRef.kind === Kind.ListType ? 'LIST' : 'NON_NULL';
      if (field === 'ofType') return ref(typeRef.type);
      return null;
    });
  }

  function described(typeName: string, node: Described & Deprecatable, extra?: IntrospectionObject['read']): IntrospectionObject {
    return view(typeName, (field, includeDeprecated) => {
      switch (field) {
        case 'name': return node.name;
        case 'description': return node.description?.value ?? null;
        case 'isDeprecated': return hasDirective(node, 'deprecated');
        case 'deprecationReason': return stringArgument(node, 'deprecated', 'reason', reason);
        default: return extra?.(field, includeDeprecated);
      }
    });
  }

  const input = (node: InputValueDefinition) => described('__InputValue', node, field => {
    switch (field) {
      case 'type': return ref(node.type);
      case 'defaultValue': return node.defaultValue === null ? null : print(node.defaultValue);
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
        case 'isOneOf': return !oneOf ? undefined : record.kind === Kind.InputObjectType ? record.isOneOf : null;
        case 'ofType': return null;
        case 'interfaces':
          return record.kind === Kind.ObjectType || record.kind === Kind.InterfaceType ? record.interfaces.map(namedValue) : null;
        case 'possibleTypes':
          return record.kind === Kind.InterfaceType || record.kind === Kind.UnionType ?
            possibleTypes(schema, record.name).map(type) : null;
        case 'enumValues':
          return record.kind === Kind.EnumType ?
            visible(record.values, includeDeprecated, node => described('__EnumValue', node)) : null;
        case 'inputFields':
          return record.kind === Kind.InputObjectType ? visible(record.fields, includeDeprecated, input) : null;
        case 'fields':
          return record.kind === Kind.ObjectType || record.kind === Kind.InterfaceType ?
            visible(record.fields, includeDeprecated, node => described('__Field', node, (field, showDeprecated) => {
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
    const inputs = options.inputValueDeprecation !== false;
    const directives = options.directiveDeprecation !== false;

    function named(name: string) {
      const record = schema.types.get(name);
      return record ? { kind: typeKinds[record.kind], name, ofType: null } : null;
    }

    function reference(ref: TypeRef): IntrospectionTypeRef {
      if (ref.kind === Kind.NamedType) return named(ref.name)!;
      return { kind: ref.kind === Kind.ListType ? 'LIST' : 'NON_NULL', name: null, ofType: reference(ref.type) };
    }

    function metadata(node: Described) {
      return descriptions ? { name: node.name, description: node.description?.value ?? null } : { name: node.name };
    }

    function deprecation(node: Deprecatable) {
      const deprecationReason = stringArgument(node, 'deprecated', 'reason', reason);
      return { isDeprecated: deprecationReason !== null, deprecationReason };
    }

    function argument(node: InputValueDefinition) {
      return {
        ...metadata(node), type: reference(node.type), defaultValue: node.defaultValue === null ? null : print(node.defaultValue),
        ...inputs && deprecation(node),
      };
    }

    const types: IntrospectionNamedType[] = [];
    for (const record of schema.types.values()) {
      if (!visibleType(schema, record)) continue;
      const composite = record.kind === Kind.ObjectType || record.kind === Kind.InterfaceType;
      const result = {
        kind: typeKinds[record.kind], ...metadata(record),
        ...options.specifiedByUrl !== false && { specifiedByURL: specifiedByURL(record) },
        fields: composite ? record.fields.map(node => ({
          ...metadata(node), args: visible(node.arguments, inputs, argument), type: reference(node.type), ...deprecation(node),
        })) : null,
        interfaces: composite ? record.interfaces.map(name => named(name)!) : null,
        possibleTypes: record.kind === Kind.InterfaceType || record.kind === Kind.UnionType ?
          possibleTypes(schema, record.name).map(node => named(node.name)!) : null,
        enumValues: record.kind === Kind.EnumType ? record.values.map(node => ({ ...metadata(node), ...deprecation(node) })) : null,
        inputFields: record.kind === Kind.InputObjectType ? visible(record.fields, inputs, argument) : null,
        ofType: null,
        ...oneOf && options.oneOf !== false && { isOneOf: record.kind === Kind.InputObjectType ? record.isOneOf : null },
      };
      types.push(result);
    }
    function root(name?: string) {
      return name && schema.types.has(name) ? { name } : null;
    }
    return { __schema: {
      ...options.schemaDescription !== false && { description: schema.description },
      queryType: root(schema.roots.query)!, mutationType: root(schema.roots.mutation),
      subscriptionType: root(schema.roots.subscription), types,
      directives: visible([...schema.directives.values()], directives, node => ({
        ...metadata(node), locations: [...node.locations], args: visible(node.arguments, inputs, argument),
        ...options.directiveIsRepeatable !== false && { isRepeatable: node.repeatable },
        ...directives && deprecation(node),
      })),
    } };
  }

  return {
    type,
    schema: () => ({
      typeName: '__Schema', materialize,
      read(field: string, includeDeprecated?: boolean) {
        switch (field) {
          case '__typename': return '__Schema';
          case 'description': return schema.description;
          case 'queryType': return namedValue(schema.roots.query ?? '');
          case 'mutationType': return namedValue(schema.roots.mutation ?? '');
          case 'subscriptionType': return namedValue(schema.roots.subscription ?? '');
          case 'types': {
            const scalars = mentionedScalars(schema);
            const result: IntrospectionObject[] = [];
            for (const record of schema.types.values()) {
              if (!scalarNames.has(record.name) || scalars.has(record.name)) result.push(type(record));
            }
            return result;
          }
          case 'directives':
            return visible([...schema.directives.values()], includeDeprecated, node => described('__Directive', node, (field, showDeprecated) => {
              if (field === 'isRepeatable') return node.repeatable;
              if (field === 'locations') return node.locations;
              if (field === 'args') return visible(node.arguments, showDeprecated, input);
              return undefined;
            }));
          default: return undefined;
        }
      },
    }),
  };
}
