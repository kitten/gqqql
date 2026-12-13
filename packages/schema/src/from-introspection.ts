import {
  EMPTY, Kind, type Directive, type DirectiveDefinition, type EnumValueDefinition, type FeatureProfile,
  type FieldDefinition, type InputValueDefinition, type OperationKind, type TypeRef,
} from '@gqqql/ast';
import { parseConstValue } from '@gqqql/schema-parser';
import { profileSchemaFromConfig } from './build';
import { scalarNames, string } from './builtins';
import type { SourceSchema, TypeDefinition } from './model';

interface Name {
  readonly name: string;
}
interface Description {
  readonly description?: string | null;
}
interface Deprecation {
  readonly isDeprecated?: boolean;
  readonly deprecationReason?: string | null;
}
export interface IntrospectionTypeRef {
  readonly kind: string;
  readonly name?: string | null;
  readonly ofType?: IntrospectionTypeRef | null;
}
export interface IntrospectionInput extends Name, Description, Deprecation {
  readonly type: IntrospectionTypeRef;
  readonly defaultValue?: string | null;
}
export interface IntrospectionField extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly type: IntrospectionTypeRef;
}
export interface IntrospectionNamedType extends Name, Description {
  readonly kind: 'SCALAR' | 'OBJECT' | 'INTERFACE' | 'UNION' | 'ENUM' | 'INPUT_OBJECT';
  readonly fields?: readonly IntrospectionField[] | null;
  readonly interfaces?: readonly Name[] | null;
  readonly possibleTypes?: readonly Name[] | null;
  readonly enumValues?: readonly (Name & Description & Deprecation)[] | null;
  readonly inputFields?: readonly IntrospectionInput[] | null;
  readonly isOneOf?: boolean | null;
  readonly specifiedByURL?: string | null;
}
export interface IntrospectionDirective extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly locations: readonly string[];
  readonly isRepeatable?: boolean;
}
export interface IntrospectionResult {
  readonly __schema: {
    readonly description?: string | null;
    readonly queryType: Name;
    readonly mutationType?: Name | null;
    readonly subscriptionType?: Name | null;
    readonly types: readonly IntrospectionNamedType[];
    readonly directives: readonly IntrospectionDirective[];
  };
}

const builtins = new Set<string>(scalarNames);

function description(node: Description) {
  return node.description != null ? string(node.description) : null;
}

type MetadataDirective = Directive<ReturnType<typeof string>>;

function marked(name: string, args: MetadataDirective['arguments']): MetadataDirective {
  return {
    kind: Kind.Directive,
    name,
    arguments: args,
  };
}

function deprecation(node: Deprecation): readonly MetadataDirective[] {
  if (!node.isDeprecated) return EMPTY;
  const reason = node.deprecationReason;
  return [marked('deprecated', reason == null ? EMPTY : [
    { kind: Kind.Argument, name: 'reason', value: string(reason) },
  ])];
}

function ref(node: IntrospectionTypeRef): TypeRef {
  if (node.kind === 'NON_NULL' || node.kind === 'LIST') {
    if (!node.ofType) throw new TypeError('Introspection result is missing the wrapped type.');
    const type = ref(node.ofType);
    if (node.kind === 'LIST') return { kind: Kind.ListType, type };
    if (type.kind === Kind.NonNullType) throw new TypeError('Non-null type cannot wrap non-null.');
    return { kind: Kind.NonNullType, type };
  }
  if (!node.name) throw new TypeError('Introspection result is missing a named type.');
  return { kind: Kind.NamedType, name: node.name };
}

function input(node: IntrospectionInput): InputValueDefinition {
  return {
    kind: Kind.InputValueDefinition,
    name: node.name,
    description: description(node),
    directives: deprecation(node),
    type: ref(node.type),
    defaultValue: node.defaultValue == null ? null : parseConstValue(node.defaultValue),
  };
}

function field(node: IntrospectionField): FieldDefinition {
  return {
    kind: Kind.FieldDefinition,
    name: node.name,
    description: description(node),
    directives: deprecation(node),
    type: ref(node.type),
    arguments: node.args?.map(input) ?? EMPTY,
  };
}

function enumValue(node: Name & Description & Deprecation): EnumValueDefinition {
  return { kind: Kind.EnumValueDefinition, name: node.name, description: description(node), directives: deprecation(node) };
}

function type(node: IntrospectionNamedType): TypeDefinition {
  const base = { name: node.name, description: description(node), extension: false, directives: EMPTY };
  switch (node.kind) {
    case 'SCALAR':
      return { ...base, kind: Kind.ScalarType, directives: node.specifiedByURL == null ? EMPTY :
        [marked('specifiedBy', [{ kind: Kind.Argument, name: 'url', value: string(node.specifiedByURL) }])] };
    case 'OBJECT':
    case 'INTERFACE':
      return {
        ...base, kind: node.kind === 'OBJECT' ? Kind.ObjectType : Kind.InterfaceType,
        interfaces: node.interfaces?.map(item => item.name) ?? EMPTY, fields: node.fields?.map(field) ?? EMPTY,
      };
    case 'UNION': return { ...base, kind: Kind.UnionType, members: node.possibleTypes?.map(item => item.name) ?? EMPTY };
    case 'ENUM': return { ...base, kind: Kind.EnumType, values: node.enumValues?.map(enumValue) ?? EMPTY };
    case 'INPUT_OBJECT':
      return { ...base, kind: Kind.InputObjectType, fields: node.inputFields?.map(input) ?? EMPTY,
        directives: node.isOneOf ? [marked('oneOf', EMPTY)] : EMPTY };
  }
}

function directive(node: IntrospectionDirective): DirectiveDefinition {
  return {
    kind: Kind.DirectiveDefinition, name: node.name, description: description(node), extension: false,
    directives: deprecation(node), arguments: node.args?.map(input) ?? EMPTY,
    repeatable: node.isRepeatable ?? false, locations: node.locations,
  };
}

export function schemaFromIntrospection(result: IntrospectionResult): SourceSchema {
  return profileSchemaFromIntrospection(result);
}

/** @internal */
export function profileSchemaFromIntrospection(result: IntrospectionResult, profile?: FeatureProfile): SourceSchema {
  const data = result.__schema;
  const roots: Partial<Record<OperationKind, string>> = { query: data.queryType.name };
  if (data.mutationType) roots.mutation = data.mutationType.name;
  if (data.subscriptionType) roots.subscription = data.subscriptionType.name;
  return profileSchemaFromConfig({
    roots, description: data.description,
    types: data.types.filter(item => !item.name.startsWith('__') && !builtins.has(item.name)).map(type),
    directives: data.directives.map(directive),
  }, profile);
}
