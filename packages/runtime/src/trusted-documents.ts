// @ref LLP 0015#runner-admission-policy
import { Kind, type Document } from '@gqqql/ast';
import type { Schema } from '@gqqql/schema/internal';
import type { ValidationRule } from '@gqqql/validation';
import { validate } from '@gqqql/validation/internal';
import type { ScalarHooks } from '@gqqql/values';
import type { AbortWatcher } from './transport';
import { denyIntrospection } from './admission';

const sha256Id = /^sha256:[0-9a-f]{64}$/;

async function verifyDigest(id: string, source: string): Promise<void> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  if (id !== 'sha256:' + hex) {
    throw new TypeError('Trusted document SHA-256 does not match its source.');
  }
}

export function registerTrustedDocuments(
  sources: ReadonlyMap<string, string>,
  schema: Schema,
  incrementalSchema: Schema,
  incremental: boolean,
  parse: (source: string) => Document,
  additionalRules?: readonly ValidationRule[],
  scalars?: ReadonlyMap<string, ScalarHooks>,
  denySchemaIntrospection = false,
  prepare?: (source: string, document: Document, schema: Schema) => void,
): TrustedRegistry {
  const admitted = new Map<string, string>();
  const digests: [string, string][] = [];
  for (const [id, source] of sources) {
    if (typeof id !== 'string' || !id || typeof source !== 'string') {
      throw new TypeError(
        'Trusted documents require nonempty string identifiers and string sources.',
      );
    }
    if (id.startsWith('sha256:')) {
      if (!sha256Id.test(id)) throw new TypeError('Invalid trusted document SHA-256 identifier.');
      digests.push([id, source]);
    }
    const document = parse(source);
    const denied = denySchemaIntrospection && denyIntrospection(document);
    if (denied) throw new TypeError('Invalid trusted document: ' + denied.message);

    let firstSchema: Schema | undefined;
    for (const operation of document.definitions) {
      if (operation.kind !== Kind.Operation) continue;

      const active =
        incremental && operation.operation !== 'subscription' ? incrementalSchema : schema;
      if (active === firstSchema) continue;

      const issues = validate(active, document, { scalars, additionalRules });
      if (issues.length) throw new TypeError('Invalid trusted document: ' + issues[0].message);
      if (firstSchema) break;
      firstSchema = active;
      if (!incremental) break;
    }

    if (!firstSchema) throw new TypeError('A trusted document requires at least one operation.');
    prepare?.(source, document, firstSchema);
    admitted.set(id, source);
  }

  return new TrustedRegistry(admitted, digests);
}

class TrustedRegistry {
  ready?: Promise<void>;
  private waiters?: Set<() => void>;

  constructor(
    readonly sources: ReadonlyMap<string, string>,
    digests: [string, string][],
  ) {
    if (!digests.length) return;
    this.waiters = new Set();
    this.ready = Promise.all(digests.map(([id, source]) => verifyDigest(id, source))).then(() => {
      this.ready = undefined;
    });
    const finish = () => {
      const waiters = this.waiters!;
      this.waiters = undefined;
      for (const resume of waiters) resume();
    };
    void this.ready.then(finish, finish);
  }

  // @ref LLP 0015#runner-admission-policy
  wait(signal?: AbortWatcher): Promise<void> | undefined {
    if (signal?.aborted) throw signal.reason;
    const waiters = this.waiters;
    if (!signal || !waiters) return this.ready;
    const watcher = signal instanceof AbortSignal ? AbortSignal.any([signal]) : signal;
    return new Promise<void>((resolve, reject) => {
      const cancel = () => {
        waiters.delete(resume);
        reject(signal.reason);
      };
      const resume = () => {
        watcher.removeEventListener('abort', cancel);
        resolve(this.ready);
      };
      waiters.add(resume);
      watcher.addEventListener('abort', cancel, { once: true });
    });
  }
}
