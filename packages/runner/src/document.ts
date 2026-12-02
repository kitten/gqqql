// @ref LLP 0016#decisions
import { EMPTY, type Document, type Operation } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { literalLocations, parse, parseBounded, parseWithFragmentArguments } from '@gqqql/query-parser';
import { schemaProfile, type Schema } from '@gqqql/schema';
import { prepareLiteralCoercion, type ScalarHooks } from '@gqqql/values';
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
const parserAdmissionBounds = Symbol.for('gqqql.parser.admissionBounds');
export const standardValidationHit: readonly ErrorRecord[] = Object.freeze([]);
export let validateStandard: (schema: Schema, document: Document, policy: ResolvedSecurity, recipes?: boolean) => readonly ErrorRecord[];
export let provenDocument: (document: Document, source: string, policy: ResolvedSecurity) => boolean;
export let recipeOwner: (document: Document) => RecipeStamp;

class CachedDocument implements Document {
  readonly kind: Document['kind'];
  readonly definitions: Document['definitions'];
  readonly [parserAdmissionBounds]: number | undefined;
  #validatedSchema?: WeakRef<Schema>;
  #source: string;
  #policy: ResolvedSecurity;

  constructor(document: Document, origin: object, source: string, policy: ResolvedSecurity) {
    if (origin !== parsedByRunner) throw new TypeError('Expected a runner-owned document.');
    freezeTree(document.definitions);
    this.kind = document.kind;
    this.definitions = document.definitions;
    this[parserAdmissionBounds] = (document as Document & { readonly [parserAdmissionBounds]?: number })[parserAdmissionBounds];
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
      if (stamp?.deref() === schema) {
        if (!recipes) return EMPTY;
        const owner = stamp instanceof RecipeStamp ? stamp : (document.#validatedSchema = new RecipeStamp(schema));
        return owner.admitsRecipe() ? standardValidationHit : EMPTY;
      }
      const issues = validateAdmission(schema, document, policy);
      if (!issues.length) document.#validatedSchema = new WeakRef(schema);
      return issues;
    };
    recipeOwner = document => {
      if (#validatedSchema in document && document.#validatedSchema instanceof RecipeStamp) return document.#validatedSchema;
      throw new TypeError('Expected an admitted recipe stamp.');
    };
  }
}

export class RecipeStamp extends WeakRef<Schema> {
  #hits = 0;
  #recipe?: { readonly operation: Operation; readonly value: unknown };

  admitsRecipe(): boolean {
    return this.#hits >= 3 || ++this.#hits >= 3;
  }

  readRecipe<Template, Recipe>(
    schema: Schema, operation: Operation, build: (template: Template) => Recipe | undefined, template: Template,
  ): Recipe | undefined {
    if (this.deref() !== schema) return;
    const previous = this.#recipe;
    if (previous) {
      return previous.operation === operation ? previous.value as Recipe | undefined : undefined;
    }
    const value = build(template);
    this.#recipe = Object.freeze({ operation, value });
    return value;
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
