import type { FeatureSettings } from '@gqqql/ast';
import { makeBuilder } from './runtime';
import type { Builder, BuilderOptions } from './types';
export type {
  Builder,
  BuilderBundle,
  Definition,
  NamedRef,
  ObjectRef,
  InterfaceRef,
  UnionRef,
  EnumRef,
  InputRef,
  ScalarRef,
  LoadableObjectRef,
  NonNullRef,
  TypeUse,
  Output,
  ResolveOutput,
  Input,
  FieldPolicy,
  FieldBuilder,
  InterfaceFieldBuilder,
  InputBuilder,
  SubscriptionFieldBuilder,
} from './types';
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings & {
    readonly incrementalDelivery: true;
  };
}): Builder<C, true>;
export function createBuilder<C = unknown>(options?: {
  readonly features?: FeatureSettings & {
    readonly incrementalDelivery?: false;
  };
}): Builder<C, false>;
export function createBuilder<C = unknown>(options: {
  readonly features: FeatureSettings;
}): Builder<C, boolean>;
export function createBuilder(options: BuilderOptions = {}): Builder<unknown, boolean> {
  return makeBuilder(options);
}
