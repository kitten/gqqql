// @ref LLP 0015#decisions-2026-11-27
import { Kind, type Document } from '@gqqql/ast';
import { plan } from '@gqqql/execution';
import type { Schema } from '@gqqql/schema/internal';
import { validate, type ValidationOptions } from '@gqqql/validation';
import type { ScalarHooks } from '@gqqql/values';
import { denyIntrospection } from './admission';

const sha256Id = /^sha256:[0-9a-f]{64}$/;

async function verifyDigest(id: string, source: string): Promise<void> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (id !== 'sha256:' + hex) throw new TypeError('Trusted document SHA-256 does not match its source.');
}

export function registerTrustedDocuments(
  sources: ReadonlyMap<string, string>, schema: Schema, incrementalSchema: Schema, incremental: boolean,
  parse: (source: string) => Document,
  policy?: ValidationOptions, scalars?: ReadonlyMap<string, ScalarHooks>, denySchemaIntrospection = false,
): { sources: ReadonlyMap<string, string>; ready: Promise<void> | undefined } {
  const admitted = new Map<string, string>();
  const digests: [string, string][] = [];
  for (const [id, source] of sources) {
    if (typeof id !== 'string' || !id || typeof source !== 'string') {
      throw new TypeError('Trusted documents require nonempty string identifiers and string sources.');
    }
    if (id.startsWith('sha256:')) {
      if (!sha256Id.test(id)) throw new TypeError('Invalid trusted document SHA-256 identifier.');
      digests.push([id, source]);
    }
    const document = parse(source);
    const denied = denySchemaIntrospection && denyIntrospection(document);
    if (denied) throw new TypeError('Invalid trusted document: ' + denied.message);
    const operations = document.definitions.filter(definition => definition.kind === Kind.Operation);
    if (operations.length === 0) throw new TypeError('A trusted document requires at least one operation.');

    let standardValidated = false;
    let incrementalValidated = false;
    for (const operation of operations) {
      const useIncremental = incremental && operation.operation !== 'subscription';
      const activeSchema = useIncremental ? incrementalSchema : schema;
      if (useIncremental ? !incrementalValidated : !standardValidated) {
        const issues = validate(activeSchema, document, scalars?.size ? { scalars } : undefined);
        if (issues.length) throw new TypeError('Invalid trusted document: ' + issues[0].message);
        if (policy) {
          const issues = validate(activeSchema, document, policy);
          if (issues.length) throw new TypeError('Invalid trusted document: ' + issues[0].message);
        }
        if (useIncremental) incrementalValidated = true;
        else standardValidated = true;
      }
      plan(activeSchema, document, operation.name);
    }
    admitted.set(id, source);
  }

  const ready = digests.length ? Promise.all(digests.map(([id, source]) => verifyDigest(id, source))).then(() => {}) : undefined;
  void ready?.catch(() => {});
  return { sources: admitted, ready };
}
