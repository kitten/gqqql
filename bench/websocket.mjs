import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import { createWebSocketHandler, graphqlTransportWs } from '@gqqql/runner/websocket';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { WebSocket, WebSocketServer } from 'ws';

const [output] = process.argv.slice(2);
const duration = Number(process.env.GQQQL_MEASURE_MS ?? 350);
assert(output && Number.isFinite(duration) && duration >= 50,
  'Usage: node websocket.mjs <report.json>');
const rows = [];

const schema = schemaFromSDL(parseSchema('type Query { count: Int! } type Subscription { count: Int! }'));
const attach = createWebSocketHandler({
  schema,
  root: { count: 4 },
  connectionInitWaitTimeout: 0,
  subscribeResolvers: {
    'Subscription.count': async function* () {
      for (let count = 0; count < 16; count++) yield { count };
    },
  },
});
const server = createServer();
const websockets = new WebSocketServer({ server });
websockets.on('connection', (socket, request) => {
  const send = request.url === '/sync'
    ? text => socket.send(text)
    : text => new Promise((resolve, reject) => socket.send(text, error => error ? reject(error) : resolve()));
  const connection = attach({
    protocol: socket.protocol,
    send,
    close: (code, reason) => socket.close(code, reason),
  });
  socket.on('message', text => { void connection.receive(text.toString()); });
  socket.once('close', connection.closed);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  for (const mode of ['sync', 'async']) {
    const socket = new WebSocket('ws://127.0.0.1:' + server.address().port + '/' + mode, graphqlTransportWs);
    const frames = on(socket, 'message');
    const read = async () => (await frames.next()).value[0].toString();
    await once(socket, 'open');
    socket.send('{"type":"connection_init"}');
    assert.equal(await read(), '{"type":"connection_ack"}');
    for (const stream of [false, true]) {
      const request = JSON.stringify({
        type: 'subscribe', id: 'A', payload: { query: stream ? 'subscription { count }' : '{ count }' },
      });
      const expected = Array.from({ length: stream ? 16 : 1 }, (_, i) =>
        JSON.stringify({ type: 'next', id: 'A', payload: { data: { count: stream ? i : 4 } } }));
      const run = async () => {
        socket.send(request);
        for (const frame of expected) assert.equal(await read(), frame);
        assert.equal(await read(), '{"type":"complete","id":"A"}');
      };
      const laps = [];
      for (let lap = 0; lap < 4; lap++) {
        const start = performance.now();
        let count = 0;
        do { await run(); count++; } while (performance.now() - start < duration);
        if (lap) laps.push(count * 1000 / (performance.now() - start));
      }
      rows.push({ mode, workload: stream ? 'subscription, 16 events' : 'query', laps });
    }
    await frames.return();
    socket.terminate();
  }
} finally {
  for (const socket of websockets.clients) socket.terminate();
  await new Promise(resolve => websockets.close(resolve));
  await new Promise(resolve => server.close(resolve));
}
await writeFile(output, JSON.stringify({ node: process.version, duration, rows }) + '\n');
