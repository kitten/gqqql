// @ref LLP 0018#admission-pipeline
import { EMPTY, Kind, type Document } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import type { Schema } from '@gqqql/schema/internal';
import { validate, type ValidationOptions } from '@gqqql/validation';
import type { ResolvedSecurity } from './security';

const introspectionDenied: ErrorRecord = {
  message: 'GraphQL introspection is disabled.', extensions: { code: 'INTROSPECTION_DISABLED' },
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

export function validateAdmission(
  schema: Schema, document: Document, policy: ResolvedSecurity, options?: ValidationOptions,
): readonly ErrorRecord[] {
  return validate(schema, document, options ? { ...options, ...policy.validation } : policy.validation);
}

export function validateAdditional(
  schema: Schema, document: Document, policy: ResolvedSecurity, rules: ValidationOptions | undefined,
): readonly ErrorRecord[] {
  return rules ? validate(schema, document, { ...rules, maxErrors: policy.limits.maxValidationErrors }) : EMPTY;
}
