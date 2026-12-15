// @ref LLP 0003#ast-shape
import { Kind } from './kind';
import type { Document, ExecutableDefinition, TypeSystemDefinition } from './index';

const development = typeof process !== 'undefined' && process.env.NODE_ENV === 'development';

export function sharedArray<T>(items: readonly T[]): readonly T[] {
  if (development) Object.freeze(items);
  return items;
}

class ExecutableRecord implements Document {
  declare readonly kind: typeof Kind.Document;
  declare readonly definitions: readonly ExecutableDefinition[];

  constructor(definitions: readonly ExecutableDefinition[]) {
    return { kind: Kind.Document, definitions };
  }
}

// @ref LLP 0017#profile-boundaries
export const fragmentArguments = 1;
export const incrementalDelivery = 2;

export class ParsedRoot extends ExecutableRecord {
  readonly #features: number;

  constructor(definitions: readonly ExecutableDefinition[], features: number) {
    super(definitions);
    this.#features = features;
  }

  static fragmentArguments(document: Document<ExecutableDefinition | TypeSystemDefinition>): boolean | undefined {
    if (#features in document) return (document.#features & fragmentArguments) !== 0;
  }

  static incrementalDelivery(document: Document<ExecutableDefinition | TypeSystemDefinition>): boolean | undefined {
    if (#features in document) return (document.#features & incrementalDelivery) !== 0;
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

// @ref LLP 0006#design-notes
export const maxParserNesting = 256;

export const trueValue = { kind: Kind.Boolean, value: true } as const;
export const falseValue = { kind: Kind.Boolean, value: false } as const;
export const nullValue = { kind: Kind.Null } as const;

export function namedValue(value: string) {
  return value === 'true' ? trueValue : value === 'false' ? falseValue :
    value === 'null' ? nullValue : { kind: Kind.Enum, value } as const;
}
