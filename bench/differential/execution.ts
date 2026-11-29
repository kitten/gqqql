// @ref LLP 0004#tests-that-are-not-model-checking

type Resolver = (parent: unknown, args: Readonly<Record<string, unknown>>) => unknown;
export const resolverErrorMessages = {
  thrown: 'sample threw',
  rejected: 'sample rejected',
  listItem: 'matrix item rejected',
};

export interface ExecutionCase {
  sdl: string;
  source: string;
  operationName: string;
  variables: Record<string, unknown>;
  variablesValid: boolean;
  root: Record<string, unknown>;
  resolve?: Record<string, Resolver>;
}

export function makeExecutionCase(seed: number): ExecutionCase {
  const variant = seed >>> 0;
  const useUnion = (variant & 1) !== 0;
  const requiredItems = (variant & 2) !== 0;
  const requiredValue = (variant & 4) !== 0;
  const useListInput = (variant & 8) !== 0;
  const offset = (Math.imul(variant, 2654435761) >>> 0) % 100;
  const tone = variant & 16 ? 'COOL' : 'WARM';
  const inputFault = (variant >>> 8) % 10;
  const operationName = 'Read' + (variant % 37);
  if ((variant >>> 24) % 13 === 0) {
    return {
      sdl: 'schema { query: Query } type Query { fatal: Int! } extend type Query { sibling: Int }',
      source: `query ${operationName} { value: fatal sibling }`,
      operationName,
      variablesValid: true,
      variables: {},
      root: { fatal: null, sibling: offset },
    };
  }
  const shelfFields = variant & 512
    ? 'rows: sections { text } rows: sections { note @include(if: $show) }'
    : 'rows: sections { text note @include(if: $show) }';

  const sdl = `
    enum Tone { WARM COOL }
    input Filter {
      tone: Tone = WARM
      weight: ${useListInput ? '[Int!] = [2, 3]' : 'Int = 2'}
      label: String = "input"
    }
    ${useUnion ? 'union Entry = Article | Photo' : 'interface Entry { id: ID! tone: Tone! }'}
    type Article${useUnion ? '' : ' implements Entry'} {
      id: ID!
      tone: Tone!
      sections: [Section${requiredItems ? '!' : ''}]!
    }
    type Photo${useUnion ? '' : ' implements Entry'} {
      id: ID!
      tone: Tone!
      width: Int!
    }
    type Section { text: String! note: String }
    type Shelf { sections: [Section${requiredItems ? '!' : ''}]! }
    type Sample { value: Int${requiredValue ? '!' : ''} marker: String! }
    type Query {
      shelves: [Shelf!]!
      entries: [[Entry${requiredItems ? '!' : ''}]!]!
      summary(filter: Filter = { label: "argument" }): String!
      samples: [[Sample${requiredItems ? '!' : ''}]]!
      maybe: Shelf
        candidate: Entry
        matrix: [[Int]]
    }
  `;
  const source = `
    ${variant & 1024 ? 'query Other { matrix }' : ''}
    query ${operationName}($filter: Filter = { tone: COOL }, $show: Boolean! = true, $hide: Boolean! = false) {
      concrete: shelves { ...ShelfFields }
      mixed: entries {
        kind: __typename
        ${useUnion ? '' : 'key: id shade: tone'}
        ... on Article {
          ${useUnion ? 'key: id shade: tone' : ''}
          sections { text note @skip(if: $hide) }
        }
        ... on Photo {
          ${useUnion ? 'key: id shade: tone' : ''}
          width @include(if: $show)
        }
      }
      supplied: summary(filter: $filter)
      defaulted: summary
      explicitNull: summary(filter: null)
      outcomes: samples { result: value marker }
      maybe { ...ShelfFields }
      candidate { __typename ... on Article { id } ... on Photo { id } }
      grid: matrix
    }
    fragment ShelfFields on Shelf {
      ${shelfFields}
    }
  `;

  const sections = [
    { text: `section ${offset}`, note: null },
    ...(requiredItems ? [] : [null]),
    { text: 'last section', note: 'visible' },
  ];
  const article = { __typename: 'Article', id: `a${offset}`, tone, sections };
  const photo = { __typename: 'Photo', id: `p${offset}`, tone, width: offset + 1 };
  const entries = variant & 32 ? [photo, article] : [article, photo];
  const outcomes = [
    { marker: 'value', read: () => offset },
    { marker: 'fulfilled', read: async () => offset + 1 },
    { marker: 'throw', read: () => { throw new Error(resolverErrorMessages.thrown); } },
    { marker: 'reject', read: async () => { throw new Error(resolverErrorMessages.rejected); } },
    { marker: 'null', read: () => null },
  ];
  const start = (variant >>> 6) % outcomes.length;
  const input = inputFault === 0 ? { tone: 'INVALID' }
    : inputFault === 1 ? { weight: useListInput ? [1, null] : 'not an integer' }
    : inputFault === 2 ? { unknownKey: false }
    : inputFault === 3 ? [tone]
    : undefined;
  const candidate = (variant >>> 12) % 4;

  return {
    sdl,
    source,
    operationName,
    variablesValid: input === undefined,
    variables: {
      ...(input !== undefined ? { filter: input } : variant & 16 ? {
        filter: { tone, weight: useListInput ? offset : null, label: null },
      } : {}),
      ...(variant & 32 ? { show: false, hide: true } : {}),
    },
    root: {
      shelves: [{ sections }, { sections: [] }],
      entries: [requiredItems ? entries : [...entries, null], [photo], []],
      samples: [...outcomes.slice(start), ...outcomes.slice(0, start)].map(sample => [sample]),
      maybe: variant & 64 ? { sections } : null,
      candidate: [article, null, { __typename: 'Shelf' }, { __typename: 'Missing' }][candidate],
    },
    resolve: {
      'Query.summary': (_parent, { filter }) => {
        if (filter === null) return 'null';
        const { tone, weight, label } = filter as Record<string, unknown>;
        return JSON.stringify([tone, weight, label]);
      },
      'Sample.value': parent => (parent as (typeof outcomes)[number]).read(),
      'Query.matrix': () => [
        [null, offset, ...(variant & 128 ? [Promise.reject(new Error(resolverErrorMessages.listItem))] : [])],
        variant & 256 ? null : [],
      ],
    },
  };
}
