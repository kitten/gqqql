// @ref LLP 0016#decisions
import { EMPTY, type Document } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { literalLocations } from '@gqqql/query-parser/internal';
import { schemaProfile, type Schema } from '@gqqql/schema/internal';
import { type ScalarHooks } from '@gqqql/values';
import { prepareLiteralCoercion } from '@gqqql/values/internal';
import { validateAdmission } from './admission';
import type { ResolvedSecurity } from './security';

export function checkScalarDocument(
  schema: Schema, document: Document, source: string, hooks: ReadonlyMap<string, ScalarHooks>, policy: ResolvedSecurity,
) {
  const literals = prepareLiteralCoercion(hooks);
  const locationOf = literalLocations(source, document, schemaProfile(schema)?.fragmentArguments);
  const issues = validateAdmission(schema, document, policy, {
    literalCoercion: literals.check,
    literalError(issue, literal) {
      const location = locationOf(literal);
      return location ? { ...issue, locations: [location] } : issue;
    },
  });
  return { issues, scalars: literals.scalars };
}

const development = typeof process !== 'undefined' && process.env.NODE_ENV === 'development';

function freezeTree(root: Document): void {
  const pending: object[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    for (const child of Array.isArray(node) ? node : Object.values(node)) {
      if (child !== null && typeof child === 'object' && child !== EMPTY) pending.push(child);
    }
    Object.freeze(node);
  }
}

const maxBytes = 8 * 1024 * 1024;
function sourceBytes(source: string) {
  let bytes = source.length;
  if (bytes > maxBytes || !/[^\x00-\x7f]/.test(source)) return bytes;
  for (let i = 0; i < source.length; i++) {
    const point = source.codePointAt(i)!;
    if (point > 0xffff) i++;
    bytes += point < 0x80 ? 0 : point < 0x800 ? 1 : 2;
  }
  return bytes;
}

export const standardValidationHit: readonly ErrorRecord[] = Object.freeze([]);

// NOTE(@kitten): Install private proof on the parser root itself, retaining its packed bounds.
class Parsed implements Document {
  declare readonly kind: Document['kind'];
  declare readonly definitions: Document['definitions'];
  constructor(document: Document) { return document; }
}

export class CachedDocument extends Parsed {
  #validatedSchema?: WeakRef<Schema>;
  #source: string;
  #policy: ResolvedSecurity;
  #bytes: number;

  constructor(document: Document, source: string, policy: ResolvedSecurity, bytes = 0) {
    super(document);
    this.#source = source;
    this.#policy = policy;
    this.#bytes = bytes;
    if (development) freezeTree(document);
  }

  static createParseFIFO(parse: (source: string) => Document, policy: ResolvedSecurity): (source: string) => Document {
    const documents = new Map<string, CachedDocument>();
    let oldest: MapIterator<CachedDocument> | undefined;
    let retained = 0;
    return source => {
      const cached = documents.get(source);
      if (cached) return cached;
      const document = parse(source);
      const bytes = sourceBytes(source);
      if (bytes > maxBytes) return document;
      const entry = new CachedDocument(document, source, policy, bytes);
      while (documents.size === 256 || retained + bytes > maxBytes) {
        const evicted = (oldest ??= documents.values()).next().value!;
        retained -= evicted.#bytes;
        documents.delete(evicted.#source);
      }
      documents.set(source, entry);
      retained += bytes;
      return entry;
    };
  }

  static provenDocument(document: Document, source: string, policy: ResolvedSecurity) {
    return typeof document === 'object' && document !== null &&
      #policy in document && document.#policy === policy && document.#source === source;
  }

  static validateStandard(schema: Schema, document: Document, policy: ResolvedSecurity, recipes = false): readonly ErrorRecord[] {
    if (!(#policy in document) || document.#policy !== policy) return validateAdmission(schema, document, policy);
    if (document.#validatedSchema?.deref() === schema) return recipes ? standardValidationHit : EMPTY;
    const issues = validateAdmission(schema, document, policy);
    if (!issues.length) document.#validatedSchema = new WeakRef(schema);
    return issues;
  }
}
