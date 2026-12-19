import { createFetchHandler } from '@gqqql/runtime/fetch';
// @ref LLP 0016#verification-and-completion
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Agent, createServer, request } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { createRunner } from '@gqqql/runtime/runner';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { afterAll, beforeAll, test } from 'vitest';

import { createNodeHandler } from '@gqqql/runtime/node';
import { differentialSeeds } from '../seeds';

const require = createRequire(import.meta.url);
const stock: typeof import('graphql') = require('graphql');
const { createHandler }: typeof import('graphql-http/lib/use/http') = require('graphql-http/lib/use/http');

const modern = 'application/graphql-response+json';
const legacy = 'application/json';
const plain = 'text/plain';
const utf8 = (source: string) => new TextEncoder().encode(source);
const sdl = `
  type Query {
    read(value: String! = "default"): String!
    asyncRead(value: String! = "default"): String!
    failure: String
    fatal: String!
  }
  type Mutation { write(value: String! = "default"): String! }
`;

const nativeCalls: string[] = [];
const stockCalls: string[] = [];
function read(calls: string[], field: string, value: unknown, prefix: string) {
  const result = prefix + ':' + value;
  calls.push(field + ':' + result);
  return field === 'asyncRead' ? Promise.resolve(result) : result;
}

function fail(calls: string[], field: string) {
  calls.push(field);
  throw new Error('generated field failure');
}

const run = createRunner<string,string>({
  schema: schemaFromSDL(parseSchema(sdl)),
  security: { maskErrors: false },
  createContext: ({metadata})=>metadata,
  resolvers: {
    'Query.read': (_parent, args, context) => read(nativeCalls, 'read', args.value, context),
    'Query.asyncRead': (_parent, args, context) => read(nativeCalls, 'asyncRead', args.value, context),
    'Query.failure': () => fail(nativeCalls, 'failure'),
    'Query.fatal': () => fail(nativeCalls, 'fatal'),
    'Mutation.write': (_parent, args, context) => read(nativeCalls, 'write', args.value, context),
  },
});
const referenceSchema = stock.buildSchema(sdl);
const referenceQuery = referenceSchema.getQueryType();
const referenceMutation = referenceSchema.getMutationType();
assert.ok(referenceQuery && referenceMutation);
const queryFields = referenceQuery.getFields();
queryFields.read.resolve = (_parent, args, context) => read(stockCalls, 'read', args.value, context);
queryFields.asyncRead.resolve = (_parent, args, context) => read(stockCalls, 'asyncRead', args.value, context);
queryFields.failure.resolve = () => fail(stockCalls, 'failure');
queryFields.fatal.resolve = () => fail(stockCalls, 'fatal');
referenceMutation.getFields().write.resolve = (_parent, args, context) =>
  read(stockCalls, 'write', args.value, context);

const native = createNodeHandler(run);const handle=createFetchHandler(run);
const reference = createHandler({
  schema: referenceSchema,
  context: ({ raw }) => {
    const prefix = raw.headers['x-case'];
    return typeof prefix === 'string' ? prefix : '';
  },
});
const server = createServer((req, res) => {
  if (req.url?.startsWith('/native')) native(req,res,String(req.headers['x-case']??''));
  else void reference(req, res);
});
const agent = new Agent({ keepAlive: true });

let origin: string;
beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
afterAll(async () => {
  agent.destroy();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

interface RequestCase {
  method: string;
  headers: Record<string, string>;
  search?: URLSearchParams;
  body?: Uint8Array<ArrayBuffer>;
}

interface Reply {
  status: number;
  contentType: string | null;
  allow: string | null;
  body: string;
}

function sendNode(route: 'native' | 'reference', input: RequestCase): Promise<Reply> {
  const search = input.search ? '?' + input.search : '';
  return new Promise((resolve, reject) => {
    const req = request(origin + '/' + route + search, {
      agent, method: input.method, headers: { ...input.headers, 'GraphQL-Require-Preflight': '1' }, signal: AbortSignal.timeout(2500),
    }, res => {
      let body = '';
      res.setEncoding('utf-8');
      res.on('data', chunk => { body += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          contentType: res.headers['content-type'] ?? null,
          allow: res.headers.allow ?? null,
          body,
        });
      });
    });
    req.on('error', reject);
    req.end(input.body);
  });
}

async function sendFetch(input: RequestCase): Promise<Reply> {
  const search = input.search ? '?' + input.search : '';
  const req=new Request(origin + '/native' + search, { ...input, headers: { ...input.headers, 'GraphQL-Require-Preflight': '1' } }); const result=await handle(req,req.headers.get('x-case')??'');
  return {
    status: result.status,
    contentType: result.headers.get('content-type'),
    allow: result.headers.get('allow'),
    body: await result.text(),
  };
}

type Body =
  | { kind: 'empty' | 'plain' | 'request-error' }
  | { kind: 'execution'; data: unknown; errorPath?: string };

interface ExpectedReply {
  status: number;
  media: typeof modern | typeof legacy | typeof plain | null;
  allow?: string;
  calls?: string[];
  body: Body;
}

function check(reply: Reply, expected: ExpectedReply, calls: string[], label: string) {
  assert.equal(reply.status, expected.status, label + ' status');
  assert.equal(reply.contentType, expected.media === null ? null : expected.media + '; charset=utf-8', label + ' Content-Type');
  assert.equal(reply.allow, expected.allow ?? null, label + ' Allow');
  assert.deepEqual(calls.splice(0), expected.calls ?? [], label + ' resolver calls');
  const body = expected.body;
  if (body.kind === 'empty') {
    assert.equal(reply.body, '', label);
  } else if (body.kind === 'plain') {
    assert.ok(reply.body.length > 0, label);
  } else {
    const result = JSON.parse(reply.body);
    if (body.kind === 'request-error') {
      assert.deepEqual(Object.keys(result), ['errors'], label);
      assert.ok(Array.isArray(result.errors) && result.errors.length === 1, label);
      assert.equal(typeof result.errors[0].message, 'string', label);
      assert.equal(result.errors[0].path, undefined, label);
    } else if (body.kind === 'execution') {
      assert.deepEqual(result.data, body.data, label);
      if (body.errorPath === undefined) {
        assert.deepEqual(Object.keys(result), ['data'], label);
      } else {
        assert.deepEqual(Object.keys(result).sort(), ['data', 'errors'], label);
        assert.ok(Array.isArray(result.errors) && result.errors.length === 1, label);
        assert.equal(result.errors[0].message, 'generated field failure', label);
        assert.deepEqual(result.errors[0].path, [body.errorPath], label);
      }
    }
  }
}

const textValues = ['café + 🧪&=', '東京? /#%', 'Ǣ λ\n"\\', 'alpha', ''];
const kinds = [
  'get', 'post', 'mutation', 'head', 'named-null', 'empty-options', 'get-mutation', 'bad-method',
  'no-accept', 'wildcard', 'weighted', 'excluded', 'not-acceptable', 'bad-content-type', 'missing-content-type',
  'quoted-charset', 'unknown-content-type-param', 'malformed-utf8', 'json-syntax', 'invalid-parameters',
  'invalid-url-variables', 'document-syntax', 'validation', 'unknown-operation', 'ambiguous-operation',
  'variable-coercion', 'field-error', 'null-data',
] as const;
type Kind = typeof kinds[number];

function fixture(seed: number, kind: Kind) {
  const prefix = 's' + seed.toString(36);
  const alias = 'value_' + prefix;
  const text = textValues[(seed >>> 5) % textValues.length] + (seed >>> 11);
  const useDefault = (seed & 4) === 0;
  const variables = useDefault ? {} : { value: text };
  const field = (seed & 8) === 0 ? 'read' : 'asyncRead';
  const value = prefix + ':' + (useDefault ? 'default' : text);
  const media = (seed & 2) === 0 ? modern : legacy;
  const headers: Record<string, string> = { accept: media, 'x-case': prefix };
  const get = (query: string, options: Record<string, string> = {}): RequestCase =>
    ({ method: 'GET', headers, search: new URLSearchParams({ query, ...options }) });
  const post = (body: unknown): RequestCase & { body: Uint8Array<ArrayBuffer> } => ({
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: utf8(JSON.stringify(body)),
  });
  const success = (data: unknown, calls: string[], type: typeof modern | typeof legacy = media): ExpectedReply =>
    ({ status: 200, media: type, body: { kind: 'execution', data }, calls });
  const requestError: Body = { kind: 'request-error' };
  const empty: Body = { kind: 'empty' };
  const noGraphQL = (status: number) => ({ status, media: plain, body: { kind: 'plain' } } as const);
  const same = (input: RequestCase, expected: ExpectedReply) => ({ input, expected, stockExpected: expected });
  const different = (input: RequestCase, expected: ExpectedReply, stockExpected: ExpectedReply) =>
    ({ input, expected, stockExpected });
  const error = (input: RequestCase, status: number, referenceStatus: number, type: typeof modern | typeof legacy = media) =>
    different(input, { status, media: modern, body: requestError },
      { status: referenceStatus, media: type, body: requestError });
  const named = `query Read($value: String) { ${alias}: ${field}(value: $value) } query Other { fatal }`;
  const readQuery = `{ ${alias}: ${field} }`;
  const readDefault = success({ [alias]: prefix + ':default' }, [field + ':' + prefix + ':default']);
  const readArgs = success({ [alias]: value }, [field + ':' + value]);
  const mutation = `mutation Write($value: String) { ${alias}: write(value: $value) }`;
  switch (kind) {
    case 'get':
      return same(get(named, {
        operationName: 'Read', variables: JSON.stringify(variables), extensions: JSON.stringify({ trace: text }),
      }), readArgs);
    case 'post':
      return same(post({
        query: named, operationName: 'Read', variables, extensions: { trace: text }, reserved: text,
      }), readArgs);
    case 'mutation':
      return same(post({ query: mutation, variables, extensions: null, operationName: null }),
        success({ [alias]: value }, ['write:' + value]));
    case 'head':
      return different({ ...get(readQuery), method: 'HEAD' },
        { status: 200, media, body: empty, calls: readDefault.calls },
        { status: 405, media: null, allow: 'GET, POST', body: empty });
    case 'named-null':
      return same(get(`query Read { fatal } query null ${readQuery}`, { operationName: 'null' }), readDefault);
    case 'empty-options':
      return different(get(readQuery, { variables: '', extensions: '', operationName: '' }), readDefault,
        { status: media === modern ? 400 : 200, media, body: requestError });
    case 'get-mutation':
      return different(get(mutation, { variables: JSON.stringify(variables) }),
        { status: 405, media: modern, allow: 'POST', body: requestError },
        { status: 405, media: null, allow: 'POST', body: requestError });
    case 'bad-method':
      return different({ method: seed & 1 ? 'PUT' : 'PATCH', headers }, { ...noGraphQL(405), allow: 'GET, HEAD, POST' },
        { status: 405, media: null, allow: 'GET, POST', body: empty });
    case 'no-accept':
      delete headers.accept;
      return different(get(readQuery), { ...readDefault, media: modern }, { ...readDefault, media: legacy });
    case 'wildcard':
      headers.accept = seed & 1 ? 'application/*' : '*/*';
      return different(get(readQuery), { ...readDefault, media: modern }, { ...readDefault, media: legacy });
    case 'weighted': {
      const alternate = media === modern ? legacy : modern;
      headers.accept = `${alternate};q=0.${1 + (seed % 4)}, ${media};q=0.9`;
      return different(get(readQuery), readDefault, { ...readDefault, media: alternate });
    }
    case 'excluded':
      headers.accept = `${modern};q=0, ${legacy};q=0`;
      return different(get(readQuery), noGraphQL(406), { ...readDefault, media: modern });
    case 'not-acceptable':
      headers.accept = seed & 1 ? 'text/plain' : 'text/*';
      return different(get(readQuery), noGraphQL(406), { status: 406, media: null, body: empty });
    case 'bad-content-type':
    case 'missing-content-type': {
      const input = post({ query: readQuery });
      if (kind === 'missing-content-type') delete input.headers['content-type'];
      else input.headers['content-type'] = seed & 1 ? 'text/plain' : 'application/json; charset=latin1';
      return different(input, { status: 415, media: modern, body: requestError },
        { status: 415, media: null, body: empty });
    }
    case 'quoted-charset':
    case 'unknown-content-type-param': {
      const input = post({ query: named, operationName: 'Read', variables });
      input.headers['content-type'] = kind === 'quoted-charset'
        ? 'Application/JSON; Charset="UTF-8"' : 'application/json; profile="example; profile"';
      return different(input, readArgs, { status: 415, media: null, body: empty });
    }
    case 'malformed-utf8': {
      const input = post({ query: named, operationName: 'Read', variables: { value: '~' } });
      const start = input.body.indexOf('~'.charCodeAt(0));
      assert.ok(start >= 0);
      input.body[start] = 0xc3;
      const replaced = prefix + ':\uFFFD';
      return different(input, { status: 400, media: modern, body: requestError },
        success({ [alias]: replaced }, [field + ':' + replaced]));
    }
    case 'json-syntax':
      return error({ ...post({}), body: utf8(seed & 1 ? '{"query":' : '[') }, 400, 400, legacy);
    case 'invalid-parameters': {
      const invalid = [
        {}, { query: 23 }, { query: readQuery, variables: [] }, { query: readQuery, extensions: false },
        { query: readQuery, operationName: 23 }, [{ query: readQuery }],
      ];
      return error(post(invalid[(seed >>> 10) % invalid.length]), 422, 400, legacy);
    }
    case 'invalid-url-variables':
      return error(get(readQuery, { variables: seed & 1 ? '{' : '[]' }), 422, 400, legacy);
    case 'document-syntax':
      return error(post({ query: seed & 1 ? 'query Read {' : '{' }), 400, media === modern ? 400 : 200);
    case 'validation':
      return error(post({ query: `{ ${alias}: missing }` }), 422, media === modern ? 400 : 200);
    case 'unknown-operation':
      return error(get(named, { operationName: 'Missing' }), 422, media === modern ? 400 : 200);
    case 'ambiguous-operation':
      return error(post({ query: named, variables }), 422, media === modern ? 400 : 200);
    case 'variable-coercion':
      return error(post({ query: mutation, variables: { value: (seed % 32768) + 1 } }), 422, 200);
    case 'field-error':
    case 'null-data': {
      const fatal = kind === 'null-data';
      const errorAlias = 'error_' + prefix;
      const name = fatal ? 'fatal' : 'failure';
      const fields = fatal ? '' : `${alias}: ${field}`;
      const data = fatal ? null : { [alias]: prefix + ':default', [errorAlias]: null };
      const calls = fatal ? [name] : [...(readDefault.calls ?? []), name];
      const result: ExpectedReply = { status: 294, media, body: { kind: 'execution', data, errorPath: errorAlias }, calls };
      return different(post({ query: `{ ${fields} ${errorAlias}: ${name} }` }), result, { ...result, status: 200 });
    }
  }
}

async function exercise(seed: number, kind: Kind) {
  const { input, expected, stockExpected } = fixture(seed, kind);
  const label = `${kind}, seed ${seed}`;
  try {
    const fetchReply = await sendFetch(input);
    check(fetchReply, expected, nativeCalls, 'Fetch ' + label);
    const nodeReply = await sendNode('native', input);
    check(nodeReply, expected, nativeCalls, 'Node ' + label);
    assert.deepEqual(nodeReply, fetchReply, 'Node/Fetch parity ' + label);
    const stockReply = await sendNode('reference', input);
    check(stockReply, stockExpected, stockCalls, 'graphql-http ' + label);
  } finally {
    nativeCalls.length = 0;
    stockCalls.length = 0;
  }
}

const fixedCases = [0x165a11, 0x165a1f].flatMap(seed => kinds.map(kind => ({ seed, kind })));
test.each(fixedCases)('fixed HTTP $kind with seed $seed', ({ seed, kind }) => exercise(seed, kind));
test.each(differentialSeeds(16))('HTTP with seed %i', seed => exercise(seed, kinds[(seed >>> 16) % kinds.length]));
