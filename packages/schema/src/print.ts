import { Kind } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { scalarNames } from './builtins';
import type { Schema } from './model';

const builtins = new Set<string>(scalarNames);

export function printSchema(schema: Schema): string {
  const roots = [['query', 'Query'], ['mutation', 'Mutation'], ['subscription', 'Subscription']] as const;
  const implicitRoots = roots.every(([operation, name]) =>
    schema.types.has(name) ? schema.roots[operation] === name : schema.roots[operation] === undefined,
  );
  const definitions = schema.document.definitions.filter(node => {
    if (node.kind === Kind.ScalarType) return !builtins.has(node.name);
    if (node.kind === Kind.Schema) return !implicitRoots || node.description !== null || node.directives.length > 0;
    return true;
  });
  // Built-in definitions are implicit, but their explicit extensions belong in SDL.
  for (const node of schema.source.definitions) {
    if (node.kind === Kind.ScalarType && node.extension && builtins.has(node.name)) {
      definitions.push(node);
    } else if (node.kind === Kind.DirectiveDefinition && node.extension && schema.directives.get(node.name)?.builtin &&
        !schema.document.definitions.some(definition => definition.kind === Kind.DirectiveDefinition && definition.name === node.name)) {
      definitions.push(node);
    }
  }
  return print({ kind: Kind.SchemaDocument, definitions });
}
