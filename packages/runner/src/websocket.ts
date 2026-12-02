// @ref LLP 0016#websocket-adapter
import { formatError, isSyntaxError, type ErrorRecord } from '@gqqql/errors';
import { deadlineError, deadlineExceeded, execute, executeIncrementally, ExecutionDeadline, getOperation, isRequestProblem, operationDeadline, subscribe } from '@gqqql/execution';
import type { ExecutionRequest, GraphQLResult, IncrementalPayload } from '@gqqql/execution';
import { parse, ParserLimitError, parseWithFragmentArguments } from '@gqqql/query-parser';
import { schemaProfile, validateSchema, withoutIncrementalDirectives } from '@gqqql/schema';
import type { ValidationRule } from '@gqqql/validation';
import { validateAdditional, validateAdmission } from './admission';
import { operationCost, subscriptionEventDeadline, timedDelivery } from './deadline';
import { checkScalarDocument, createParseFIFO, openParser, validateStandard } from './document';
import { maskDelivery, maskResult } from './masking';
import { assertParameters, HTTPRequestError, type RequestParameters } from './request';
import { resolveSecurity, type RunnerSecurityPolicy } from './security';
import { registerTrustedDocuments } from './trusted-documents';

export type { RunnerSecurityPolicy } from './security';
export { markSafeError } from './masking';

export const graphqlTransportWs = 'graphql-transport-ws';

export interface GraphQLWebSocket {
  readonly protocol: string;
  send(text: string): void | Promise<void>;
  close(code: number, reason: string): void;
}

export interface WebSocketOptions<Context = unknown> extends Omit<ExecutionRequest<Context>,
  'document' | 'operationName' | 'variables' | 'validate' | 'signal' | 'context'> {
  readonly connectionInitWaitTimeout?: number;
  readonly security?: RunnerSecurityPolicy;
  readonly trustedDocuments?: ReadonlyMap<string, string>;
  readonly validationRules?: readonly ValidationRule[];
}

export interface WebSocketConnection {
  receive(message: string): Promise<void>;
  closed(): void;
}

interface Operation {
  readonly controller: AbortController;
  iterator?: AsyncIterator<unknown>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createWebSocketRunner<Context = unknown>(options: WebSocketOptions<Context>) {
  const { schema } = options;
  const profile = schemaProfile(schema);
  const incremental = profile?.incrementalDelivery === true;
  const parseQuery = profile?.fragmentArguments ? parseWithFragmentArguments : parse;
  const standardSchema = withoutIncrementalDirectives(schema);
  const issues = validateSchema(schema);
  if (issues.length) throw new TypeError('Invalid GraphQL schema: ' + issues[0].message);
  const security = resolveSecurity(standardSchema, options.security, options.trustedDocuments !== undefined);
  const rules = options.validationRules?.length ? { rules: [...options.validationRules] } : undefined;
  const trusted = options.trustedDocuments === undefined ? undefined :
    registerTrustedDocuments(options.trustedDocuments, standardSchema, schema, incremental, parseQuery, rules, options.scalars,
      security.introspection.mode === 'deny');
  const timeout = options.connectionInitWaitTimeout ?? 3000;
  if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2_147_483_647) {
    throw new RangeError('connectionInitWaitTimeout is outside the supported range.');
  }

  const readDocument = createParseFIFO(trusted ? parseQuery : openParser(security, profile?.fragmentArguments === true), security);

  return (socket: GraphQLWebSocket, context?: Context): WebSocketConnection => {
    const active = new Map<string, Operation>();
    let acknowledgement: Promise<void> | undefined;
    let acknowledgementDispatched = false;
    let acknowledged = false;
    let disconnected = false;

    function cancel(operation: Operation) {
      const iterator = operation.iterator;
      operation.iterator = undefined;
      operation.controller.abort();
      if (iterator?.return) void Promise.resolve().then(() => iterator.return!()).catch(() => {});
    }

    function closed() {
      if (disconnected) return;
      disconnected = true;
      clearTimeout(timer);
      const operations = [...active.values()];
      active.clear();
      for (const operation of operations) cancel(operation);
    }

    function close(code: number, reason: string) {
      if (disconnected) return;
      closed();
      socket.close(code, reason);
    }

    const timer = timeout > 0 ? setTimeout(() => close(4408, 'Connection initialisation timeout'), timeout) : undefined;
    if (socket.protocol !== graphqlTransportWs) close(4406, 'Subprotocol not acceptable');

    function sendFailed() {
      close(1011, 'Unable to send GraphQL response');
    }

    function send(message: object) {
      if (disconnected) return;
      const text = JSON.stringify(message);
      try {
        const pending = socket.send(text);
        return pending?.catch(sendFailed);
      } catch {
        sendFailed();
      }
    }

    async function run(id: string, payload: RequestParameters, operation: Operation) {
      const current = () => active.get(id) === operation;
      async function terminal(type: 'error' | 'complete', errors?: readonly unknown[]) {
        if (!current()) return;
        active.delete(id);
        await send(type === 'error' ? { type, id, payload: errors } : { type, id });
      }

      let deadline: ExecutionDeadline | undefined;
      let phase: 'admission' | 'validation' | 'execution' = 'admission';
      try {
        if (!acknowledged) {
          await acknowledgement;
          if (!current()) return;
        }
        if (trusted?.ready) await trusted.ready;
        const source = trusted ? trusted.sources.get(payload.documentKey) : payload.documentKey;
        if (source === undefined) throw new HTTPRequestError(422, 'Unknown documentId.');
        const document = readDocument(source);
        const selected = getOperation(document, payload.operationName);
        phase = 'validation';
        const useIncremental = incremental === true && selected.operation !== 'subscription';
        const activeSchema = useIncremental ? schema : standardSchema;
        const checked = !trusted && options.scalars?.size ? checkScalarDocument(activeSchema, document, source, options.scalars, security) : undefined;
        const standard = trusted ? undefined : checked?.issues ??
          (rules ? validateAdmission(activeSchema, document, security) : validateStandard(activeSchema, document, security));
        const issues = trusted || standard?.length ? standard : validateAdditional(activeSchema, document, security, rules);
        if (issues?.length) {
          const result = { errors: issues.map(formatError) };
          await terminal('error', (security.maskErrors ? maskResult(result, 'validation') : result).errors);
          return;
        }
        const deadlineMs = selected.operation === 'query' ? security.deadlines.queryMs :
          selected.operation === 'mutation' ? security.deadlines.mutationMs : Infinity;
        if (deadlineMs !== Infinity) deadline = new ExecutionDeadline(operation.controller.signal, performance.now() + deadlineMs);
        const request = {
          ...options, schema: activeSchema, document, context, operationName: payload.operationName,
          scalars: checked?.scalars ?? options.scalars,
          variables: payload.variables ?? undefined,
          signal: useIncremental ? deadline?.signal ?? operation.controller.signal : operation.controller.signal,
          validate: false,
          [operationDeadline]: useIncremental ? undefined : deadline,
          [subscriptionEventDeadline]: security.deadlines.subscriptionEventMs,
          ...((schema.fieldPolicies !== undefined || security.limits.maxOperationCost !== Infinity) &&
            { [operationCost]: security.limits.maxOperationCost }),
        };
        phase = 'execution';
        const work = selected.operation === 'subscription'
          ? subscribe(request)
          : useIncremental ? executeIncrementally(request) : execute(request);
        const result = await (deadline ? deadline.wait(work) : work);
        if ('next' in result) {
          let delivery: AsyncIterator<GraphQLResult | IncrementalPayload> = result;
          operation.iterator = delivery;
          if (!current()) {
            cancel(operation);
            return;
          }
          let first = true;
          while (current()) {
            const item = delivery.next();
            const step = await (first && deadline ? deadline.wait(item) : item);
            if (!current()) return;
            if (step.done) {
              operation.iterator = undefined;
              break;
            }
            if (first && deadline && 'hasNext' in step.value && step.value.hasNext) {
              delivery = timedDelivery(result as AsyncIterableIterator<IncrementalPayload>, deadline, step.value);
              operation.iterator = delivery;
            }
            first = false;
            const sent = send({ type: 'next', id, payload: security.maskErrors ? maskDelivery(step.value) : step.value });
            if (sent) await sent;
          }
        } else if (current()) {
          if (!('data' in result)) {
            await terminal('error', (security.maskErrors ? maskResult(result, selected.operation === 'subscription' ? 'execution' : 'input') : result).errors);
            return;
          }
          const sent = send({ type: 'next', id, payload: security.maskErrors ? maskResult(result) : result });
          if (sent) await sent;
        }
        await terminal('complete');
      } catch (cause) {
        if (cause === deadlineExceeded && current()) {
          cancel(operation);
          if (phase === 'execution') {
            await send({ type: 'next', id, payload: { data: null, errors: [deadlineError] } });
            await terminal('complete');
          } else {
            await terminal('error', [deadlineError]);
          }
        } else if (phase === 'admission' && (isSyntaxError(cause) || cause instanceof ParserLimitError ||
            cause instanceof HTTPRequestError || isRequestProblem(cause))) {
          await terminal('error', [formatError(cause)]);
        } else if (current()) {
          cancel(operation);
          const result = { errors: [formatError({ message: 'Unable to execute the GraphQL operation.', cause })] };
          await terminal('error', (security.maskErrors ? maskResult(result) : result).errors);
        }
      } finally {
        deadline?.stop();
      }
    }

    async function receive(text: string) {
      if (disconnected) return;
      let message: unknown;
      try { message = JSON.parse(text); } catch { }
      if (!record(message)) return close(4400, 'Invalid message');

      try {
        const { type, id, payload } = message;
        if (type === 'connection_init' || type === 'ping' || type === 'pong') {
          if (payload != null && !record(payload)) return close(4400, 'Invalid payload');
          if (type === 'ping') return await send({ type: 'pong', ...(payload !== undefined && { payload }) });
          if (type === 'pong') return;
          if (acknowledgement) return close(4429, 'Too many initialisation requests');
          clearTimeout(timer);
          // NOTE(@kitten): Frame delivery and completion of the host send can occur on different turns.
          acknowledgement = Promise.resolve().then(() => {
            acknowledgementDispatched = true;
            return send({ type: 'connection_ack' });
          }).then(() => {
            acknowledged = true;
          });
          return await acknowledgement;
        }
        if (typeof id !== 'string') return close(4400, 'Invalid operation ID');
        if (type === 'complete') {
          const operation = active.get(id);
          if (operation) {
            active.delete(id);
            cancel(operation);
          }
          return;
        }
        if (type !== 'subscribe') return close(4400, 'Invalid message');
        let parameters: RequestParameters;
        try {
          parameters = assertParameters(payload, trusted !== undefined);
        } catch {
          return close(4400, 'Invalid message');
        }
        if (!acknowledgementDispatched) return close(4401, 'Unauthorized');
        if (active.has(id)) return close(4409, 'Operation ID already subscribed');
        const operation = { controller: new AbortController() };
        active.set(id, operation);
        void run(id, parameters, operation).catch(() => close(1011, 'Unable to send GraphQL response'));
      } catch {
        close(1011, 'Unable to send GraphQL response');
      }
    }

    return { receive, closed };
  };
}
