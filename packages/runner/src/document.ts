// @ref LLP 0016#decisions
import { EMPTY, type Document } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { literalLocations } from '@gqqql/query-parser';
import { schemaProfile, type Schema } from '@gqqql/schema';
import { validate } from '@gqqql/validation';
import { prepareLiteralCoercion, type ScalarHooks } from '@gqqql/values';

export function checkScalarDocument(schema: Schema, document: Document, source: string, hooks: ReadonlyMap<string, ScalarHooks>) {
  const literals = prepareLiteralCoercion(hooks);
  const locationOf = literalLocations(source, document, schemaProfile(schema)?.fragmentArguments);
  const issues = validate(schema, document, {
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
export let validateStandard: (schema: Schema, document: Document) => readonly ErrorRecord[];

class CachedDocument implements Document {
  readonly kind: Document['kind'];
  readonly definitions: Document['definitions'];
  #validatedSchema?: WeakRef<Schema>;

  constructor(document: Document, origin: object) {
    if (origin !== parsedByRunner) throw new TypeError('Expected a runner-owned document.');
    freezeTree(document.definitions);
    this.kind = document.kind;
    this.definitions = document.definitions;
    Object.freeze(this);
  }

  static {
    validateStandard = (schema, document) => {
      if (!(#validatedSchema in document)) return validate(schema, document);
      if (document.#validatedSchema?.deref() === schema) return EMPTY;
      const issues = validate(schema, document);
      if (!issues.length) document.#validatedSchema = new WeakRef(schema);
      return issues;
    };
  }
}

export function cacheableDocument(document: Document): Document {
  return new CachedDocument(document, parsedByRunner);
}

export function createParseFIFO(parse: (source: string) => Document): (source: string) => Document {
  const documents = new Map<string, Document | null>();
  let oldest: MapIterator<string> | undefined;
  return source => {
    const cached = documents.get(source);
    if (cached) return cached;
    const document = parse(source);
    if (cached === null) {
      const reusable = cacheableDocument(document);
      documents.set(source, reusable);
      return reusable;
    }
    if (documents.size === 256) documents.delete((oldest ??= documents.keys()).next().value!);
    documents.set(source, null);
    return document;
  };
}
