// @ref LLP 0018#admission-pipeline
import { Kind, type Document } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';

const introspectionDenied: ErrorRecord = {
  message: 'GraphQL introspection is disabled.',
  extensions: { code: 'INTROSPECTION_DISABLED' },
};

function isIntrospection(name: string): boolean {
  return name === '__schema' || name === '__type';
}

export function denyIntrospection(document: Document): ErrorRecord | undefined {
  const pending = document.definitions.map(definition => definition.selectionSet);
  while (pending.length) {
    for (const node of pending.pop()!.selections) {
      if (node.kind === Kind.FragmentSpread) continue;
      if (node.kind === Kind.Field && isIntrospection(node.name)) return introspectionDenied;
      if (node.selectionSet) pending.push(node.selectionSet);
    }
  }
}
