// @ref LLP 0016#decoded-operations
import type { Document, Operation } from '@gqqql/ast';
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { execute, executeIncrementally, getOperation, isRequestProblem, type ExecutionRequest } from '@gqqql/execution';
import { parse, parseWithFragmentArguments } from '@gqqql/query-parser';
import type { GraphQLResult } from '@gqqql/execution';
import { schemaProfile, validateSchema, withoutIncrementalDirectives } from '@gqqql/schema';
import { validate, type ValidationRule } from '@gqqql/validation';
import { assertParameters, HTTPRequestError } from './request';

export type OperationPhase = 'request' | 'parse' | 'operation' | 'validation' | 'input' | 'execution';

export interface OperationContext<Context> {
  readonly context: Context;
  readonly signal?: AbortSignal;
}

export interface OperationResult {
  readonly phase: OperationPhase;
  readonly operation?: Operation;
  readonly result: GraphQLResult;
}

export interface OperationRunnerOptions<Context> extends Omit<ExecutionRequest<Context>,
  'document' | 'operationName' | 'variables' | 'validate' | 'context' | 'signal' |
  'subscribeResolvers' | 'fallbackSubscribeResolver'> {
  readonly validationRules?: readonly ValidationRule[];
  readonly formatResult?: (result: OperationResult, host: OperationContext<Context>) => GraphQLResult;
}

export function createOperationRunner<Context = unknown>(options: OperationRunnerOptions<Context>) {
  const { formatResult, validationRules, schema: active, ...execution } = options;
  const profile = schemaProfile(active);
  const incremental = profile?.incrementalDelivery === true;
  const parseQuery = profile?.fragmentArguments ? parseWithFragmentArguments : parse;
  const standardSchema = withoutIncrementalDirectives(active);
  const issues = validateSchema(standardSchema);
  if (issues.length) throw new TypeError('Invalid GraphQL schema: ' + issues[0].message);
  const schema = incremental ? active : standardSchema;

  const documents = new Map<string, Document>();
  const validated = new WeakMap<Document, readonly ErrorRecord[]>();
  const extraRules = validationRules?.length ? { rules: [...validationRules] } : undefined;

  function documentFor(source: string): Document {
    const cached = documents.get(source);
    if (cached) return cached;
    const document = parseQuery(source);
    if (documents.size >= 256) documents.delete(documents.keys().next().value!);
    documents.set(source, document);
    return document;
  }

  function validateDocument(document: Document): readonly ErrorRecord[] {
    const cached = validated.get(document);
    if (cached) return cached;
    const standard = validate(schema, document);
    const errors = !standard.length && extraRules ? validate(schema, document, extraRules) : standard;
    validated.set(document, errors);
    return errors;
  }

  async function run(input: unknown, host: OperationContext<Context>): Promise<OperationResult> {
    let phase: OperationPhase = 'request';
    let operation: Operation | undefined;
    try {
      const { documentKey, operationName, variables } = assertParameters(input, false);
      phase = 'parse';
      const document = documentFor(documentKey);
      phase = 'operation';
      operation = getOperation(document, operationName);
      if (operation.operation === 'subscription') {
        return { phase, operation, result: { errors: [{ message: 'Subscriptions require a streaming transport.' }] } };
      }
      phase = 'validation';
      const errors = validateDocument(document);
      if (errors.length) return { phase, operation, result: { errors: errors.map(formatError) } };
      const request: ExecutionRequest<Context> = {
        ...execution, schema, document, operationName, variables, context: host.context, signal: host.signal, validate: false,
      };
      const result = incremental
        ? await executeIncrementally(request, { inline: true })
        : await execute(request);
      return { phase: Object.hasOwn(result, 'data') ? 'execution' : 'input', operation, result };
    } catch (cause) {
      if ((phase === 'request' && cause instanceof HTTPRequestError) ||
          (phase === 'parse' && isSyntaxError(cause)) ||
          (phase === 'operation' && isRequestProblem(cause))) {
        return { phase, operation, result: { errors: [formatError(cause)] } };
      }
      throw cause;
    }
  }

  return formatResult
    ? async (input: unknown, host: OperationContext<Context>): Promise<OperationResult> => {
      const outcome = await run(input, host);
      return { ...outcome, result: formatResult(outcome, host) };
    }
    : run;
}
