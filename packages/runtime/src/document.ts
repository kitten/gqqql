// @ref LLP 0016#decisions
import { EMPTY, type Document } from '@gqqql/ast';
import { sharedArray } from '@gqqql/ast/internal';
import type { ErrorRecord } from '@gqqql/errors';
import { prepareTrustedOperation } from '@gqqql/execution/internal';
import type { Schema } from '@gqqql/schema/internal';
import { specifiedRules, type ValidationRule } from '@gqqql/validation';
import {
  ruleCompletion,
  standardPass,
  validate,
  type ValidationOptions,
} from '@gqqql/validation/internal';
import { InputPlan, inputPlan, type EnumMappings } from '@gqqql/values/internal';
import type { ResolvedSecurity } from './security';

const scalarRules = [specifiedRules.valuesOfCorrectType];
type Completion = NonNullable<ValidationOptions[typeof ruleCompletion]> & { inputs?: InputPlan };

const development = globalThis.process?.env?.NODE_ENV === 'development';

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

export const maxDocuments = 256;
const maxBytes = 8 * 1024 * 1024;
function sourceBytes(source: string) {
  let bytes = source.length;
  if (bytes > maxBytes) return bytes;

  const first = source.search(/[^\x00-\x7f]/);
  if (first < 0) return bytes;
  for (let i = first; i < source.length && bytes <= maxBytes; i++) {
    const point = source.codePointAt(i)!;
    if (point > 0xffff) i++;
    bytes += point < 0x80 ? 0 : point < 0x800 ? 1 : 2;
  }

  return bytes;
}

export const standardValidationHit: readonly ErrorRecord[] = sharedArray([]);

// NOTE(@kitten): Install private proof on the parser root itself, retaining its packed bounds.
class Parsed implements Document {
  declare readonly kind: Document['kind'];
  declare readonly definitions: Document['definitions'];
  constructor(document: Document) {
    return document;
  }
}

export class CachedDocument extends Parsed {
  #validatedSchema?: WeakMap<Schema, true | Completion>;
  #source: string;
  #policy: symbol;
  #bytes: number;
  #chances = 0;

  constructor(document: Document, source: string, policy: ResolvedSecurity, bytes = 0) {
    super(document);
    this.#source = source;
    this.#policy = policy.identity;
    this.#bytes = bytes;
    if (development) freezeTree(document);
  }

  static createParseFIFO(parse: (source: string) => Document, policy: ResolvedSecurity) {
    const documents = new Map<string, CachedDocument>();
    let oldest: MapIterator<CachedDocument> | undefined;
    let retained = 0;
    function read(source: string): Document {
      const cached = documents.get(source);
      if (cached) return cached;

      const document = parse(source);
      const bytes = sourceBytes(source);
      if (bytes > maxBytes) return document;

      const entry = new CachedDocument(document, source, policy, bytes);
      let remaining = documents.size;
      while (documents.size === maxDocuments || retained + bytes > maxBytes) {
        const candidate = (oldest ??= documents.values()).next().value!;
        documents.delete(candidate.#source);
        if (remaining-- > 0 && candidate.#chances && candidate.#bytes + bytes <= maxBytes) {
          candidate.#chances--;
          documents.set(candidate.#source, candidate);
        } else retained -= candidate.#bytes;
      }

      documents.set(source, entry);
      retained += bytes;
      return entry;
    }

    read.prepare = (source: string, document: Document, schema: Schema) => {
      if (documents.size === maxDocuments || documents.has(source)) return;

      const bytes = sourceBytes(source);
      if (retained + bytes > maxBytes) return;

      const entry = new CachedDocument(document, source, policy, bytes);
      prepareTrustedOperation(schema, entry);
      documents.set(source, entry);
      retained += bytes;
    };
    return read;
  }

  static provenDocument(document: Document, source: string, policy: ResolvedSecurity) {
    return (
      typeof document === 'object' &&
      document !== null &&
      #policy in document &&
      document.#policy === policy.identity &&
      document.#source === source
    );
  }

  static validateStandard(
    schema: Schema,
    document: Document,
    policy: ResolvedSecurity,
    recipes: boolean,
    additionalRules?: readonly ValidationRule[],
    parameters?: { [inputPlan]?: InputPlan },
    scalars?: ValidationOptions['scalars'],
    maskLiteralErrors?: boolean,
    enums?: EnumMappings,
  ): readonly ErrorRecord[] {
    const owned =
      #policy in document && document.#policy === policy.identity ? document : undefined;
    const proofs = owned && owned.#validatedSchema;
    const prior = proofs?.get(schema);
    const standard = prior === true || prior?.standard === true;
    const previous = prior && prior !== true ? prior : undefined;
    const cached = previous?.inputs;
    const inputs = cached?.scalars === scalars && cached?.enums === enums ? cached : undefined;
    const prepare = scalars?.size && !inputs ? new InputPlan(scalars, enums) : undefined;
    if (parameters && (prepare || inputs)) parameters[inputPlan] = prepare ?? inputs;
    if (
      standard &&
      !prepare &&
      (!additionalRules || (previous && additionalRules.every(rule => previous.rules.has(rule))))
    ) {
      if (enums && !inputs && parameters) {
        const plan = new InputPlan(scalars, enums);
        parameters[inputPlan] = plan;
        if (previous) previous.inputs = plan;
        else proofs!.set(schema, { standard, rules: new WeakSet(), inputs: plan });
      }
      if (owned && owned.#bytes) owned.#chances = 3;
      return recipes ? standardValidationHit : EMPTY;
    }
    if (!additionalRules && !prepare) {
      const issues = validate(schema, document, policy.validation);
      if (owned && issues === standardPass) {
        (owned.#validatedSchema ??= new WeakMap()).set(schema, true);
      }
      return issues;
    }
    const completion: Completion | undefined =
      owned && (previous ?? { standard, rules: new WeakSet<ValidationRule>() });
    const issues = validate(schema, document, {
      ...policy.validation,
      additionalRules,
      [ruleCompletion]: completion,
      scalars: prepare?.scalars,
      maskLiteralErrors,
      [inputPlan]: prepare,
      rules: standard && prepare ? scalarRules : undefined,
    });
    if (owned && completion) {
      if (prepare && !issues.length && completion.standard) completion.inputs = prepare;
      (owned.#validatedSchema ??= new WeakMap()).set(schema, completion);
    }
    return issues;
  }
}
