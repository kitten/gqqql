type Fields = Readonly<Record<string, unknown>>;
export type ReadField = (parent: unknown, args: Fields) => unknown;

export interface ExecutionWorkload {
  readonly name: string;
  readonly sdl: string;
  readonly query: string;
  readonly root: Fields;
  readonly variables?: Fields;
  readonly resolvers: Readonly<Record<string, ReadField>>;
  readonly expected: Fields;
  readonly lazyField?: string;
}

export function property(name: string): ReadField {
  return parent => (parent as Fields)[name];
}

const widgetSchema = `
  type Query { items: [Widget!]! item: Widget! }
  type Widget { id: Int! label: String! child: Widget lazy: Int! }
`;
const widgetResolvers = {
  'Widget.id': property('id'),
  'Widget.label': property('label'),
  'Widget.child': property('child'),
};

export function flat(size: number): ExecutionWorkload {
  const items = Array.from({ length: size }, (_, id) => ({ id, label: 'item-' + id }));
  return {
    name: 'flat ' + size, sdl: widgetSchema, query: '{ items { key: id label } }',
    root: { items }, resolvers: widgetResolvers,
    expected: { items: items.map(({ id, label }) => ({ key: id, label })) },
  };
}

function chain(depth: number, index: number, key: string): Fields {
  let child: Fields = { [key]: index * depth + depth - 1 };
  for (let level = depth - 2; level >= 0; level--) {
    child = { [key]: index * depth + level, child };
  }
  return child;
}

export function tree(depth: number, breadth?: number): ExecutionWorkload {
  let selection = 'key: id';
  for (let level = 1; level < depth; level++) selection = 'key: id child { ' + selection + ' }';
  if (breadth === undefined) {
    return {
      name: 'deep narrow ' + depth, sdl: widgetSchema, query: '{ item { ' + selection + ' } }',
      root: { item: chain(depth, 0, 'id') }, resolvers: widgetResolvers,
      expected: { item: chain(depth, 0, 'key') },
    };
  }
  return {
    name: 'tree in list ' + depth + 'x' + breadth,
    sdl: widgetSchema, query: '{ items { ' + selection + ' } }',
    root: { items: Array.from({ length: breadth }, (_, i) => chain(depth, i, 'id')) },
    resolvers: widgetResolvers,
    expected: { items: Array.from({ length: breadth }, (_, i) => chain(depth, i, 'key')) },
  };
}

export const lazySize = 1_000;
const lazyList: ExecutionWorkload = {
  name: 'lazy list ' + lazySize, sdl: widgetSchema, query: '{ items { computed: lazy } }',
  root: { items: Array.from({ length: lazySize }, (_, id) => ({ id })) },
  resolvers: {},
  lazyField: 'Widget.lazy',
  expected: { items: Array.from({ length: lazySize }, (_, id) => ({ computed: id * 2 + 1 })) },
};

const blogSchema = `
  type Query { feed: [Article!]! article(id: ID!): Article! }
  type Article {
    id: ID!
    title: String!
    published: Boolean!
    author: Author!
    keywords: [String!]!
    badges: [Badge!]!
  }
  type Author {
    name: String!
    picture(width: Int!, height: Int!): Image!
    articles: [Article!]!
  }
  type Badge { label: String! color: String! }
  type Image { url: String! width: Int! height: Int! }
`;
const variables = { id: '2', width: 300, height: 500 };
const author = { name: 'Sam', articles: [] as Fields[] };
const articles = Array.from({ length: 25 }, (_, index) => ({
  id: String(index + 1), title: 'Article ' + (index + 1),
  published: index % 2 === 0, keywords: ['graphql', 'bench'], author,
  badges: Array.from({ length: 25 }, (_, badge) => ({
    label: 'Badge ' + (index + 1) + '/' + badge, color: badge % 2 ? 'green' : 'blue',
  })),
}));
author.articles = articles;
const root = { feed: articles.slice(0, 10), articles };
const sparse = {
  'Query.article': (parent: unknown, args: Fields) => (parent as typeof root).articles[Number(args.id) - 1],
  'Author.picture': (_parent: unknown, args: Fields) => ({
    url: 'image/' + args.width + 'x' + args.height, width: args.width, height: args.height,
  }),
};
const dense = {
  ...sparse,
  'Query.feed': property('feed'),
  'Article.id': property('id'),
  'Article.title': property('title'),
  'Article.published': property('published'),
  'Article.author': property('author'),
  'Article.keywords': property('keywords'),
  'Article.badges': property('badges'),
  'Badge.label': property('label'),
  'Badge.color': property('color'),
  'Author.name': property('name'),
  'Author.articles': property('articles'),
  'Image.url': property('url'),
  'Image.width': property('width'),
  'Image.height': property('height'),
};

function blog(name: string, resolvers: ExecutionWorkload['resolvers'], nested = false): ExecutionWorkload {
  return {
    name, sdl: blogSchema, root, variables, resolvers,
    query: `
      query Blog($id: ID!, $width: Int!, $height: Int!) {
        feed { id title }
        article(id: $id) {
          ...Summary
          author {
            name
            picture(width: $width, height: $height) { url width height }
            ${nested ? 'articles { ...Summary keywords badges { label color } }' : ''}
          }
        }
      }
      fragment Summary on Article { id title published }
    `,
    expected: {
      feed: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), title: 'Article ' + (i + 1) })),
      article: {
        id: '2', title: 'Article 2', published: false,
        author: {
          name: 'Sam', picture: { url: 'image/300x500', width: 300, height: 500 },
          ...(nested ? {
            articles: Array.from({ length: 25 }, (_, i) => ({
              id: String(i + 1), title: 'Article ' + (i + 1), published: i % 2 === 0,
              keywords: ['graphql', 'bench'],
              badges: Array.from({ length: 25 }, (_, j) => ({
                label: 'Badge ' + (i + 1) + '/' + j, color: j % 2 === 0 ? 'blue' : 'green',
              })),
            })),
          } : {}),
        },
      },
    },
  };
}

const introspection: ExecutionWorkload = {
  name: 'introspection', sdl: blogSchema, root, resolvers: { 'Article.id': property('id') },
  query: `{
    __schema { queryType { name kind } mutationType { name } subscriptionType { name } }
    articleType: __type(name: "Article") {
      name kind
      fields { name type { kind name ofType { kind name ofType { kind name } } } }
    }
    feed { id }
  }`,
  expected: {
    __schema: { queryType: { name: 'Query', kind: 'OBJECT' }, mutationType: null, subscriptionType: null },
    articleType: {
      name: 'Article', kind: 'OBJECT',
      fields: [
        ...[['id', 'SCALAR', 'ID'], ['title', 'SCALAR', 'String'], ['published', 'SCALAR', 'Boolean'], ['author', 'OBJECT', 'Author']]
          .map(([name, kind, type]) => ({
            name, type: { kind: 'NON_NULL', name: null, ofType: { kind, name: type, ofType: null } },
          })),
        ...['keywords', 'badges'].map(name => ({
          name, type: {
            kind: 'NON_NULL', name: null, ofType: { kind: 'LIST', name: null, ofType: { kind: 'NON_NULL', name: null } },
          },
        })),
      ],
    },
    feed: Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1) })),
  },
};

function typeFanout(count: number, density: 'sparse' | 'dense'): ExecutionWorkload {
  const fields = Array.from({ length: 32 }, (_, i) => 'f' + i);
  const definitions = (names: readonly string[]) => names.map(name => name + ': Int').join(' ');
  const records = Array.from({ length: count }, (_, i) => {
    const names = density === 'dense'
      ? Array.from({ length: 18 }, (_, j) => fields[(i + j) % fields.length])
      : [i % 4 === 0 ? fields[(i / 4) % fields.length] : 'otherA', 'otherB'];
    return 'type Record' + i + ' { ' + definitions(names) + ' }';
  });
  const item = Object.fromEntries(fields.map((name, i) => [name, i]));
  return {
    name: 'type fan-out ' + count + ' ' + density,
    sdl: ['type Query { item: Item! }', 'type Item { ' + definitions(fields) + ' }', ...records].join('\n'),
    query: '{ item { ...Fields } } fragment Fields on Item { ' + fields.join(' ') + ' }',
    root: { item }, resolvers: { 'Query.item': property('item') }, expected: { item: { ...item } },
  };
}

export const executionWorkloads = [
  ...[1, 10, 100, 1_000, 10_000].map(flat),
  ...[1, 6, 18].flatMap(depth => [10, 100].map(breadth => tree(depth, breadth))),
  lazyList,
  ...Array.from({ length: 18 }, (_, i) => tree(i + 1)),
  introspection,
  typeFanout(20, 'sparse'),
  typeFanout(500, 'sparse'),
  typeFanout(500, 'dense'),
  blog('few resolvers', sparse),
  blog('many resolvers', dense),
  blog('nested arrays', dense, true),
];
