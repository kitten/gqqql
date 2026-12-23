import {
  EMPTY,
  Kind,
  type Directive,
  type DirectiveDefinition,
  type EnumValueDefinition,
  type FieldDefinition,
  type InputValueDefinition,
  type OperationKind,
  type TypeRef,
} from '@gqqql/ast';
import { type FeatureProfile } from '@gqqql/ast/internal';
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
/** A type reference whose `ofType` links describe list and non-null wrappers. */
export interface IntrospectionTypeRef {
  readonly kind: string;
  readonly name?: string | null;
  readonly ofType?: IntrospectionTypeRef | null;
}
/** An argument or input field with its type and optional default as GraphQL source. */
export interface IntrospectionInput extends Name, Description, Deprecation {
  readonly type: IntrospectionTypeRef;
  readonly defaultValue?: string | null;
}
/** A field’s arguments and return type in an introspection result. */
export interface IntrospectionField extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly type: IntrospectionTypeRef;
}
/** A named type in an introspection result, with details specific to its kind. */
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
/** A directive’s arguments, locations and repeatability in an introspection result. */
export interface IntrospectionDirective extends Name, Description, Deprecation {
  readonly args?: readonly IntrospectionInput[];
  readonly locations: readonly string[];
  readonly isRepeatable?: boolean;
}
/** The `__schema` data returned by a schema introspection query. */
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
  return [
    marked(
      'deprecated',
      reason == null ? EMPTY : [{ kind: Kind.Argument, name: 'reason', value: string(reason) }],
    ),
  ];
}

function checkedName(name: string): string {
  if (typeof name === 'string' && name.length) {
    let i = 0;
    for (; i < name.length; i++) {
      const code = name.charCodeAt(i);
      if (code === 95 || ((code | 32) - 97) >>> 0 < 26 || (i > 0 && code >= 48 && code <= 57)) {
        continue;
      }
      break;
    }
    if (i === name.length) return name;
  }
  throw new TypeError('Invalid GraphQL name in introspection result.');
}

function ref(node: IntrospectionTypeRef): TypeRef {
  let slow = node,
    depth = 0,
    nonNull = 0;
  let overflow: boolean[] | undefined;
  while (node.kind === 'NON_NULL' || node.kind === 'LIST') {
    if (depth >= 30) (overflow ??= []).push(node.kind === 'NON_NULL');
    else if (node.kind === 'NON_NULL') nonNull |= 1 << depth;
    depth++;
    const child = node.ofType;
    if (!child) throw new TypeError('Introspection result is missing the wrapped type.');
    node = child;
    if (!(depth & 1)) slow = slow.ofType!;
    if (node === slow) throw new TypeError('Cyclic ofType reference in introspection result.');
  }

  if (!node.name) throw new TypeError('Introspection result is missing a named type.');

  let type: TypeRef = { kind: Kind.NamedType, name: checkedName(node.name) };
  while (depth) {
    depth--;
    if (depth < 30 ? nonNull & (1 << depth) : overflow!.pop()) {
      if (type.kind === Kind.NonNullType) {
        throw new TypeError('Non-null type cannot wrap non-null.');
      }
      type = { kind: Kind.NonNullType, type };
    } else type = { kind: Kind.ListType, type };
  }

  return type;
}

function mapped<T, U>(
  items: readonly T[] | null | undefined,
  project: (item: T) => U,
): readonly U[] {
  return items == null || (Array.isArray(items) && !items.length) ? EMPTY : items.map(project);
}

const typeName = (item: Name) => checkedName(item.name);

function input(node: IntrospectionInput): InputValueDefinition {
  return {
    kind: Kind.InputValueDefinition,
    name: checkedName(node.name),
    description: description(node),
    directives: deprecation(node),
    type: ref(node.type),
    defaultValue: node.defaultValue == null ? null : parseConstValue(node.defaultValue),
  };
}

function field(node: IntrospectionField): FieldDefinition {
  return {
    kind: Kind.FieldDefinition,
    name: checkedName(node.name),
    description: description(node),
    directives: deprecation(node),
    type: ref(node.type),
    arguments: mapped(node.args, input),
  };
}

function enumValue(node: Name & Description & Deprecation): EnumValueDefinition {
  return {
    kind: Kind.EnumValueDefinition,
    name: checkedName(node.name),
    description: description(node),
    directives: deprecation(node),
  };
}

function type(node: IntrospectionNamedType, name: string): TypeDefinition {
  const text = description(node);
  switch (node.kind) {
    case 'SCALAR':
      return {
        name,
        description: text,
        extension: false,
        directives:
          node.specifiedByURL == null
            ? EMPTY
            : [
                marked('specifiedBy', [
                  { kind: Kind.Argument, name: 'url', value: string(node.specifiedByURL) },
                ]),
              ],
        kind: Kind.ScalarType,
      };
    case 'OBJECT':
    case 'INTERFACE':
      return {
        name,
        description: text,
        extension: false,
        directives: EMPTY,
        kind: node.kind === 'OBJECT' ? Kind.ObjectType : Kind.InterfaceType,
        interfaces: mapped(node.interfaces, typeName),
        fields: mapped(node.fields, field),
      };
    case 'UNION':
      return {
        name,
        description: text,
        extension: false,
        directives: EMPTY,
        kind: Kind.UnionType,
        members: mapped(node.possibleTypes, typeName),
      };
    case 'ENUM':
      return {
        name,
        description: text,
        extension: false,
        directives: EMPTY,
        kind: Kind.EnumType,
        values: mapped(node.enumValues, enumValue),
      };
    case 'INPUT_OBJECT':
      return {
        name,
        description: text,
        extension: false,
        directives: node.isOneOf ? [marked('oneOf', EMPTY)] : EMPTY,
        kind: Kind.InputObjectType,
        fields: mapped(node.inputFields, input),
      };
  }
}

function directive(node: IntrospectionDirective): DirectiveDefinition {
  return {
    kind: Kind.DirectiveDefinition,
    name: checkedName(node.name),
    description: description(node),
    extension: false,
    directives: deprecation(node),
    arguments: mapped(node.args, input),
    repeatable: node.isRepeatable ?? false,
    locations: node.locations,
  };
}

/** Rebuilds a schema from an introspection result. */
export function schemaFromIntrospection(result: IntrospectionResult): SourceSchema {
  return profileSchemaFromIntrospection(result);
}

export function profileSchemaFromIntrospection(
  result: IntrospectionResult,
  profile?: FeatureProfile,
): SourceSchema {
  const data = result.__schema;
  const roots: Partial<Record<OperationKind, string>> = { query: checkedName(data.queryType.name) };
  if (data.mutationType) roots.mutation = checkedName(data.mutationType.name);
  if (data.subscriptionType) roots.subscription = checkedName(data.subscriptionType.name);
  const types: TypeDefinition[] = [];
  for (const item of data.types) {
    const name = checkedName(item.name);
    if (!name.startsWith('__') && !scalarNames.has(name)) types.push(type(item, name));
  }

  return profileSchemaFromConfig(
    {
      roots,
      description: data.description,
      types,
      directives: data.directives.map(directive),
    },
    profile,
  );
}
