// @ref LLP 0016#decisions
import { EMPTY, type Document } from '@gqqql/ast';
import type { ErrorRecord } from '@gqqql/errors';
import { literalLocations } from '@gqqql/query-parser/internal';
import { schemaProfile, type Schema } from '@gqqql/schema/internal';
import { type ScalarHooks } from '@gqqql/values';
import { prepareLiteralCoercion } from '@gqqql/values/internal';
import { specifiedRules, validate, type ValidationOptions, type ValidationRule } from '@gqqql/validation';
import { ruleCompletion } from '@gqqql/validation/internal';
import type { ResolvedSecurity } from './security';

const scalarRules = [specifiedRules.valuesOfCorrectType];

export function scalarValidation(
  schema: Schema, document: Document, source: string, hooks: ReadonlyMap<string, ScalarHooks>,
) {
  const literals = prepareLiteralCoercion(hooks);
  const locationOf = literalLocations(source, document, schemaProfile(schema)?.fragmentArguments);
  return {
    get scalars() { return literals.scalars; },
    literalCoercion: literals.check,
    literalError(issue, literal) {
      const location = locationOf(literal);
      return location ? { ...issue, locations: [location] } : issue;
    },
  } satisfies ValidationOptions;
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
  #validatedSchema?: WeakMap<Schema, true | NonNullable<ValidationOptions[typeof ruleCompletion]>>;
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

  static validateStandard(
    schema: Schema, document: Document, policy: ResolvedSecurity, recipes = false,
    additionalRules?: readonly ValidationRule[], literals?: ValidationOptions,
  ): readonly ErrorRecord[] {
    const owned = #policy in document && document.#policy === policy ? document : undefined;
    const prior = owned && owned.#validatedSchema?.get(schema);
    const standard = prior === true || prior?.standard === true;
    if (standard && !literals && (!additionalRules || prior !== true && additionalRules.every(rule => prior.rules.has(rule)))) {
      return recipes ? standardValidationHit : EMPTY;
    }
    if (!additionalRules && !literals) {
      const issues = validate(schema, document, policy.validation);
      if (owned && !issues.length && policy.validation.maxErrors !== 0) (owned.#validatedSchema ??= new WeakMap()).set(schema, true);
      return issues;
    }
    const completion = owned && (prior && prior !== true ? prior : { standard, rules: new WeakSet<ValidationRule>() });
    const issues = validate(schema, document, {
      ...policy.validation, ...literals, additionalRules, [ruleCompletion]: completion,
      rules: standard && literals ? scalarRules : undefined,
    });
    if (owned && completion) (owned.#validatedSchema ??= new WeakMap()).set(schema, completion);
    return issues;
  }
}
