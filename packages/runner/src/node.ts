import type { IncomingMessage, RequestListener } from 'node:http';

function requestBody(incoming: IncomingMessage): ReadableStream<Uint8Array> {
  const chunks = incoming.iterator({ destroyOnReturn: false });
  return new ReadableStream({
    async pull(controller) {
      const chunk = await chunks.next();
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel() {
      // Drain a discarded upload without destroying the socket that carries the response.
      incoming.resume();
      void chunks.return?.().catch(() => {});
    },
  }, { highWaterMark: 0 });
}

// @ref LLP 0016#shape
export function createNodeHandler(
  handle: (request: Request) => Response | Promise<Response>,
): RequestListener {
  return async (incoming, outgoing) => {
    const controller = new AbortController();
    const abortIfIncomplete = () => {
      if (!outgoing.writableFinished) controller.abort();
    };
    outgoing.once('close', abortIfIncomplete);

    let body: Response['body'] = null;
    let errorStatus = 400;
    try {
      const mounted = incoming as IncomingMessage & { originalUrl?: string };
      const target = mounted.originalUrl ?? incoming.url ?? '/';
      const protocol = 'encrypted' in incoming.socket && incoming.socket.encrypted
        ? 'https' : 'http';
      const origin = new URL(`${protocol}://${incoming.headers.host ?? 'localhost'}`).origin;
      const url = target === '*' ? `${origin}/*`
        : target.startsWith('/') ? origin + target : target;
      const headers = new Headers();
      for (const [name, values] of Object.entries(incoming.headers)) {
        if (Array.isArray(values)) {
          for (const value of values) headers.append(name, value);
        } else if (values !== undefined) {
          headers.set(name, values);
        }
      }
      const method = incoming.method ?? 'GET';
      const init: RequestInit & { duplex?: 'half' } = { method, headers, signal: controller.signal };
      if (method !== 'GET' && method !== 'HEAD' &&
          (Number(incoming.headers['content-length']) > 0 || incoming.headers['transfer-encoding'])) {
        init.body = requestBody(incoming);
        init.duplex = 'half';
      }
      const request = new Request(url, init);
      errorStatus = 500;
      const response = await handle(request);
      body = response.body;
      if (outgoing.destroyed) abortIfIncomplete();
      if (controller.signal.aborted || outgoing.destroyed) return;

      const fields: string[] = [];
      response.headers.forEach((value, name) => {
        if (name !== 'set-cookie') fields.push(name, value);
      });
      for (const cookie of response.headers.getSetCookie()) fields.push('set-cookie', cookie);
      outgoing.statusMessage = response.statusText;
      outgoing.writeHead(response.status, fields);

      if (!body || method === 'HEAD') {
        outgoing.end();
      } else {
        outgoing.flushHeaders();
        await body.pipeTo(new WritableStream<Uint8Array>({
          write(chunk) {
            return new Promise<void>((resolve, reject) => {
              outgoing.write(chunk, error => error ? reject(error) : resolve());
            });
          },
          close() {
            outgoing.end();
          },
        }), { signal: controller.signal });
        body = null;
      }
    } catch {
      if (!outgoing.destroyed) {
        if (outgoing.headersSent) outgoing.destroy();
        else {
          outgoing.statusMessage = '';
          outgoing.writeHead(errorStatus).end();
        }
      }
    } finally {
      if (body && !body.locked) {
        void body.cancel(controller.signal.reason).catch(() => {});
      }
      incoming.resume();
    }
  };
}
