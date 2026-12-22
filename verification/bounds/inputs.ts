// @ref LLP 0004#typescript-inputs
import type { Runner, RunnerOptions } from '@gqqql/runtime';

export type Invocation = Parameters<Runner<'probe' | undefined>['run']>;
export type PolicyOptions = Pick<
  RunnerOptions,
  'schema' | 'security' | 'batching' | 'plainResolvers'
>;
