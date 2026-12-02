import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { Agent, createServer, request } from 'node:http';
import { Session } from 'node:inspector/promises';
import { performance } from 'node:perf_hooks';
import { createRunner } from '@gqqql/runner';
import { createNodeHandler } from '@gqqql/runner/node';
import { withIncrementalDirectives, schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';

const [output, filter = ''] = process.argv.slice(2);
const match = new RegExp(filter);
const duration = Number(process.env.GQQQL_MEASURE_MS ?? 350);
assert(output && Number.isFinite(duration) && duration >= 50, 'Usage: node --expose-gc node-http.mjs <report.json> [filter regexp]');

const json = 'application/graphql-response+json';
const sse = 'text/event-stream';
const multipart = 'multipart/mixed';
const schema = schemaFromSDL(parseSchema(`
  type Query { greeting: String! items(limit: Int!): [String!]! }
  type Subscription { greeting: String! }
`));
const options = {
  schema,
  resolvers: {
    'Query.greeting': () => 'Hello',
    'Query.items': async (_parent, { limit }) => ['a', 'b', 'c'].slice(0, limit),
  },
  subscribeResolvers: {
    'Subscription.greeting': async function* () { yield { greeting: 'Hello' }; yield { greeting: 'Olá 🚀' }; },
  },
};
const runner = createRunner(options);
const contextual = createRunner({ ...options, context: incoming => incoming.headers.get('accept') });
const incremental = createRunner({ ...options, schema: withIncrementalDirectives(schema) });
const post = JSON.stringify({ query: 'query ($limit: Int!) { items(limit:$limit) }', variables: { limit: 2 } });
const query = source => '/graphql?' + new URLSearchParams({ query: source });
const greeting = query('{ greeting }');
const itemOutput = '{"data":{"items":["a","b"]}}';
const greetingOutput = '{"data":{"greeting":"Hello"}}';
const events = 'event: next\ndata: {"data":{"greeting":"Hello"}}\n\n' +
  'event: next\ndata: {"data":{"greeting":"Olá 🚀"}}\n\nevent: complete\ndata:\n\n';
const fixtures = [
  { name: 'GET', handle: runner, path: greeting, accept: json, expected: greetingOutput },
  { name: 'POST', handle: runner, path: '/graphql', body: post, accept: json, expected: itemOutput },
  { name: 'POST with Fetch context', handle: contextual, path: '/graphql', body: post, accept: json, expected: itemOutput },
  { name: 'Custom Fetch', handle: incoming => runner(incoming), path: greeting, accept: json, expected: greetingOutput },
  { name: 'SSE subscription', handle: runner, path: query('subscription { greeting }'), accept: sse, expected: events },
  { name: 'Multipart stream', handle: incremental, path: query('{ items(limit: 3) @stream(initialCount: 1) }'), accept: multipart },
];

async function measure(run, ms) {
  const start = performance.now();
  let end = start;
  const samples = [];
  do {
    const before = performance.now();
    await run();
    end = performance.now();
    samples.push((end - before) * 1000);
  } while (end - start < ms);
  samples.sort((a, b) => a - b);
  return {
    count: samples.length, hz: samples.length * 1000 / (end - start),
    p50: samples[Math.floor(.5 * (samples.length - 1))],
    p75: samples[Math.floor(.75 * (samples.length - 1))],
    p99: samples[Math.floor(.99 * (samples.length - 1))],
  };
}

const session = global.gc ? new Session() : undefined;
session?.connect();
const rows = [];
try {
  for (const { name, handle, path, body, accept, expected } of fixtures) {
    if (!match.test(name)) continue;
    const method = body ? 'POST' : 'GET';
    const headers = {
      accept,
      'GraphQL-Require-Preflight': '1',
      ...(body && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }),
    };
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const server = createServer(createNodeHandler(handle)).listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const { port } = server.address();
      const run = (verify = false) => new Promise((resolve, reject) => {
        const outgoing = request({ host: '127.0.0.1', agent, port, method, path, headers }, incoming => {
          if (verify) {
            const chunks = [];
            incoming.on('data', chunk => chunks.push(chunk));
            incoming.once('end', () => resolve({
              status: incoming.statusCode, type: incoming.headers['content-type'], data: Buffer.concat(chunks),
            }));
          } else {
            incoming.resume();
            incoming.once('end', resolve);
          }
          incoming.once('error', reject);
        });
        outgoing.once('error', reject);
        outgoing.end(body);
      });
      const result = await run(true);
      const reference = await handle(new Request('http://localhost' + path, { method, headers, body }));
      assert.equal(result.status, 200);
      assert.equal(result.type, reference.headers.get('content-type'));
      assert.deepEqual(result.data, Buffer.from(await reference.arrayBuffer()));
      if (expected) assert.equal(result.data.toString(), expected);

      await measure(run, duration);
      const laps = [];
      for (let i = 0; i < 4; i++) laps.push(await measure(run, duration));
      let allocation;
      if (session) {
        global.gc();
        await session.post('HeapProfiler.startSampling', {
          samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
        });
        const sample = await measure(run, duration);
        const { profile } = await session.post('HeapProfiler.stopSampling');
        allocation = Math.round(profile.samples.reduce((sum, entry) => sum + entry.size, 0) / sample.count);
      }
      const sha256 = createHash('sha256').update(result.data).digest('hex');
      rows.push({ name, bytes: result.data.length, sha256, laps, allocation });
    } finally {
      agent.destroy();
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }
} finally {
  session?.disconnect();
}
assert(rows.length, 'No workloads matched');
await writeFile(output, JSON.stringify({ node: process.version, duration, rows }) + '\n');
