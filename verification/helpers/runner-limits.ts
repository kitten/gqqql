// @ref LLP 0018#admission-pipeline
export const limitSchema = `
  directive @tag repeatable on FIELD
  type Query { one: Int two: Int three: Int page(n: Int): [Item] bulk(ids: [ID]): Int child: Item list: [Item] }
  type Item { value: Int child: Item list: [Item] deepList: [[Int]] }
  type Mutation { one: Int two: Int three: Int }
  type Subscription { one: Int }
`;

export const limitCases = [
  ['maxSourceCodeUnits', 8, '{ one }', '{ one } ', '{ one }  ', 'parse'],
  ['maxTokens', 4, '{ one }', '{ one two }', '{ one two three }', 'parse'],
  ['maxNameCodeUnits', 3, '{ ab: one }', '{ abc: one }', '{ abcd: one }', 'parse'],
  [
    'maxSyntaxNesting',
    2,
    '{ one }',
    '{ child { value } }',
    '{ child { child { value } } }',
    'parse',
  ],
  ['maxDepth', 2, '{ one }', '{ child { value } }', '{ child { child { value } } }', 'validation'],
  [
    'maxListDepth',
    2,
    '{ list { value } }',
    '{ list { list { value } } }',
    '{ list { deepList } }',
    'validation',
  ],
  [
    'maxSelfReferences',
    2,
    '{ child { child { child { value } } } }',
    '{ child { child { child { child { value } } } } }',
    '{ child { child { child { child { child { value } } } } } }',
    'validation',
  ],
  [
    'maxAliasesPerOperation',
    2,
    '{ a: one }',
    '{ a: one b: two }',
    '{ a: one b: two c: three }',
    'validation',
  ],
  [
    'maxDirectivesPerDocument',
    2,
    '{ one @tag }',
    '{ one @tag two @tag }',
    '{ one @tag two @tag three @tag }',
    'validation',
  ],
  [
    'maxDirectivesPerLocation',
    2,
    '{ one @tag }',
    '{ one @tag @tag }',
    '{ one @tag @tag @tag }',
    'validation',
  ],
  ['maxQueryRootKeys', 2, '{ one }', '{ one two }', '{ one two three }', 'validation'],
  [
    'maxMutationRootKeys',
    2,
    'mutation { one }',
    'mutation { one two }',
    'mutation { one two three }',
    'validation',
  ],
  ['maxExpandedSelections', 2, '{ one }', '{ one two }', '{ one two three }', 'validation'],
  [
    'maxFieldMergeComparisons',
    3,
    '{ one one }',
    '{ one one one }',
    '{ one one one one }',
    'validation',
  ],
] as const;
