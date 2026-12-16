import { Kind, type TypeSystemDefinition } from '@gqqql/ast';
import { sharedArray } from '@gqqql/ast/internal';
import { profileSchemaFromSDL, schemaDefinition, schemaDocumentDefinitions, schemaProfile, selectDirectives } from '@gqqql/schema/internal';
import { toNativeSchema, wrapExtendedSchema, type GraphQLSchema } from './schema';
import type { IntrospectionOptions } from './index';

function byName<T extends { readonly name: string }>(first: T, second: T): number {
  return compare(first.name, second.name);
}

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}

function sortDefinition(node: TypeSystemDefinition): TypeSystemDefinition {
  switch (node.kind) {
    case Kind.ObjectType:
    case Kind.InterfaceType:
      return {
        ...node, interfaces: [...node.interfaces].sort(compare),
        fields: [...node.fields].sort(byName).map(field => ({ ...field, arguments: [...field.arguments].sort(byName) })),
      };
    case Kind.InputObjectType: return { ...node, fields: [...node.fields].sort(byName) };
    case Kind.EnumType: return { ...node, values: [...node.values].sort(byName) };
    case Kind.UnionType: return { ...node, members: [...node.members].sort(compare) };
    case Kind.DirectiveDefinition:
      return { ...node, locations: sharedArray([...node.locations].sort(compare)), arguments: [...node.arguments].sort(byName) };
    default: return node;
  }
}

/** Returns a schema with types and their members sorted by name. */
export function lexicographicSortSchema(schema: GraphQLSchema): GraphQLSchema {
  const native = toNativeSchema(schema);
  const facts = schemaDocumentDefinitions(native);
  const root = facts.some(node => node.kind === Kind.Schema && !node.extension) ? undefined : schemaDefinition(native);
  const definitions = [...root ? [root] : [], ...facts].sort((first, second) =>
    compare(first.kind === Kind.Schema ? '' : first.name, second.kind === Kind.Schema ? '' : second.name),
  ).map(sortDefinition);
  const sorted = profileSchemaFromSDL({ kind: Kind.SchemaDocument, definitions }, schemaProfile(native));
  return wrapExtendedSchema(selectDirectives(sorted, [...native.directives.keys()].sort(compare)), schema);
}

/** Builds an introspection query with the requested optional fields. */
export function getIntrospectionQuery(options: IntrospectionOptions = {}): string {
  const description = options.descriptions === false ? '' : 'description';
  const inputDeprecated = options.inputValueDeprecation ? '(includeDeprecated: true)' : '';
  const directiveDeprecated = options.directiveDeprecation ? '(includeDeprecated: true)' : '';
  let typeRef = 'kind name';
  for (let depth = 0; depth < 9; depth++) typeRef = `kind name ofType { ${typeRef} }`;
  return `
    query IntrospectionQuery {
      __schema {
        ${options.schemaDescription ? description : ''}
        queryType { name }
        mutationType { name }
        subscriptionType { name }
        types { ...FullType }
        directives${directiveDeprecated} {
          name ${description} ${options.directiveIsRepeatable ? 'isRepeatable' : ''}
          ${options.directiveDeprecation ? 'isDeprecated deprecationReason' : ''}
          locations args${inputDeprecated} { ...InputValue }
        }
      }
    }
    fragment FullType on __Type {
      kind name ${description} ${options.specifiedByUrl ? 'specifiedByURL' : ''} ${options.oneOf ? 'isOneOf' : ''}
      fields(includeDeprecated: true) {
        name ${description} args${inputDeprecated} { ...InputValue }
        type { ...TypeRef } isDeprecated deprecationReason
      }
      inputFields${inputDeprecated} { ...InputValue }
      interfaces { ...TypeRef }
      enumValues(includeDeprecated: true) { name ${description} isDeprecated deprecationReason }
      possibleTypes { ...TypeRef }
    }
    fragment InputValue on __InputValue {
      name ${description} type { ...TypeRef } defaultValue
      ${options.inputValueDeprecation ? 'isDeprecated deprecationReason' : ''}
    }
    fragment TypeRef on __Type { ${typeRef} }
  `;
}
