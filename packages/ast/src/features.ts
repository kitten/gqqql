import type { Document, ExecutableDefinition, TypeSystemDefinition } from './index';
import { Kind } from './kind';
import { ParsedRoot } from './internal';

export const fragmentArgumentsOption = 'fragmentArguments';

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

const profiles: readonly FeatureProfile[] = Array.from({ length: 8 }, (_, index) =>
  Object.freeze({
    fragmentArguments: (index & 1) !== 0,
    oneOf: (index & 2) !== 0,
    incrementalDelivery: (index & 4) !== 0,
  }),
);

export function resolveFeatures(settings?: FeatureSettings): FeatureProfile {
  return profiles[(settings?.[fragmentArgumentsOption] === true ? 1 : 0) |
    (settings?.oneOf !== false ? 2 : 0) |
    (settings?.incrementalDelivery === true ? 4 : 0)];
}

type FeatureDocument = Document<ExecutableDefinition | TypeSystemDefinition>;

function usesFeature(document: FeatureDocument, feature: 'fragmentArguments' | 'incrementalDelivery'): boolean {
  const pending = [];
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation && definition.kind !== Kind.Fragment) continue;
    if (feature === 'fragmentArguments' && definition.kind === Kind.Fragment && definition.variables.length) return true;
    pending.push(definition.selectionSet);
  }
  while (pending.length) {
    for (const selection of pending.pop()!.selections) {
      if (feature === 'fragmentArguments') {
        if (selection.kind === Kind.FragmentSpread && selection.arguments.length) return true;
      } else if (selection.directives.some(directive => directive.name === 'defer' || directive.name === 'stream')) return true;
      if (selection.kind !== Kind.FragmentSpread && selection.selectionSet) pending.push(selection.selectionSet);
    }
  }
  return false;
}

/** @internal */
export function requiresFragmentArguments(document: FeatureDocument): boolean {
  return ParsedRoot.fragmentArguments(document) ?? usesFeature(document, 'fragmentArguments');
}

/** @internal */
export function requiresIncrementalDelivery(document: FeatureDocument): boolean {
  return usesFeature(document, 'incrementalDelivery');
}
