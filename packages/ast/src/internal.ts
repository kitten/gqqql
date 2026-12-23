// @ref LLP 0003#ast-shape
import { Kind } from './kind';

const development = globalThis.process?.env?.NODE_ENV === 'development';

export function sharedArray<T>(items: readonly T[]): readonly T[] {
  if (development) Object.freeze(items);
  return items;
}

export {
  ExecutableRoot,
  ParsedRoot,
  fragmentArguments,
  incrementalDelivery,
  observeDocument,
} from './features';
export {
  fragmentArgumentsOption,
  requiresFragmentArguments,
  requiresIncrementalDelivery,
  resolveFeatures,
  type FeatureProfile,
} from './features';

// @ref LLP 0006#design-notes
export const maxParserNesting = 256;

export const trueValue = { kind: Kind.Boolean, value: true } as const;
export const falseValue = { kind: Kind.Boolean, value: false } as const;
export const nullValue = { kind: Kind.Null } as const;

export function namedValue(value: string) {
  return value === 'true'
    ? trueValue
    : value === 'false'
      ? falseValue
      : value === 'null'
        ? nullValue
        : ({ kind: Kind.Enum, value } as const);
}
