import type { Document, ExecutableDefinition, TypeSystemDefinition } from './index';
import { Kind } from './kind';

export const fragmentArgumentsOption = 'experimentalFragmentArguments';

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

const fragmentRequirements = new WeakMap<FeatureDocument, boolean>();

/** @internal */
export function requiresFragmentArguments(document: FeatureDocument): boolean {
  const cached = fragmentRequirements.get(document);
  if (cached !== undefined) return cached;
  let required = false;
  const pending = [];
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.Operation && definition.kind !== Kind.Fragment) continue;
    if (definition.kind === Kind.Fragment && definition.variables.length) {
      required = true;
      break;
    }
    pending.push(definition.selectionSet);
  }
  while (!required && pending.length) {
    for (const selection of pending.pop()!.selections) {
      if (selection.kind === Kind.FragmentSpread) {
        if (selection.arguments.length) { required = true; break; }
      } else if (selection.selectionSet) {
        pending.push(selection.selectionSet);
      }
    }
  }
  fragmentRequirements.set(document, required);
  return required;
}

const incrementalRequirements = new WeakMap<FeatureDocument, boolean>();

/** @internal */
export function requiresIncrementalDelivery(document: FeatureDocument): boolean {
  const cached = incrementalRequirements.get(document);
  if (cached !== undefined) return cached;
  let required = false;
  const pending = [];
  for (const definition of document.definitions) {
    if (definition.kind === Kind.Operation || definition.kind === Kind.Fragment) pending.push(definition.selectionSet);
  }
  while (!required && pending.length) {
    for (const selection of pending.pop()!.selections) {
      if (selection.directives.some(directive => directive.name === 'defer' || directive.name === 'stream')) {
        required = true;
        break;
      }
      if (selection.kind !== Kind.FragmentSpread && selection.selectionSet) pending.push(selection.selectionSet);
    }
  }
  incrementalRequirements.set(document, required);
  return required;
}
