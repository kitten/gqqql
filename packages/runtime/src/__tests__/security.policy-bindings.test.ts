import { createGraphQL, graphqlTransportWs } from '../index';
import { expect, it, vi } from 'vitest';

const api = createGraphQL({ features: { fragmentArguments: true } });

function buildFanoutSchema(levels: number) {
  const levelFields = Array.from(
    { length: levels },
    (_, level) => `a${level}: Node b${level}: Node c${level}: Node`,
  ).join('\n    ');
  return `
    scalar Token
    type Query { node: Node }
    type Subscription { node: Node }
    type Node {
      ${levelFields}
      misc(xs: [Int]): Int
      bulk(ids: [ID]): Int
      list(n: Int): [Node]
      token(value: Token): String
    }
  `;
}

function buildFanoutDocument(
  operation: 'query' | 'subscription',
  levels: number,
  width: number,
  distinct: boolean,
  leafField: string,
) {
  const vars = Array.from({ length: width }, (_, i) => `$v${i}: Int`).join(', ');
  const init = Array.from({ length: width }, (_, i) => `v${i}: ${i}`).join(', ');
  const fragments: string[] = [];
  for (let level = 0; level < levels; level++) {
    const branches = ['a', 'b', 'c']
      .map((branch, index) => {
        const args = Array.from({ length: width }, (_, i) =>
          distinct && index > 0 && i === level % width
            ? `v${i}: ${index + width}`
            : `v${i}: $v${i}`,
        ).join(', ');
        return `${branch}${level} { ...F${level + 1}(${args}) }`;
      })
      .join(' ');
    fragments.push(`fragment F${level}(${vars}) on Node { ${branches} }`);
  }
  fragments.push(`fragment F${levels}(${vars}) on Node { ${leafField} }`);
  return `${operation} { node { ...F0(${init}) } }\n${fragments.join('\n')}`;
}

function recursiveNode(levels: number, leaves: Record<string, unknown>) {
  const node: Record<string, unknown> = { ...leaves };
  for (let level = 0; level < levels; level++) {
    node[`a${level}`] = node;
    node[`b${level}`] = node;
    node[`c${level}`] = node;
  }
  return node;
}

it('executes distinct-tuple fan-out queries under field policies without weakening cost or input limits', async () => {
  const levels = 3;
  const schema = api.schemaFromSDL(buildFanoutSchema(levels), {
    fieldPolicies: {
      'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 4, maxSize: 8 } },
      'Node.bulk': { bulkIds: { argument: 'ids', maxIds: 4 } },
    },
  });
  const node = recursiveNode(levels, {
    misc: (args: { xs: number[] }) => args.xs.reduce((sum, n) => sum + n, 0),
  });
  const run = api.createRunner({ schema, root: { node } });

  const query = buildFanoutDocument('query', levels, 4, true, 'misc(xs: [$v0, $v1, $v2, $v3])');
  const ok = await run.runOperation({ query }, { context: undefined });
  expect(ok.phase).toBe('execution');
  expect(ok.result).toMatchObject({
    data: {
      node: {
        a0: { a1: { a2: { misc: 6 }, c2: { misc: 10 } } },
        c0: { b1: { c2: { misc: 20 } } },
      },
    },
  });

  const oversized = buildFanoutDocument(
    'query',
    2,
    4,
    true,
    'misc(xs: [$v0, $v1, $v2, $v3]) bulk(ids: ["a", "b", "c", "d", "e"])',
  );
  const rejected = await run.runOperation({ query: oversized }, { context: undefined });
  expect(rejected.phase).toBe('input');
  expect(rejected.result).toMatchObject({
    errors: [{ extensions: { code: 'INPUT_LIMIT_EXCEEDED' } }],
  });
});

it('preserves cost totals across equal values, distinct values, and custom scalar hooks', async () => {
  const levels = 3;
  const schema = api.schemaFromSDL(buildFanoutSchema(levels), {
    fieldPolicies: {
      'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 10 } },
    },
  });
  const scalars = new Map([
    [
      'Token',
      {
        coerceLiteral: (_node: unknown, variables: Record<string, unknown>) => String(variables.v0),
      },
    ],
  ]);
  const leaf = 'misc(xs: [$v0, $v1, $v2, $v3])';
  const tokenLeaf = 'token(value: { a: $v0, b: $v1, c: $v2, d: $v3 })';
  const cases = [
    ['equal without scalar hooks', buildFanoutDocument('query', levels, 4, false, leaf), undefined],
    [
      'equal with unused scalar hook',
      buildFanoutDocument('query', levels, 4, false, leaf),
      scalars,
    ],
    [
      'equal with active scalar hook',
      buildFanoutDocument('query', levels, 4, false, tokenLeaf),
      scalars,
    ],
    [
      'distinct without scalar hooks',
      buildFanoutDocument('query', levels, 4, true, leaf),
      undefined,
    ],
    [
      'distinct with active scalar hook',
      buildFanoutDocument('query', levels, 4, true, tokenLeaf),
      scalars,
    ],
  ] as const;

  const expectedTotal = 1 + 3 + 9 + 27 + 27;
  for (const [, query, configuredScalars] of cases) {
    const pass = api.createRunner({
      schema,
      root: { node: null },
      scalars: configuredScalars,
      security: { limits: { maxOperationCost: expectedTotal } },
    });
    expect((await pass.runOperation({ query }, { context: undefined })).phase).toBe('execution');

    const fail = api.createRunner({
      schema,
      root: { node: null },
      scalars: configuredScalars,
      security: { limits: { maxOperationCost: expectedTotal - 1 } },
    });
    expect(await fail.runOperation({ query }, { context: undefined })).toMatchObject({
      phase: 'input',
      result: { errors: [{ extensions: { code: 'OPERATION_LIMIT_EXCEEDED' } }] },
    });
  }
});

it('delivers distinct-tuple WebSocket subscriptions with field policies and custom scalar hooks', async () => {
  const levels = 2;
  const schema = api.schemaFromSDL(buildFanoutSchema(levels), {
    fieldPolicies: {
      'Node.list': { pagination: { sizeArgument: 'n', defaultSize: 2, maxSize: 10 } },
    },
  });
  const coerceLiteral = vi.fn(
    (_node: unknown, variables: Record<string, unknown>) => `${variables.v0}:${variables.v1}`,
  );
  const scalars = new Map([['Token', { coerceLiteral }]]);
  const query = buildFanoutDocument(
    'subscription',
    levels,
    2,
    true,
    'token(value: { v0: $v0, v1: $v1 })',
  );
  const pushes: ((value: unknown) => void)[] = [];
  const events = [0, 1].map(
    () =>
      new Promise(resolve => {
        pushes.push(resolve);
      }),
  );
  const attached = api.createWebSocketRunner({
    schema,
    scalars,
    subscribeResolvers: {
      'Subscription.node': async function* () {
        for (const event of events) yield await event;
      },
    },
    resolvers: {
      'Node.token': (_parent, args) => args.value,
    },
  });
  const delivered: { type: string; id: string; payload: { data: Record<string, unknown> } }[] = [];
  let notifyNext: (() => void) | undefined;
  const waitForNext = (count: number) =>
    new Promise<void>(resolve => {
      if (delivered.length >= count) resolve();
      else {
        notifyNext = () => {
          if (delivered.length >= count) resolve();
        };
      }
    });
  const connection = attached({
    protocol: graphqlTransportWs,
    close: vi.fn(),
    send(text) {
      const frame = JSON.parse(text) as {
        type: string;
        id: string;
        payload: { data: Record<string, unknown> };
      };
      if (frame.type === 'next') {
        delivered.push(frame);
        notifyNext?.();
      }
    },
  });
  await connection.receive('{"type":"connection_init"}');
  await connection.receive(JSON.stringify({ type: 'subscribe', id: 's1', payload: { query } }));

  const expected = {
    data: {
      node: {
        a0: { a1: { token: '0:1' }, b1: { token: '0:3' }, c1: { token: '0:4' } },
        b0: { a1: { token: '3:1' }, b1: { token: '3:3' }, c1: { token: '3:4' } },
        c0: { a1: { token: '4:1' }, b1: { token: '4:3' }, c1: { token: '4:4' } },
      },
    },
  };
  pushes[0]({ node: recursiveNode(levels, {}) });
  await waitForNext(1);
  pushes[1]({ node: recursiveNode(levels, {}) });
  await waitForNext(2);
  connection.closed();

  expect(delivered).toHaveLength(2);
  expect(delivered[0].payload).toMatchObject(expected);
  expect(delivered[1].payload).toMatchObject(expected);
});
