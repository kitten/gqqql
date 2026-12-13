import { admissionBoundsOf, parserAdmissionBounds, type AdmissionDocument } from '@gqqql/query-parser/internal';
// @ref LLP 0016#decisions
import { EMPTY, type Document } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { parse } from '@gqqql/query-parser';
import { literalLocations, parseBounded, parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { schemaProfile, type Schema } from '@gqqql/schema/internal';
import { type ScalarHooks } from '@gqqql/values';
import { prepareLiteralCoercion } from '@gqqql/values/internal';
import { validateAdmission } from './admission';
import type { ResolvedSecurity } from './security';

export function openParser({ limits, validation }: ResolvedSecurity, fragmentArguments: boolean): (source: string) => Document {
  if (limits.maxSourceCodeUnits === Infinity && limits.maxTokens === Infinity && limits.maxSyntaxNesting === Infinity) {
    return fragmentArguments ? parseWithFragmentArguments : parse;
  }
  const trackBounds = validation.admission !== undefined;
  return source => parseBounded(source, limits, fragmentArguments, trackBounds);
}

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

function freezeTree(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeTree(child);
  Object.freeze(value);
}

const parsedByRunner = {};
export const standardValidationHit: readonly ErrorRecord[] = Object.freeze([]);
export let validateStandard: (schema: Schema, document: Document, policy: ResolvedSecurity, recipes?: boolean) => readonly ErrorRecord[];
export let provenDocument: (document: Document, source: string, policy: ResolvedSecurity) => boolean;

class CachedDocument implements Document {
  readonly kind: Document['kind'];
  readonly definitions: Document['definitions'];
  readonly [parserAdmissionBounds]: AdmissionDocument[typeof parserAdmissionBounds];
  #validatedSchema?: WeakRef<Schema>;
  #source: string;
  #policy: ResolvedSecurity;

  constructor(document: Document, origin: object, source: string, policy: ResolvedSecurity) {
    if (origin !== parsedByRunner) throw new TypeError('Expected a runner-owned document.');
    freezeTree(document.definitions);
    this.kind = document.kind;
    this.definitions = document.definitions;
    this[parserAdmissionBounds] = admissionBoundsOf(document);
    this.#source = source;
    this.#policy = policy;
    Object.freeze(this);
  }

  static {
    provenDocument = (document, source, policy) =>
      typeof document === 'object' && document !== null &&
      #policy in document && document.#policy === policy && document.#source === source;
    validateStandard = (schema, document, policy, recipes = false) => {
      if (!(#policy in document) || document.#policy !== policy) return validateAdmission(schema, document, policy);
      const stamp = document.#validatedSchema;
      if (stamp?.deref() === schema) return recipes ? standardValidationHit : EMPTY;
      const issues = validateAdmission(schema, document, policy);
      if (!issues.length) document.#validatedSchema = new WeakRef(schema);
      return issues;
    };
  }
}

export function cacheableDocument(document: Document, source: string, policy: ResolvedSecurity): Document {
  return new CachedDocument(document, parsedByRunner, source, policy);
}

export function createParseFIFO(parse: (source: string) => Document, policy: ResolvedSecurity): (source: string) => Document {
  const documents = new Map<string, Document | null>();
  let oldest: MapIterator<string> | undefined;
  return source => {
    const cached = documents.get(source);
    if (cached) return cached;
    const document = parse(source);
    if (cached === null) {
      const reusable = cacheableDocument(document, source, policy);
      documents.set(source, reusable);
      return reusable;
    }
    if (documents.size === 256) documents.delete((oldest ??= documents.keys()).next().value!);
    documents.set(source, null);
    return document;
  };
}
