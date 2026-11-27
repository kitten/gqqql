import { once } from 'node:events';
import { createServer, request as send, type RequestListener, type Server } from 'node:http';
import { afterEach, expect, test } from 'vitest';
import { createNodeHandler } from '../src/node';

let server: Server | undefined;

async function listen(listener: RequestListener) {
  server = createServer(listener).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  if (server) {
    const closed = new Promise<void>((resolve, reject) => {
      server!.close(error => error ? reject(error) : resolve());
    });
    server.closeAllConnections();
    await closed;
    server = undefined;
  }
});

test('preserves the mounted URL and Node header semantics', async () => {
  const handler = createNodeHandler(request => {
    const headers = new Headers();
    headers.append('set-cookie', 'a=1; Path=/');
    headers.append('set-cookie', 'b=2; Expires=Wed, 21 Oct 2015 07:28:00 GMT');
    return new Response(JSON.stringify({
      url: request.url,
      cookie: request.headers.get('cookie'),
      list: request.headers.get('x-list'),
      body: request.body,
    }), { status: 202, statusText: 'Queued', headers });
  });
  const base = await listen((incoming, outgoing) => {
    Object.assign(incoming, { originalUrl: incoming.url });
    incoming.url = '/graphql?operation=ignored';
    handler(incoming, outgoing);
  });
  const client = send(base + '/api/graphql?operation=selected', {
    headers: ['Host', new URL(base).host, 'Cookie', 'x=1', 'Cookie', 'y=2', 'X-List', 'a', 'X-List', 'b'],
  });
  client.end();
  const [response] = await once(client, 'response');
  const chunks: Buffer[] = [];
  for await (const chunk of response) chunks.push(chunk);
  expect(response.statusCode).toBe(202);
  expect(response.statusMessage).toBe('Queued');
  expect(response.headers['set-cookie']).toEqual([
    'a=1; Path=/', 'b=2; Expires=Wed, 21 Oct 2015 07:28:00 GMT',
  ]);
  expect(JSON.parse(Buffer.concat(chunks).toString())).toEqual({
    url: base + '/api/graphql?operation=selected',
    cookie: 'x=1; y=2',
    list: 'a, b',
    body: null,
  });
});

test('streams a response while the upload is still in progress', async () => {
  const base = await listen(createNodeHandler(request => new Response(request.body)));
  const client = send(base, { method: 'POST' });
  client.write('first');
  const [response] = await once(client, 'response');
  const [first] = await once(response, 'data');
  expect(first.toString()).toBe('first');
  const rest: Buffer[] = [];
  response.on('data', (chunk: Buffer) => rest.push(chunk));
  const ended = once(response, 'end');
  client.end('second');
  await ended;
  expect(Buffer.concat(rest).toString()).toBe('second');
});

test('can cancel an upload and still send a response', async () => {
  const base = await listen(createNodeHandler(async request => {
    await request.body?.cancel();
    return new Response('discarded');
  }));
  const response = await fetch(base, { method: 'POST', body: 'unused' });
  expect(await response.text()).toBe('discarded');
});

test('waits for a blocked write before pulling more response chunks', async () => {
  const blocked = Promise.withResolvers<void>();
  const chunk = new Uint8Array(128 * 1024);
  let pulls = 0;
  const base = await listen((incoming, outgoing) => {
    const handler = createNodeHandler(() => new Response(new ReadableStream({
      pull(stream) {
        if (++pulls === 1) {
          outgoing.cork();
          setImmediate(() => {
            blocked.resolve();
            setImmediate(() => outgoing.uncork());
          });
        }
        stream.enqueue(chunk);
        if (pulls === 4) stream.close();
      },
    })));
    handler(incoming, outgoing);
  });
  const response = fetch(base);
  await blocked.promise;
  expect(pulls).toBeLessThanOrEqual(2);
  expect((await (await response).arrayBuffer()).byteLength).toBe(4 * chunk.byteLength);
});

test('aborts the request and cancels an idle response stream on disconnect', async () => {
  const aborted = Promise.withResolvers<unknown>();
  const canceled = Promise.withResolvers<unknown>();
  const base = await listen(createNodeHandler(request => {
    request.signal.addEventListener('abort', () => aborted.resolve(request.signal.reason));
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('first'));
      },
      pull() {
        return new Promise<void>(() => {});
      },
      cancel(reason) {
        canceled.resolve(reason);
      },
    }));
  }));
  const client = send(base);
  client.end();
  const [response] = await once(client, 'response');
  await once(response, 'data');
  client.destroy();
  const reason = await aborted.promise;
  expect(reason).toMatchObject({ name: 'AbortError' });
  expect(await canceled.promise).toBe(reason);
});

test('aborts a partial upload and cancels a response returned after disconnect', async () => {
  const reading = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<unknown>();
  const canceled = Promise.withResolvers<unknown>();
  const base = await listen(createNodeHandler(async request => {
    request.signal.addEventListener('abort', () => aborted.resolve(request.signal.reason));
    const reader = request.body!.getReader();
    await reader.read();
    reading.resolve();
    try {
      await reader.read();
    } catch {
      // The incomplete upload errors when Node closes its side of the connection.
    } finally {
      reader.releaseLock();
    }
    return new Response(new ReadableStream({
      cancel(reason) {
        canceled.resolve(reason);
      },
    }));
  }));
  const client = send(base, { method: 'POST' });
  client.on('error', () => {});
  client.write('partial');
  await reading.promise;
  client.destroy();
  const reason = await aborted.promise;
  expect(reason).toMatchObject({ name: 'AbortError' });
  expect(await canceled.promise).toBe(reason);
});

test('suppresses and cancels HEAD bodies and handles a handler rejection', async () => {
  const canceled = Promise.withResolvers<void>();
  const base = await listen(createNodeHandler(request => {
    if (request.method === 'HEAD') {
      return new Response(new ReadableStream({ cancel: () => canceled.resolve() }), {
        headers: { 'Content-Length': '12' },
      });
    }
    throw new Error('handler failed');
  }));
  const response = await fetch(base, { method: 'HEAD' });
  expect(response.headers.get('content-length')).toBe('12');
  expect(await response.text()).toBe('');
  await canceled.promise;
  expect((await fetch(base)).status).toBe(500);
});
