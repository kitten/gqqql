// @ref LLP 0016#websocket-adapter
import { formatError, isSyntaxError } from '@gqqql/errors';
import { getOperation, isRequestProblem } from '@gqqql/execution';
import { deadlineError, inputDeadlineExceeded, StreamCancellation, subscribeWithEventSchema } from '@gqqql/execution/internal';
import type { ExecutionRequest, GraphQLResult, IncrementalPayload } from '@gqqql/execution';
import { ParserLimitError } from '@gqqql/query-parser';
import type { ValidationRule } from '@gqqql/validation';
import { prepareRunner, type OperationParameters } from './operation';
import { maskDelivery, maskResult } from './masking';
import { assertParameters, HTTPRequestError } from './request';
import type { RunnerSecurityPolicy } from './security';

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
  /** @ref LLP 0016#startup-schema-validation */
  readonly validateSchema?: boolean;
  readonly security?: RunnerSecurityPolicy;
  readonly trustedDocuments?: ReadonlyMap<string, string>;
  readonly validationRules?: readonly ValidationRule[];
}

export interface WebSocketConnection {
  receive(message: string): Promise<void>;
  closed(): void;
}

const resolved = Promise.resolve();

interface Operation {
  readonly cancellation: StreamCancellation;
  cancelled: boolean;
  iterator?: AsyncIterator<unknown>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createWebSocketRunner<Context = unknown>(options: WebSocketOptions<Context>) {
  const { active: schema, schema: standardSchema, incremental, trusted, security, readDocument, checkDocument, canReuse, deadlineAt, executionRequest, streaming } =
    prepareRunner(options);
  const timeout = options.connectionInitWaitTimeout ?? 3000;
  if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2_147_483_647) {
    throw new RangeError('connectionInitWaitTimeout is outside the supported range.');
  }

  return (socket: GraphQLWebSocket, context?: Context): WebSocketConnection => {
    const active = new Map<string, Operation>();
    let acknowledgement: Promise<void> | undefined;
    let acknowledgementDispatched = false;
    let acknowledged = false;
    let disconnected = false;

    function cancel(operation: Operation) {
      operation.cancelled = true;
      abort(operation);
    }

    function abort(operation: Operation) {
      const iterator = operation.iterator;
      operation.iterator = undefined;
      operation.cancellation.abort();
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

    function send(text: string) {
      if (disconnected) return;
      try {
        const pending = socket.send(text);
        return pending?.catch(sendFailed);
      } catch {
        sendFailed();
      }
    }

    function executeOp(id: string, payload: OperationParameters, operation: Operation) {
      const encodedId = JSON.stringify(id);
      const nextPrefix = '{"type":"next","id":' + encodedId + ',"payload":';
      function terminal(type: 'error' | 'complete', errors?: readonly unknown[]) {
        if (operation.cancelled) return;
        // NOTE(@kitten): Encoding can throw after this ID has been released.
        operation.cancelled = true;
        active.delete(id);
        send(type === 'error' ? JSON.stringify({ type, id, payload: errors }) : '{"type":"complete","id":' + encodedId + '}');
      }

      function failed(cause: unknown) {
        if (operation.cancelled) return;
        try {
          abort(operation);
          if (cause === inputDeadlineExceeded) return terminal('error', [deadlineError]);
          const result = { errors: [formatError({ message: 'Unable to execute the GraphQL operation.', cause })] };
          terminal('error', (security.maskErrors ? maskResult(result) : result).errors);
        } catch {
          sendFailed();
        }
      }

      async function drain(delivery: AsyncIterator<GraphQLResult | IncrementalPayload>) {
        operation.iterator = delivery;
        if (operation.cancelled) return abort(operation);
        while (!operation.cancelled) {
          const step = await delivery.next();
          if (operation.cancelled) return;
          if (step.done) {
            operation.iterator = undefined;
            return terminal('complete');
          }
          const sent = send(nextPrefix + JSON.stringify(security.maskErrors ? maskDelivery(step.value) : step.value) + '}');
          if (sent) await sent;
        }
      }

      async function ready() {
        if (!acknowledged) await acknowledgement;
        if (trusted?.ready) await trusted.ready;
      }

      if (!acknowledged || trusted?.ready) void ready().then(start, failed).catch(sendFailed);
      else start();

      function start() {
        if (operation.cancelled) return;
        let admitting = true;
        try {
          const document = readDocument(payload.documentKey);
          const selected = getOperation(document, payload.operationName);
          admitting = false;
          const activeSchema = selected.operation === 'subscription' ? standardSchema : schema;
          const issues = checkDocument(activeSchema, document, payload);
          if (issues?.length) {
            const result = { errors: issues.map(formatError) };
            return terminal('error', (security.maskErrors ? maskResult(result, 'validation') : result).errors);
          }
          const signal = incremental || selected.operation === 'subscription' ? operation.cancellation.signal : undefined;
          const request = executionRequest(activeSchema, document, payload, context, signal, deadlineAt(selected));
          const work = selected.operation === 'subscription'
            ? subscribeWithEventSchema(request, schema)
            : streaming(request, canReuse(document, payload, issues), selected, operation.cancellation);

          function publish(result: Awaited<typeof work>) {
            if ('next' in result) return void drain(result).catch(failed);
            if (operation.cancelled) return;
            try {
              if (!('data' in result)) {
                const phase = selected.operation === 'subscription' ? 'execution' : 'input';
                return terminal('error', (security.maskErrors ? maskResult(result, phase) : result).errors);
              }
              const sent = send(nextPrefix + JSON.stringify(security.maskErrors ? maskResult(result) : result) + '}');
              if (sent) void sent.then(() => terminal('complete'));
              else terminal('complete');
            } catch (cause) {
              failed(cause);
            }
          }

          // NOTE(@kitten): Keep the ID cancellable until publication, even for synchronous results.
          if ('then' in work) void Promise.resolve(work).then(publish, failed);
          else queueMicrotask(() => publish(work));
        } catch (cause) {
          if (admitting && (isSyntaxError(cause) || cause instanceof ParserLimitError ||
              cause instanceof HTTPRequestError || isRequestProblem(cause))) {
            return terminal('error', [formatError(cause)]);
          }
          failed(cause);
        }
      }
    }

    function receive(text: string): Promise<void> {
      try {
        return dispatch(text)?.catch(sendFailed) ?? resolved;
      } catch (cause) {
        return Promise.reject(cause);
      }
    }

    function dispatch(text: string) {
      if (disconnected) return;
      let message: unknown;
      try { message = JSON.parse(text); } catch { }
      if (!record(message)) return close(4400, 'Invalid message');

      try {
        const { type, id, payload } = message;
        if (type === 'connection_init' || type === 'ping' || type === 'pong') {
          if (payload != null && !record(payload)) return close(4400, 'Invalid payload');
          // NOTE(@kitten): Match await's ordering for synchronous writes and promises from other realms.
          if (type === 'ping') return Promise.resolve(send(payload === undefined ? '{"type":"pong"}' : JSON.stringify({ type: 'pong', payload })));
          if (type === 'pong') return;
          if (acknowledgement) return close(4429, 'Too many initialisation requests');
          clearTimeout(timer);
          // NOTE(@kitten): Frame delivery and completion of the host send can occur on different turns.
          acknowledgement = Promise.resolve().then(() => {
            acknowledgementDispatched = true;
            return send('{"type":"connection_ack"}');
          }).then(() => {
            acknowledged = true;
          });
          return acknowledgement;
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
        let parameters: OperationParameters;
        try {
          parameters = assertParameters(payload, trusted !== undefined);
        } catch {
          return close(4400, 'Invalid message');
        }
        if (!acknowledgementDispatched) return close(4401, 'Unauthorized');
        if (active.has(id)) return close(4409, 'Operation ID already subscribed');
        const operation = { cancellation: new StreamCancellation(), cancelled: false };
        active.set(id, operation);
        executeOp(id, parameters, operation);
      } catch {
        sendFailed();
      }
    }

    return { receive, closed };
  };
}
