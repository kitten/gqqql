// @ref LLP 0004#differential-mutation-coverage
export const profileSeeds = [0x65c, 0x65d, 0x65e, 0x65f];
export const fragmentOptions = { fragmentArguments: true };
export const stagedOptions = { ...fragmentOptions, incrementalDelivery: true };
export const profileSDL = `
  type Query { left: Row! right: Row! values: [Int!]! }
  type Row { value(n: Int = 100): Int }
`;

const value = ({ n }: { n: number | null }) => n;
const resolvers = { 'Row.value': (_parent: unknown, args: Readonly<Record<string, unknown>>) => args.n };

export function fragmentFixture(seed: number) {
  const source = `
    query ($n: Int!, $show: Boolean!) {
      left { ...Outer(n: $n, show: $show) }
      right { ...Outer(n: null, show: true) }
      fallback: right { ...Outer(show: true) }
      omitted: left { ...Omitted }
    }
    fragment Outer($n: Int = ${seed}, $show: Boolean!) on Row {
      ...Inner(n: $n) @include(if: $show)
      local: value(n: $n)
    }
    fragment Inner($n: Int) on Row { nested: value(n: $n) }
    fragment Omitted($n: Int) on Row { fieldDefault: value(n: $n) }
  `;
  const invalid = source.replace('...Inner(n: $n)', '...Inner(n: "wrong")');
  const merges = [seed, seed + 1].map(alternate => ({
    valid: alternate === seed,
    source: `{
      left { ...Conditional(show: true, n: ${seed}) }
      left { ...Conditional(show: true, n: ${alternate}) }
    }
    fragment Conditional($show: Boolean!, $n: Int!) on Row {
      value(n: $n) @include(if: $show)
    }`,
  }));
  const root = { left: { value }, right: { value } };
  const requests = [true, false].map(show => {
    const n = seed + Number(show) + 1;
    return { variables: { n, show }, root, resolvers, expected: { data: {
      left: { ...(show && { nested: n }), local: n },
      right: { nested: null, local: null },
      fallback: { nested: seed, local: seed },
      omitted: { fieldDefault: 100 },
    } } };
  });
  return { source, invalid, merges, requests };
}

export const deliveryCases = profileSeeds.flatMap(seed => (['defer', 'stream'] as const).map(kind => ({ seed, kind })));

export function deliveryFixture(seed: number, kind: 'defer' | 'stream') {
  const label = kind + seed;
  const count = seed % 3;
  const values = [seed, seed + 1, seed + 2, seed + 3];
  const stream = kind === 'stream';
  const source = stream
    ? `query ($enabled: Boolean!, $count: Int!) {
        numbers: values @stream(if: $enabled, initialCount: $count, label: "${label}")
      }`
    : `query ($enabled: Boolean!) {
        entry: left { immediate: value ...Later(n: ${seed}) @defer(if: $enabled, label: "${label}") }
      }
      fragment Later($n: Int!) on Row { late: value(n: $n) }`;
  const root = { left: { value }, values };
  const requests = [false, true].map(enabled => ({
    variables: stream ? { enabled, count } : { enabled }, root, resolvers,
  }));
  return { label, count, values, source, requests };
}
