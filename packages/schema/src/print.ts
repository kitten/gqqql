import { EMPTY, Kind, type TypeSystemDefinition } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { scalarNames } from './builtins';
import { definitionViewsKey, schemaDocumentDefinitions, sourceDefinitions, type Schema } from './model';

const builtins = new Set<string>(scalarNames);

export const printSchema: (schema: Schema) => string = printSchemaFiltered;

export function printSchemaFiltered(schema: Schema, include?: (definition: TypeSystemDefinition) => boolean): string {
  const roots = [['query', 'Query'], ['mutation', 'Mutation'], ['subscription', 'Subscription']] as const;
  const implicitRoots = roots.every(([operation, name]) =>
    schema.types.has(name) ? schema.roots[operation] === name : schema.roots[operation] === undefined,
  );
  const native = definitionViewsKey in schema;
  let hasSchema = false;
  const definitions = schemaDocumentDefinitions(schema).filter(node => {
    if (node.kind === Kind.ScalarType) return !builtins.has(node.name);
    if (node.kind === Kind.Schema) {
      hasSchema = true;
      return !implicitRoots || node.description !== null || node.directives.length > 0;
    }
    return true;
  });
  if (native && !hasSchema && (!implicitRoots || schema.description !== null)) definitions.unshift({
    kind: Kind.Schema, extension: false,
    description: schema.description === null ? null : { kind: Kind.String, value: schema.description, block: false },
    directives: EMPTY,
    operations: roots.flatMap(([operation]) => {
      const type = schema.roots[operation];
      return type === undefined ? [] : [{ kind: Kind.RootOperation, operation, type }];
    }),
  });
  for (const node of sourceDefinitions(schema)) {
    if (node.kind === Kind.ScalarType && node.extension && builtins.has(node.name)) {
      definitions.push(node);
    } else if (node.kind === Kind.DirectiveDefinition && node.extension && schema.directives.get(node.name)?.builtin &&
        !schemaDocumentDefinitions(schema).some(definition => definition.kind === Kind.DirectiveDefinition && definition.name === node.name)) {
      definitions.push(node);
    }
  }
  return print({ kind: Kind.SchemaDocument, definitions: include ? definitions.filter(include) : definitions });
}
