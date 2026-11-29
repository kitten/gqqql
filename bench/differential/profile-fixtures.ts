// @ref LLP 0004#differential-mutation-coverage
export const profileSeeds = [5, 12, 19, 26, 33, 40];

export function fragmentFixture(seed: number) {
  const value = seed + 1;
  const fallback = (seed % 4) + 2;
  return {
    seed,
    features: { fragmentArguments: true },
    sdl: 'type Query { echo(value: Int!): Int! }',
    source: `query Read($value: Int!) {
      ...Entry(local: $value)
      ...Fallback
    }
    fragment Entry($local: Int!) on Query { forwarded: echo(value: $local) }
    fragment Fallback($local: Int! = ${fallback}) on Query { defaulted: echo(value: $local) }`,
    variables: { value },
    resolvers: { 'Query.echo': (_: unknown, args: Readonly<Record<string, unknown>>) => args.value },
    data: { forwarded: value, defaulted: fallback },
  };
}

export function incrementalFixture(seed: number) {
  const label = 'stage' + seed;
  const stream = (seed & 1) !== 0;
  const variables = stream ? { count: seed % 3 } : { enabled: true };
  const values = [seed, seed + 1, seed + 2, seed + 3];
  return {
    seed,
    features: { incrementalDelivery: true },
    incremental: true,
    sdl: 'type Query { item: Item! values: [Int!]! } type Item { id: Int! detail: String! }',
    source: stream
      ? `query ($count: Int!) { values @stream(initialCount: $count, label: "${label}") }`
      : `query ($enabled: Boolean!) { item { id ... @defer(if: $enabled, label: "${label}") { detail } } }`,
    variables,
    root: { values, item: { id: seed, detail: 'item' + seed } },
    label,
    stream,
    initial: stream ? { values: values.slice(0, seed % 3) } : { item: { id: seed } },
    patch: stream ? values.slice(seed % 3) : { detail: 'item' + seed },
    path: stream ? ['values'] : ['item'],
  };
}
