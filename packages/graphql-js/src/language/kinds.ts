import type * as Kinds from './kind-values';

export * as Kind from './kind-values';
export type Kind = (typeof Kinds)[keyof typeof Kinds];
