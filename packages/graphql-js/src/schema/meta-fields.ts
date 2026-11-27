import { introspectSchema, introspectType, schemaFromConfig } from '@gqqql/schema';
import { GraphQLString } from './builtins';
import { toNativeSchema, wrapSchema, type GraphQLSchema } from './schema';
import { GraphQLNonNull, type GraphQLField, type GraphQLObjectType } from './types';

let introspection: GraphQLSchema | undefined;
function introspectionType(name: string) {
  introspection ??= wrapSchema(schemaFromConfig({ types: [] }));
  return introspection.getType(name) as GraphQLObjectType;
}

let schemaType: GraphQLField['type'] | undefined;

export const SchemaMetaFieldDef: GraphQLField = {
  name: '__schema', get type() { return schemaType ??= new GraphQLNonNull(introspectionType('__Schema')); }, args: [],
  extensions: Object.create(null), resolve: (_source, _args, _context, info) =>
    introspectSchema(toNativeSchema(info.schema)),
};
export const TypeMetaFieldDef: GraphQLField = {
  name: '__type', get type() { return introspectionType('__Type'); },
  args: [{ name: 'name', type: new GraphQLNonNull(GraphQLString), defaultValue: undefined, extensions: Object.create(null) }],
  extensions: Object.create(null), resolve: (_source, args, _context, info) =>
    introspectType(toNativeSchema(info.schema), args.name),
};
export const TypeNameMetaFieldDef: GraphQLField = {
  name: '__typename', type: new GraphQLNonNull(GraphQLString), args: [],
  extensions: Object.create(null), resolve: (_source, _args, _context, info) => info.parentType.name,
};
