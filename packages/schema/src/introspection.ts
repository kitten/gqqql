// @ref LLP 0007#scope
import { Kind, type Directive as AppliedDirective, type InputValueDefinition, type TypeRef } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { defaultDeprecationReason, scalarNames } from './builtins';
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
const scalarSet = new Set<string>(scalarNames);

function hasDirective(node: Deprecatable, name: string): boolean {
  return node.directives.some(directive => directive.name === name);
}

function stringArgument(node: Deprecatable, directive: string, name: string, fallback: string | null = null): string | null {
  const application = node.directives.find(item => item.name === directive);
  if (!application) return null;
  const value = application.arguments.find(arg => arg.name === name)?.value;
  return value?.kind === Kind.String ? value.value : fallback;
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
  return !!type && (!scalarSet.has(type.name) || mentionedScalars(schema).has(type.name));
}

export function introspectType(schema: Schema, name: string): IntrospectionObject | null {
  const type = schema.types.get(name);
  return visibleType(schema, type) ? context(schema).type(type) : null;
}

export function introspectSchema(schema: Schema): IntrospectionObject {
  return context(schema).schema();
}

function context(schema: Schema) {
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
        case 'specifiedByURL':
          return record.kind === Kind.ScalarType && !scalarSet.has(record.name) ?
            stringArgument(record, 'specifiedBy', 'url') : null;
        case 'isOneOf': return record.kind === Kind.InputObjectType ? record.isOneOf : null;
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

  return {
    type,
    schema: () => view('__Schema', (field, includeDeprecated) => {
      switch (field) {
        case 'description': return schema.description;
        case 'queryType': return namedValue(schema.roots.query ?? '');
        case 'mutationType': return namedValue(schema.roots.mutation ?? '');
        case 'subscriptionType': return namedValue(schema.roots.subscription ?? '');
        case 'types': {
          const scalars = mentionedScalars(schema);
          const result: IntrospectionObject[] = [];
          for (const record of schema.types.values()) {
            if (!scalarSet.has(record.name) || scalars.has(record.name)) result.push(type(record));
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
    }),
  };
}
