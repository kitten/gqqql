import { createRunner } from '@gqqql/runner';
import { runAdapter } from './adapter.mjs';
import { schemaFor } from './schema-adapter.mjs';

function fetchRegistered(options, source, accept, wire) {
  const documentId = 'kit-operation';
  const handle = createRunner({ ...options, trustedDocuments: new Map([[documentId, source]]) });
  const parameters = { documentId, operationName: options.operationName };
  // The coercion kit supplies the original JSON number spellings. Preserve
  // them so JSON encoded from Infinity cannot become an explicit null.
  const body = wire
    ? JSON.stringify(parameters).slice(0, -1) + ',"variables":' + wire.variables +
      (wire.extensions === undefined ? '' : ',"extensions":' + wire.extensions) + '}'
    : JSON.stringify({ ...parameters, variables: options.variables });
  return handle(new Request('https://oracle.test/graphql', {
    method: 'POST',
    headers: { accept, 'content-type': 'application/json' },
    signal: options.signal,
    body,
  }));
}

async function execute(options, source, wire) {
  const response = await fetchRegistered(options, source, 'application/graphql-response+json', wire);
  return response.json();
}

async function subscribe(options, source, wire) {
  const response = await fetchRegistered(options, source, 'text/event-stream', wire);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let closed = false;
  return {
    [Symbol.asyncIterator]() { return this; },
    async next() {
      if (closed) return { done: true };
      // The in-process Fetch response delivers one encoded event per chunk.
      const chunk = await reader.read();
      if (chunk.done || closed) return { done: true };
      const event = decoder.decode(chunk.value);
      if (event === 'event: complete\ndata:\n\n') {
        await this.return();
        return { done: true };
      }
      const match = /^event: next\ndata: ([^\n]+)\n\n$/.exec(event);
      if (!match) throw new Error('Invalid subscription event from trusted runner.');
      const value = JSON.parse(match[1]);
      if (!Object.hasOwn(value, 'data') && value.errors?.[0]?.message === 'The subscription source failed.') {
        await this.return();
        throw new Error(value.errors[0].message);
      }
      return { done: false, value };
    },
    async return() {
      if (!closed) {
        closed = true;
        await reader.cancel();
      }
      return { done: true };
    },
  };
}

await runAdapter({
  runtime: { execute, subscribe },
  introspect: ({ sdl, query }) => execute({ schema: schemaFor(sdl) }, query),
});
