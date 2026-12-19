// @ref LLP 0016#shape
import type { Document, OperationKind } from '@gqqql/ast';
import type { ExecutionRequest, IncrementalExecutionOptions } from '@gqqql/execution';
import type { ValidationRule } from '@gqqql/validation';
import type { RunnerPhase } from './runner';
import type { RunnerSecurityPolicy } from './security';

export interface RunnerSettings<Context, Metadata = undefined> extends Omit<
  ExecutionRequest<Context>,
  'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'
> {
  readonly trustedDocuments?: ReadonlyMap<string, string>;
  readonly parseCache?:
    | false
    | {
        readonly get: (key: string) => Document | undefined;
        readonly set: (key: string, document: Document) => void;
      };
  readonly onPhase?: (
    phase: RunnerPhase,
    durationMs: number,
    metadata: Metadata,
    batchIndex?: number,
    operationId?: string,
  ) => void;
  // @ref LLP 0016#operation-observation
  readonly onOperation?: (operation: {
    readonly name: string | null;
    readonly kind: OperationKind;
    readonly metadata: Metadata;
    readonly documentId?: string;
    readonly batchIndex?: number;
    readonly operationId?: string;
  }) => void;
  readonly additionalRules?: readonly ValidationRule[];
  // @ref LLP 0016#startup-schema-validation
  readonly validateSchema?: boolean;
  readonly security?: RunnerSecurityPolicy;
  readonly incremental?: Omit<IncrementalExecutionOptions, 'inline' | 'maxPending'>;
}
