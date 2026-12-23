import type { Document, ExecutableDefinition, SelectionSet, TypeSystemDefinition } from './index';
import { Kind } from './kind';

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

  static fragmentArguments(
    document: Document<ExecutableDefinition | TypeSystemDefinition>,
  ): boolean | undefined {
    if (#features in document) return (document.#features & fragmentArguments) !== 0;
  }

  static incrementalDelivery(
    document: Document<ExecutableDefinition | TypeSystemDefinition>,
  ): boolean | undefined {
    if (#features in document) return (document.#features & incrementalDelivery) !== 0;
  }
}

export class ExecutableRoot extends ParsedRoot {
  #seen = false;

  static observe(
    document: Document<ExecutableDefinition | TypeSystemDefinition>,
  ): boolean | undefined {
    if (!(#seen in document)) return;
    if (document.#seen) return true;
    document.#seen = true;
    return false;
  }
}

export const observeDocument = ExecutableRoot.observe;

export const fragmentArgumentsOption = 'fragmentArguments';

/** Feature switches for fragment arguments, OneOf inputs and incremental delivery. */
export interface FeatureSettings {
  readonly [fragmentArgumentsOption]?: boolean;
  readonly oneOf?: boolean;
  readonly incrementalDelivery?: boolean;
}

export interface FeatureProfile {
  readonly fragmentArguments: boolean;
  readonly oneOf: boolean;
  readonly incrementalDelivery: boolean;
}

const profiles: readonly FeatureProfile[] = Array.from({ length: 8 }, (_, index) => ({
  fragmentArguments: (index & 1) !== 0,
  oneOf: (index & 2) !== 0,
  incrementalDelivery: (index & 4) !== 0,
}));

export function resolveFeatures(settings?: FeatureSettings): FeatureProfile {
  return profiles[
    (settings?.[fragmentArgumentsOption] === true ? 1 : 0) |
      (settings?.oneOf !== false ? 2 : 0) |
      (settings?.incrementalDelivery === true ? 4 : 0)
  ];
}

type FeatureDocument = Document<ExecutableDefinition | TypeSystemDefinition>;

function usesFeature(
  document: FeatureDocument,
  feature: 'fragmentArguments' | 'incrementalDelivery',
): boolean {
  let pending: SelectionSet[] | undefined;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation && definition.kind !== Kind.Fragment) continue;
    if (
      feature === 'fragmentArguments' &&
      definition.kind === Kind.Fragment &&
      definition.variables.length
    ) {
      return true;
    }
    let current: SelectionSet | undefined = definition.selectionSet;
    while (current) {
      const selections: SelectionSet['selections'] = current.selections;
      current = undefined;
      for (let i = 0; i < selections.length; i++) {
        const selection = selections[i];
        if (feature === 'fragmentArguments') {
          if (selection.kind === Kind.FragmentSpread && selection.arguments.length) return true;
        } else {
          const directives = selection.directives;
          for (let j = 0; j < directives.length; j++) {
            const name = directives[j].name;
            if (name === 'defer' || name === 'stream') return true;
          }
        }
        if (selection.kind !== Kind.FragmentSpread && selection.selectionSet) {
          if (current) (pending ??= []).push(current);
          current = selection.selectionSet;
        }
      }
      current ??= pending?.pop();
    }
  }
  return false;
}

export function requiresFragmentArguments(document: FeatureDocument): boolean {
  return ParsedRoot.fragmentArguments(document) ?? usesFeature(document, 'fragmentArguments');
}

export function requiresIncrementalDelivery(document: FeatureDocument): boolean {
  return ParsedRoot.incrementalDelivery(document) ?? usesFeature(document, 'incrementalDelivery');
}
