// @ref LLP 0004#tests-that-are-not-model-checking

type Resolver = (parent: unknown, args: Readonly<Record<string, unknown>>) => unknown;

export interface ExecutionCase {
  sdl: string;
  source: string;
  variables: Record<string, unknown>;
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
    }
  `;
  const source = `
    query Read($filter: Filter = { tone: COOL }, $show: Boolean! = true, $hide: Boolean! = false) {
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
    }
    fragment ShelfFields on Shelf {
      rows: sections { text note @include(if: $show) }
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
    { marker: 'throw', read: () => { throw new Error('sample threw'); } },
    { marker: 'reject', read: async () => { throw new Error('sample rejected'); } },
    { marker: 'null', read: () => null },
  ];
  const start = (variant >>> 6) % outcomes.length;

  return {
    sdl,
    source,
    variables: {
      ...(variant & 16 ? {
        filter: { tone, weight: useListInput ? offset : null, label: null },
      } : {}),
      ...(variant & 32 ? { show: false, hide: true } : {}),
    },
    root: {
      shelves: [{ sections }, { sections: [] }],
      entries: [requiredItems ? entries : [...entries, null], [photo], []],
      samples: [...outcomes.slice(start), ...outcomes.slice(0, start)].map(sample => [sample]),
      maybe: variant & 64 ? { sections } : null,
    },
    resolve: {
      'Query.summary': (_parent, { filter }) => {
        if (filter === null) return 'null';
        const { tone, weight, label } = filter as Record<string, unknown>;
        return JSON.stringify([tone, weight, label]);
      },
      'Sample.value': parent => (parent as (typeof outcomes)[number]).read(),
    },
  };
}
