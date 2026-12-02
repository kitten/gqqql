// @ref LLP 0018#execution-and-delivery
import { deadlineError, deadlineExceeded, type ExecutionDeadline, type IncrementalPayload } from '@gqqql/execution';

export const subscriptionEventDeadline = Symbol.for('gqqql.execution.subscriptionEventDeadline');
export const operationCost = Symbol.for('gqqql.execution.operationCost');

export function timedDelivery(
  source: AsyncIterableIterator<IncrementalPayload>, deadline: ExecutionDeadline, initial: IncrementalPayload,
): AsyncIterableIterator<IncrementalPayload> {
  const pending = new Set(initial.pending?.map(entry => entry.id));
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    deadline.stop();
    void Promise.resolve().then(() => source.return?.()).catch(() => {});
  }

  return {
    [Symbol.asyncIterator]() { return this; },
    async next() {
      if (closed) return { done: true, value: undefined };
      try {
        const item = await deadline.wait(source.next());
        if (item.done) {
          closed = true;
          deadline.stop();
          return item;
        }
        for (const entry of item.value.pending ?? []) pending.add(entry.id);
        for (const entry of item.value.completed ?? []) pending.delete(entry.id);
        if (!item.value.hasNext) {
          closed = true;
          deadline.stop();
        }
        return item;
      } catch (cause) {
        close();
        if (cause !== deadlineExceeded) throw cause;
        return {
          done: false,
          value: { hasNext: false, completed: Array.from(pending, id => ({ id, errors: [deadlineError] })) },
        };
      }
    },
    async return() {
      close();
      return { done: true, value: undefined };
    },
  };
}
