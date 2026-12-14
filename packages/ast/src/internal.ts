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

export class ExecutableRoot extends ExecutableRecord {
  #seen = false;

  static observe(document: Document<ExecutableDefinition | TypeSystemDefinition>): boolean | undefined {
    if (!(#seen in document)) return;
    if (document.#seen) return true;
    document.#seen = true;
    return false;
  }
}

export const observeDocument = ExecutableRoot.observe;
