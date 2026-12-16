import { Kind, type TypeSystemDefinition } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { scalarNames } from './builtins';
import { schemaForUse } from './build';
import {
  effectiveDefinitions,
  forEachExtension,
  hasDefaultRoots,
  isImplicit,
  schemaDefinition,
} from './definitions';
import type { Schema } from './model';

/** Renders the effective schema definitions as SDL. */
export const printSchema: (schema: Schema) => string = printSchemaFiltered;

export function printSchemaFiltered(
  schema: Schema,
  include?: (definition: TypeSystemDefinition) => boolean,
): string {
  schema = schemaForUse(schema);
  const implicitRoots = hasDefaultRoots(schema);
  const definitions: TypeSystemDefinition[] = [];
  for (const node of effectiveDefinitions(schema)) {
    if (node.kind === Kind.ScalarType && scalarNames.has(node.name)) continue;
    if (
      node.kind !== Kind.Schema ||
      !implicitRoots ||
      node.description !== null ||
      node.directives.length
    ) {
      definitions.push(node);
    }
  }

  if (definitions[0]?.kind !== Kind.Schema && (!implicitRoots || schema.description !== null)) {
    const root = schemaDefinition(schema);
    if (root) definitions.unshift(root);
  }
  forEachExtension(schema, node => {
    if (node.kind === Kind.ScalarType && scalarNames.has(node.name)) definitions.push(node);
    if (node.kind === Kind.DirectiveDefinition) {
      const directive = schema.directives.get(node.name);
      if (directive && isImplicit(schema, directive)) definitions.push(node);
    }
  });
  return print({
    kind: Kind.SchemaDocument,
    definitions: include ? definitions.filter(include) : definitions,
  });
}
