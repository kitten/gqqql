// @ref LLP 0016#shape
import type { Document } from '@gqqql/ast';
import type { ExecutionRequest, IncrementalExecutionOptions } from '@gqqql/execution';
import type { ValidationRule } from '@gqqql/validation';
import type { RunnerPhase } from './runner';
import type { RunnerSecurityPolicy } from './security';

export interface RunnerSettings<Context> extends Omit<
  ExecutionRequest<Context>,
  'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'
> {
  readonly trustedDocuments?: ReadonlyMap<string, string>;
  readonly prepareTrustedQueries?: boolean;
  readonly parseCache?:
    | false
    | {
        readonly get: (key: string) => Document | undefined;
        readonly set: (key: string, document: Document) => void;
      };
  readonly onPhase?: (phase: RunnerPhase, durationMs: number) => void;
  readonly additionalRules?: readonly ValidationRule[];
  // @ref LLP 0016#startup-schema-validation
  readonly validateSchema?: boolean;
  readonly security?: RunnerSecurityPolicy;
  readonly incremental?: Omit<IncrementalExecutionOptions, 'inline' | 'maxPending'>;
}
