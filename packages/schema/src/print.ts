import { Kind } from '@gqqql/ast';
import { print } from '@gqqql/printer';
import { scalarNames } from './builtins';
import type { Schema } from './model';

const builtins = new Set<string>(scalarNames);

export function printSchema(schema: Schema): string {
  const definitions = schema.document.definitions.filter(node =>
    node.kind !== Kind.ScalarType || !builtins.has(node.name),
  );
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
