// @ref LLP 0004#tests-that-are-not-model-checking
const sdl = `
  directive @trace(label: String) repeatable on QUERY | FIELD | FRAGMENT_DEFINITION
  directive @bound on VARIABLE_DEFINITION

  interface Node { id: ID! }
  type Item implements Node { id: ID!, title: String, related: Item }
  type Other implements Node { id: ID!, count: Int }
  union Result = Item | Other

  enum Order { ASC DESC }
  input Filter {
    term: String!
    order: Order
    weights: [[Float!]!]
  }

  type Query {
    item(id: ID!): Item
    node: Node
    result: Result
    search(filter: Filter): [Item!]!
    say(text: String, count: Int, ratio: Float): String
  }
  type Mutation { rename(id: ID!, title: String!): Item }
  type Subscription { changed: Item, removed: ID }
`;

const separators = [' ', '\t, ', '\r\n', ', # separator 🧪\r', '\uFEFF\n'];
const strings = [
  '""',
  '"café 🧪"',
  String.raw`"quote: \" slash: \\ solidus: \/ line: \n"`,
  String.raw`"\u03BB\uD83E\uDDEA\u{1F9EA}"`,
  '"""\r\n    first line\r\n      indented line\r\n    last line\r\n    """',
  String.raw`"""an escaped \""" delimiter and a \ backslash"""`,
];
const integers = ['-0', '0', '-2147483648', '2147483647'];
const floats = ['0.0', '-0.125', '7E+2', '-9e-3', '1.2e0'];

function makeValidSource(index: number, alias: string, sample: number): string {
  const separator = separators[sample % separators.length];
  const text = strings[sample % strings.length];
  const count = integers[sample % integers.length];
  const ratio = floats[sample % floats.length];
  const fragment = `Details_${alias}`;

  switch (index % 8) {
    case 0:
      return `{${separator}${alias}:say(text:${text}${separator}count:${count}${separator}ratio:${ratio})${separator}} # EOF`;
    case 1:
      return `query Read_${alias}($id: ID! = "default" @bound, $show: Boolean! = true)
        @trace(label: "start") @trace {
        item(id: $id) {
          ...${fragment} @include(if: $show)
          ... @skip(if: false) { id }
        }
      }
      fragment ${fragment} on Item @trace { ${alias}: title related { id } }`;
    case 2:
      return `query Filter_${alias}($weights: [[Float!]!] = [[${ratio}, 1], []]) {
        search(filter: {term: ${text}, order: DESC, weights: $weights}) { ${alias}: id }
      }`;
    case 3:
      return `fragment ${fragment} on Node { id }
      query Abstract_${alias} {
        node { ...${fragment} ... on Item { title } }
        result { __typename ...${fragment} ... on Other { count } }
      }
      query Lookup_${alias} { item(id: ${count}) { ...${fragment} } }`;
    case 4:
      return `mutation Rename_${alias}($title: String! = ${text}) {
        ${alias}: rename(id: "item", title: $title) { id title }
      }`;
    case 5:
      return `subscription Watch_${alias} {
        ...${fragment}
      }
      fragment ${fragment} on Subscription { ${alias}: changed { id } }`;
    case 6:
      return `query ($text: String = null) {
        ${alias}: say(text: $text)
        search(filter: null) { id }
      }`;
    default: {
      const depth = 1 + (sample % 6);
      return `{ item(id: "root") { ${'related { '.repeat(depth)}${alias}: id${' }'.repeat(depth)} } }`;
    }
  }
}

const malformedLiterals = [
  '01',
  '-01',
  '-',
  '+1',
  '1.',
  '.5',
  '1e',
  '1e-',
  '1name',
  '"unterminated',
  '"literal\nnewline"',
  String.raw`"\x20"`,
  String.raw`"\u12G4"`,
  String.raw`"\u{110000}"`,
  String.raw`"\uD800"`,
  '"""unterminated block',
  '"\ud800"',
];

const malformedDocuments = [
  ' # comment only\r\n,\uFEFF',
  '{',
  'query Q() { say }',
  '{ say() }',
  '{ say(text: ) }',
  '{ search(filter: {term "word"}) { id } }',
  '{ search(filter: {term: "word", weights: [[1.0]}) { id } }',
  'query Q($flag: Boolean!! = true) { say @include(if: $flag) }',
  'query Q($text: String = $other) { say(text: $text) }',
  '{ item(id: "a") { ..Details } } fragment Details on Item { id }',
  '{ item(id: "a") { ...on { id } } }',
  '{ item(id: "a") { ...Details } } fragment Details Item { id }',
  '{ say @skip(if: true }',
  '{ name: }',
  '{ café: say }',
  '{\u00a0say }',
  '{ say } %',
];

function makeMalformedSource(index: number, alias: string): string {
  const kind = index % (malformedLiterals.length + malformedDocuments.length);
  if (kind < malformedLiterals.length) {
    return `{ ${alias}: say(text: ${malformedLiterals[kind]}) }`;
  }
  return malformedDocuments[kind - malformedLiterals.length];
}

const invalidDocuments: readonly ((alias: string, id: number) => string)[] = [
  (alias) => `{ ${alias}: unknown }`,
  (alias) => `{ ${alias}: say { __typename } }`,
  (alias, id) => `{ ${alias}: item(id: ${id}) }`,
  (alias, id) => `{ ${alias}: say(unknown: ${id}) }`,
  (alias, id) => `{ ${alias}: item(id: ${id}, id: ${id}) { id } }`,
  (alias) => `{ ${alias}: item { id } }`,
  (alias, id) => `{ ${alias}: say(count: "${id}") }`,
  (alias) => `{ ${alias}: say(count: 2147483648) }`,
  (alias) => `{ ${alias}: search(filter: {term: "x", order: "ASC"}) { id } }`,
  (alias, id) => `{ ${alias}: search(filter: {term: "x", extra: ${id}}) { id } }`,
  (alias) => `{ ${alias}: search(filter: {term: "x", term: "y"}) { id } }`,
  (alias, id) => `{ ${alias}: search(filter: {weights: [[${id}]]}) { id } }`,
  (alias) => `{ ${alias}: say @unlisted }`,
  (alias) => `query ${alias} @skip(if: false) { say }`,
  (alias) => `{ ${alias}: say @include(if: true) @include(if: false) }`,
  (alias) => `query ${alias}($id: ID!, $spare: Int) { item(id: $id) { id } }`,
  (alias) => `query ${alias} { node { ...Details } }
      fragment Details on Node { ... on Item { related @skip(if: $missing) { id } } }`,
  (alias) => `query ${alias}($id: ID) { item(id: $id) { id } }`,
  (alias) => `query ${alias}($id: ID!, $id: ID!) { item(id: $id) { id } }`,
  (alias) => `{ ${alias}: node { ...Missing } }`,
  (alias) => `{ ${alias}: node { id } } fragment Unused on Node { id }`,
  (alias) => `{ ${alias}: node { ...A } }
      fragment A on Node { id ...B }
      fragment B on Node { ...A }`,
  (alias, id) => `{ ${alias}: item(id: ${id}) { ... on Other { count } } }`,
  (alias, id) => `{ ${alias}: say(count: ${id}) ${alias}: say(count: ${id + 1}) }`,
  (alias) => `query ${alias} { say } query ${alias} { node { id } }`,
  (alias) => `{ ${alias}: say } query Named { say }`,
  (alias) => `subscription ${alias} { changed { id } removed }`,
];

export const fixedLanguageSeeds = [
  ...Array.from({ length: 32 }, (_, index) => [index * 4, index * 4 + 3]).flat(),
  ...Array.from({ length: malformedLiterals.length + malformedDocuments.length }, (_, index) => index * 4 + 1),
  ...invalidDocuments.map((_, index) => index * 4 + 2),
];

export function makeLanguageCase(seed: number): {
  sdl: string;
  source: string;
  syntaxValid: boolean;
  validationValid?: boolean;
} {
  const value = seed >>> 0;
  const index = value >>> 2;
  const mixed = Math.imul(value ^ (value >>> 16), 0x9e3779b1);
  const sample = (mixed ^ (mixed >>> 16)) >>> 0;
  const alias = `_field${sample.toString(36)}`;

  switch (value % 4) {
    case 1:
      return { sdl, source: makeMalformedSource(index, alias), syntaxValid: false };
    case 2:
      return {
        sdl,
        source: invalidDocuments[index % invalidDocuments.length](alias, sample % 1000),
        syntaxValid: true,
        validationValid: false,
      };
    default:
      return {
        sdl,
        source: makeValidSource(index * 2 + (value & 1), alias, sample),
        syntaxValid: true,
        validationValid: true,
      };
  }
}
