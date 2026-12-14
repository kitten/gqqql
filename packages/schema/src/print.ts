import { Kind, type TypeSystemDefinition } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { scalarNames } from './builtins';
import { effectiveDefinitions, extensions, isImplicit, schemaDefinition } from './definitions';
import type { Schema } from './model';

const builtins = new Set<string>(scalarNames);

export const printSchema: (schema: Schema) => string = printSchemaFiltered;

export function printSchemaFiltered(schema: Schema, include?: (definition: TypeSystemDefinition) => boolean): string {
  const roots = [['query', 'Query'], ['mutation', 'Mutation'], ['subscription', 'Subscription']] as const;
  const implicitRoots = roots.every(([operation, name]) =>
    schema.types.has(name) ? schema.roots[operation] === name : schema.roots[operation] === undefined,
  );
  const definitions: TypeSystemDefinition[] = [];
  for (const node of effectiveDefinitions(schema)) {
    if (node.kind === Kind.ScalarType && builtins.has(node.name)) continue;
    if (node.kind !== Kind.Schema || !implicitRoots || node.description !== null || node.directives.length) definitions.push(node);
  }
  if (definitions[0]?.kind !== Kind.Schema && (!implicitRoots || schema.description !== null)) {
    const root = schemaDefinition(schema);
    if (root) definitions.unshift(root);
  }
  for (const node of extensions(schema)) {
    if (node.kind === Kind.ScalarType && builtins.has(node.name)) definitions.push(node);
    if (node.kind === Kind.DirectiveDefinition) {
      const directive = schema.directives.get(node.name);
      if (directive && isImplicit(directive)) definitions.push(node);
    }
  }
  return print({ kind: Kind.SchemaDocument, definitions: include ? definitions.filter(include) : definitions });
}
