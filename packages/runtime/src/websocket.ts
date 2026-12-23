// @ref LLP 0016#websocket-adapter
import { formatError, isSyntaxError } from '@gqqql/errors';
import { getOperation, isRequestProblem } from '@gqqql/execution';
import {
  deadlineError,
  inputDeadlineExceeded,
  StreamCancellation,
  subscribeWithEventSchema,
} from '@gqqql/execution/internal';
import type { GraphQLResult, IncrementalPayload, PromiseOrValue } from '@gqqql/execution';
import { ParserLimitError } from '@gqqql/query-parser';
import { UnknownDocument, prepareRunner, type OperationParameters } from './operation';
import type { RunnerOptions } from './runner';
import { maskDelivery, maskResult } from './masking';
import { framesPerTurn, yieldToHost } from './transport';
import { assertParameters, ParameterError } from './parameters';

export type { RunnerSecurityPolicy } from './security';
export { markSafeError } from './masking';

/** The WebSocket subprotocol name for GraphQL transport. */
export const graphqlTransportWs = 'graphql-transport-ws';

/** A host socket with a negotiated protocol and methods for sending text and closing the connection. */
export interface GraphQLWebSocket {
  readonly protocol: string;
  send(text: string): void | Promise<void>;
  close(code: number, reason: string): void;
}

/** Execution, timeout and connection initialization settings for the WebSocket runner. */
export type WebSocketOptions<Context = unknown, M = undefined> = Omit<
  RunnerOptions<Context, M>,
  'createContext' | 'formatError' | 'formatResult' | 'batching'
> & {
  readonly connectionInitWaitTimeout?: number;
  readonly onConnectionInit?: (
    payload: Readonly<Record<string, unknown>> | null | undefined,
  ) => PromiseOrValue<Context>;
};

/** Handles text frames and disconnects for an attached socket. */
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

/** Creates a function that attaches a GraphQL session to a WebSocket. */
export function createWebSocketRunner<Context = unknown, M = undefined>(
  options: WebSocketOptions<Context, M>,
) {
  const {
    active: schema,
    schema: standardSchema,
    incremental,
    trusted,
    security,
    measured,
    notifyOperation,
    readDocument,
    checkDocument,
    canReuse,
    deadlineAt,
    executionRequest,
    streaming,
  } = prepareRunner<Context, M>(options);
  const { onConnectionInit, onPhase } = options;
  const timeout = options.connectionInitWaitTimeout ?? 3000;
  if (!Number.isFinite(timeout) || timeout < 0 || timeout > 2_147_483_647) {
    throw new RangeError(
      'connectionInitWaitTimeout must be a finite delay from 0 to 2147483647 milliseconds.',
    );
  }

  function attach(
    socket: GraphQLWebSocket,
    ...args: undefined extends M
      ? undefined extends Context
        ? [context?: Context, metadata?: M]
        : [context: Context, metadata?: M]
      : [context: Context, metadata: M]
  ): WebSocketConnection;
  function attach(
    socket: GraphQLWebSocket,
    context?: Context,
    attachment?: M,
  ): WebSocketConnection {
    const metadata = attachment as M;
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
      if (iterator?.return) {
        void Promise.resolve()
          .then(() => iterator.return!())
          .catch(() => {});
      }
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

    const timer =
      timeout > 0
        ? setTimeout(() => close(4408, 'Connection initialisation timeout'), timeout)
        : undefined;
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
      function next(result: GraphQLResult | IncrementalPayload) {
        const payload = security.maskErrors ? maskDelivery(result) : result;
        const json = onPhase
          ? measured('serialize', () => JSON.stringify(payload), metadata, undefined, id)
          : JSON.stringify(payload);
        if (!operation.cancelled) return send(nextPrefix + json + '}');
      }

      function terminal(type: 'error' | 'complete', errors?: readonly unknown[]) {
        if (operation.cancelled) return;
        // NOTE(@kitten): Encoding can throw after this ID has been released.
        operation.cancelled = true;
        active.delete(id);
        send(
          type === 'error'
            ? JSON.stringify({ type, id, payload: errors })
            : '{"type":"complete","id":' + encodedId + '}',
        );
      }

      function failed(cause: unknown) {
        if (operation.cancelled) return;
        try {
          abort(operation);
          if (cause === inputDeadlineExceeded) return terminal('error', [deadlineError]);
          const result = {
            errors: [formatError({ message: 'Unable to execute the GraphQL operation.', cause })],
          };
          terminal('error', (security.maskErrors ? maskResult(result) : result).errors);
        } catch {
          sendFailed();
        }
      }

      async function drain(delivery: AsyncIterator<GraphQLResult | IncrementalPayload>) {
        let frames = 0;
        while (!operation.cancelled) {
          const step = await delivery.next();
          if (operation.cancelled) return;
          if (step.done) {
            operation.iterator = undefined;
            return terminal('complete');
          }
          const sent = next(step.value);
          if (sent) await sent;
          if (++frames === framesPerTurn) {
            frames = 0;
            await yieldToHost();
          }
        }
      }

      async function ready() {
        if (!acknowledged) await acknowledgement;
        if (trusted?.ready) await trusted.wait(operation.cancellation);
      }

      if (!acknowledged || trusted?.ready) void ready().then(start, failed).catch(sendFailed);
      else start();

      function start() {
        if (operation.cancelled) return;
        let admitting = true;
        try {
          const document = readDocument(payload.documentKey, metadata, undefined, id);
          const planStart = onPhase ? performance.now() : 0;
          const selected = getOperation(document, payload.operationName);
          const selection = onPhase ? performance.now() - planStart : 0;
          admitting = false;
          const activeSchema = selected.operation === 'subscription' ? standardSchema : schema;
          const issues = checkDocument(activeSchema, document, payload, metadata, undefined, id);
          if (issues?.length) {
            const result = { errors: issues.map(formatError) };
            return terminal(
              'error',
              (security.maskErrors ? maskResult(result, 'validation') : result).errors,
            );
          }
          const signal =
            incremental || selected.operation === 'subscription'
              ? operation.cancellation.signal
              : undefined;
          const request = executionRequest(
            activeSchema,
            document,
            payload,
            context,
            signal,
            deadlineAt(selected),
            selected.operation === 'subscription',
          );
          onPhase?.('plan', selection, metadata, undefined, id);
          notifyOperation?.(
            selected,
            metadata,
            trusted ? payload.documentKey : undefined,
            undefined,
            id,
          );
          if (operation.cancelled) return;

          const executeStart = onPhase ? performance.now() : 0;
          let phase: 'input' | 'execution' = 'input';
          const work =
            selected.operation === 'subscription'
              ? subscribeWithEventSchema(request, schema, () => {
                  phase = 'execution';
                })
              : streaming(
                  request,
                  canReuse(document, payload, issues),
                  selected,
                  operation.cancellation,
                );

          function completeAfter(sent: void | Promise<void>) {
            if (sent) void sent.then(() => terminal('complete'));
            else terminal('complete');
          }

          function publish(result: Awaited<typeof work>) {
            try {
              if ('next' in result) {
                operation.iterator = result;
                if (operation.cancelled) return abort(operation);
              }
              if (operation.cancelled) return;
              onPhase?.('execute', performance.now() - executeStart, metadata, undefined, id);
              if ('next' in result) return void drain(result).catch(failed);
              if (!('data' in result)) {
                return terminal(
                  'error',
                  (security.maskErrors ? maskResult(result, phase) : result).errors,
                );
              }
              if (onPhase) return completeAfter(next(result));

              const sent = send(
                nextPrefix +
                  JSON.stringify(security.maskErrors ? maskResult(result) : result) +
                  '}',
              );
              completeAfter(sent);
            } catch (cause) {
              failed(cause);
            }
          }

          // NOTE(@kitten): Keep the ID cancellable until publication, even for synchronous results.
          if ('then' in work) void Promise.resolve(work).then(publish, failed);
          else queueMicrotask(() => publish(work));
        } catch (cause) {
          if (
            admitting &&
            (isSyntaxError(cause) ||
              cause instanceof ParserLimitError ||
              cause instanceof UnknownDocument ||
              isRequestProblem(cause))
          ) {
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
      try {
        message = JSON.parse(text);
      } catch {
        return close(4400, 'Expected valid JSON');
      }
      if (!record(message)) return close(4400, 'Expected a message object');

      try {
        const { type, id, payload } = message;
        if (type === 'connection_init' || type === 'ping' || type === 'pong') {
          if (payload != null && !record(payload)) {
            return close(4400, 'Expected an object or null for payload');
          }
          // NOTE(@kitten): Match await's ordering for synchronous writes and promises from other realms.
          if (type === 'ping') {
            return Promise.resolve(
              send(
                payload === undefined
                  ? '{"type":"pong"}'
                  : JSON.stringify({ type: 'pong', payload }),
              ),
            );
          }
          if (type === 'pong') return;
          if (acknowledgement) return close(4429, 'Too many initialisation requests');
          clearTimeout(timer);
          // NOTE(@kitten): Frame delivery and completion of the host send can occur on different turns.
          function acknowledge() {
            acknowledgementDispatched = true;
            return send('{"type":"connection_ack"}');
          }
          const pending = onConnectionInit
            ? resolved.then(async () => {
                if (disconnected) return;
                try {
                  context = await onConnectionInit(payload);
                } catch {
                  return close(4403, 'Forbidden');
                }
                return acknowledge();
              })
            : resolved.then(acknowledge);
          acknowledgement = pending.then(() => {
            acknowledged = true;
          });
          return acknowledgement;
        }
        if (type !== 'subscribe' && type !== 'complete') {
          return close(4400, 'Unsupported message type');
        }
        if (typeof id !== 'string') return close(4400, 'Expected a string operation ID');
        if (type === 'complete') {
          const operation = active.get(id);
          if (operation) {
            active.delete(id);
            cancel(operation);
          }
          return;
        }
        let parameters: OperationParameters;
        try {
          parameters = assertParameters(payload, trusted !== undefined);
        } catch (cause) {
          return close(
            4400,
            cause instanceof ParameterError ? cause.message : 'Invalid subscribe payload',
          );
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
  }
  return attach;
}
