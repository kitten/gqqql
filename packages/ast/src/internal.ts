// @ref LLP 0003#ast-shape
import { Kind } from './kind';
import type { Document, ExecutableDefinition, TypeSystemDefinition } from './index';

class ExecutableRecord implements Document {
  declare readonly kind: typeof Kind.Document;
  declare readonly definitions: readonly ExecutableDefinition[];

  constructor(definitions: readonly ExecutableDefinition[]) {
    return { kind: Kind.Document, definitions };
  }
}

// @ref LLP 0017#profile-boundaries
export class ParsedRoot extends ExecutableRecord {
  readonly #fragmentArguments: boolean;

  constructor(definitions: readonly ExecutableDefinition[], fragmentArguments: boolean) {
    super(definitions);
    this.#fragmentArguments = fragmentArguments;
  }

  static fragmentArguments(document: Document<ExecutableDefinition | TypeSystemDefinition>): boolean | undefined {
    if (#fragmentArguments in document) return document.#fragmentArguments;
  }
}

export class ExecutableRoot extends ParsedRoot {
  #seen = false;

  static observe(document: Document<ExecutableDefinition | TypeSystemDefinition>): boolean | undefined {
    if (!(#seen in document)) return;
    if (document.#seen) return true;
    document.#seen = true;
    return false;
  }
}

export const observeDocument = ExecutableRoot.observe;
