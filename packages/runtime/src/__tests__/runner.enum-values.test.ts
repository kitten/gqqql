import { expect, test, vi } from 'vitest';
import { createGraphQL } from '../index';

const api = createGraphQL();
const schema = api.schemaFromSDL(`
  enum State { IN_QUEUE DONE }
  input Filter { states: [State!]! = [IN_QUEUE], next: Filter }
  type Query { jobs(filter: Filter = {}, state: State = IN_QUEUE): [Job!]! }
  type Job { state: State!, label: String! }
`);
const query = `query Read($state:State = IN_QUEUE, $filter:Filter) {
  a: jobs(filter:$filter, state:$state) {state label}
  b: jobs(filter:{next:{states:[$state, DONE]}}) {state}
  c: jobs {state}
}`;

test('snapshots mappings per runner and binds nested filters and repeated alias defaults once', async () => {
  const members = new Map([['IN_QUEUE', 'in-queue']]);
  const enumValues = new Map([['State', members]]);
  const create = () => {
    const calls: unknown[] = [];
    const runner = api.createRunner({
      schema,
      enumValues,
      resolvers: {
        'Query.jobs': (_, args, __, field) => {
          calls.push([args, field.variables.state]);
          return [{ state: args.state, label: 'in-queue' }];
        },
      },
    });
    return { runner, calls };
  };
  const first = create();
  members.set('IN_QUEUE', 'queued');
  const second = create();
  enumValues.clear();
  members.clear();
  for (let i = 0; i < 3; i++) {
    for (const [{ runner, calls }, internal] of [
      [first, 'in-queue'],
      [second, 'queued'],
    ] as const) {
      const variables = { filter: { next: { states: 'IN_QUEUE' } } };
      const outcome = await runner.runOperation({ query, variables }, {});
      expect(outcome.result).toEqual({
        data: {
          a: [{ state: 'IN_QUEUE', label: 'in-queue' }],
          b: [{ state: 'IN_QUEUE' }],
          c: [{ state: 'IN_QUEUE' }],
        },
      });
      expect(calls.splice(0)).toEqual([
        [
          { filter: { states: [internal], next: { states: [internal] } }, state: internal },
          internal,
        ],
        [
          { filter: { states: [internal], next: { states: [internal, 'DONE'] } }, state: internal },
          internal,
        ],
        [{ filter: { states: [internal] }, state: internal }, internal],
      ]);
    }
  }
});

test('keeps introspection and defaults public and rejects domain strings before dispatch', async () => {
  const enumValues = new Map([['State', new Map([['IN_QUEUE', 'queued']])]]);
  const resolve = vi.fn(() => []);
  const runner = api.createRunner({
    schema,
    enumValues,
    resolvers: { 'Query.jobs': resolve },
    security: { maskErrors: false },
  });
  const result = await runner.runOperation(
    {
      query: `{
    state:__type(name:"State"){kind enumValues{name}}
    filter:__type(name:"Filter"){inputFields{name defaultValue}}
    query:__type(name:"Query"){fields{args{name defaultValue}}}
  }`,
    },
    {},
  );
  expect(result.result).toMatchObject({
    data: {
      state: { kind: 'ENUM', enumValues: [{ name: 'IN_QUEUE' }, { name: 'DONE' }] },
      filter: {
        inputFields: [
          { name: 'states', defaultValue: '[IN_QUEUE]' },
          { name: 'next', defaultValue: null },
        ],
      },
      query: {
        fields: [
          {
            args: [
              { name: 'filter', defaultValue: '{}' },
              { name: 'state', defaultValue: 'IN_QUEUE' },
            ],
          },
        ],
      },
    },
  });
  expect(await runner.runOperation({ query: '{jobs(state:queued){state}}' }, {})).toMatchObject({
    phase: 'validation',
  });
  expect(
    await runner.runOperation(
      { query, variables: { filter: { next: { states: ['DONE', 'queued'] } } } },
      {},
    ),
  ).toMatchObject({
    phase: 'input',
    result: { errors: [{ extensions: { inputPath: ['filter', 'next', 'states', 1] } }] },
  });
  expect(resolve).not.toHaveBeenCalled();
});

test('validates enum configuration even when skipping schema validation', () => {
  const options = {
    schema,
    validateSchema: false,
    enumValues: new Map([['State', new Map([['IN_QUEUE', 'DONE']])]]),
  };
  expect(() => api.createRunner(options)).toThrow(/Ambiguous/);
  expect(() => api.createWebSocketRunner(options)).toThrow(/Ambiguous/);
});

test('shares scalar literal preparation without changing opaque values or remapping enum variables', async () => {
  const api = createGraphQL({ features: { fragmentArguments: true } });
  const schema = api.schemaFromSDL(
    'enum State { A B } scalar Opaque type Query { echo(s:State, token:Opaque): State }',
  );
  const token = { s: 'A' };
  const coerceLiteral = vi.fn(() => token);
  const received: { readonly s?: unknown; readonly token?: unknown }[] = [];
  const runner = api.createRunner({
    schema,
    enumValues: new Map([
      [
        'State',
        new Map([
          ['A', 'B'],
          ['B', 'A'],
        ]),
      ],
    ]),
    scalars: new Map([['Opaque', { coerceLiteral }]]),
    resolvers: {
      'Query.echo': (_, args) => {
        received.push(args);
        return args.s;
      },
    },
  });
  const query =
    'query($s:State){ ...F(s:$s) } fragment F($s:State = A) on Query { echo(s:$s,token:"A") }';
  for (const variables of [{ s: 'A' }, {}, { s: 'B' }]) {
    const outcome = await runner.runOperation({ query, variables }, {});
    expect(outcome.result).toEqual({ data: { echo: variables.s ?? 'A' } });
  }
  expect(received).toEqual([
    { s: 'B', token },
    { s: 'B', token },
    { s: 'A', token },
  ]);
  for (const args of received) expect(args.token).toBe(token);
  expect(coerceLiteral).toHaveBeenCalledOnce();
});

test('binds trusted plans to the runner snapshot on every execution', async () => {
  const query = '{ jobs(state:IN_QUEUE) {state} }';
  const runner = api.createRunner({
    schema,
    trustedDocuments: new Map([['jobs', query]]),
    enumValues: new Map([['State', new Map([['IN_QUEUE', 'in-queue']])]]),
    plainResolvers: {
      'Query.jobs': (_, args) => (args.state === 'in-queue' ? [{ state: 'in-queue' }] : []),
    },
  });
  for (let i = 0; i < 2; i++) {
    expect((await runner.runOperation({ documentId: 'jobs' }, {})).result).toEqual({
      data: { jobs: [{ state: 'IN_QUEUE' }] },
    });
  }
});

test('shares compiled mappings across direct calls and runners without caching a mutable map', async () => {
  const members = new Map([['IN_QUEUE', 'queued']]);
  const values = new Map([['State', members]]);
  const compiled = api.compileEnumValues(schema, values);
  const document = api.parse('{ jobs { state label } }');
  const options = {
    schema,
    plainResolvers: {
      'Query.jobs': (_: unknown, { state }: { state: string }) => [{ state, label: state }],
    },
  };
  const runner = api.createRunner({ ...options, enumValues: compiled });
  for (const name of ['waiting', 'pending', 'IN_QUEUE']) {
    members.set('IN_QUEUE', name);
    const expected = { data: { jobs: [{ state: 'IN_QUEUE', label: 'queued' }] } };
    expect(api.execute({ ...options, document, enumValues: compiled })).toEqual(expected);
    expect(api.execute({ ...options, document, enumValues: values })).toEqual({
      data: { jobs: [{ state: 'IN_QUEUE', label: name }] },
    });
    expect((await runner.runOperation({ query: '{ jobs { state label } }' }, {})).result).toEqual(
      expected,
    );
  }
});
