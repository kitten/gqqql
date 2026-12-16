import { Kind as NativeKind } from '@gqqql/ast';
import { maxParserNesting } from '@gqqql/ast/internal';
import { parseWithFragmentArguments } from '@gqqql/query-parser/internal';
import { describe, expect, it, vi } from 'vitest';
import {
  BREAK,
  fromNativeDocument,
  fromNativeNode,
  getOperationAST,
  isTypeDefinitionNode,
  Kind,
  Lexer,
  parse,
  parseConstValue,
  parseSchemaCoordinate,
  parseType,
  parseValue,
  print,
  Source,
  toNativeDocument,
  toNativeNode,
  separateOperations,
  stripIgnoredCharacters,
  TokenKind,
  visit,
  visitInParallel,
} from '../index';
import { Parser } from '../parser';
import type { FragmentDefinitionNode } from '../ast';

it('compacts ignored tokens without merging lexical tokens or altering string values', () => {
  const source = new Source(
    '\uFEFF query Q { # comment\n value(items: [1, 2, "a # , b", "c"])\n ...F }\n' +
      'fragment F on Query { field(value: """\n  first\n  second\n""") }',
  );
  const compact = stripIgnoredCharacters(source);
  expect(compact).toBe(
    'query Q{value(items:[1 2 "a # , b" "c"])...F}' +
      'fragment F on Query{field(value:"""first\nsecond\n""")}',
  );
  expect(toNativeDocument(parse(compact))).toEqual(toNativeDocument(parse(source)));
  expect(stripIgnoredCharacters(compact)).toBe(compact);
  expect(() => stripIgnoredCharacters(new Source('1...F'))).toThrow(/numeric literal/);
  expect(stripIgnoredCharacters('1 ...F')).toBe('1 ...F');
});

it('keeps escaped strings, comments and lexical diagnostics intact during compaction', () => {
  expect(stripIgnoredCharacters('a_1 # 🌍\r\n "a\\"b" -2.3e+4 ...X')).toBe(
    'a_1 "a\\"b" -2.3e+4 ...X',
  );
  for (const text of [
    '# bad\ud800',
    '"bad\\uDEAD"',
    '"unterminated',
    '01',
    '?',
    '.',
    '..',
    '.5',
    '1..5',
  ]) {
    const input = new Source('query Q {\n ' + text);
    const lexer = new Lexer(input);
    try {
      while (lexer.advance().kind !== TokenKind.EOF) continue;
      expect.unreachable();
    } catch (cause) {
      const { message, positions } = cause as { message: string; positions: number[] };
      expect(() => stripIgnoredCharacters(input)).toThrow(
        expect.objectContaining({ message, positions, source: input }),
      );
    }
  }
});

it('keeps SDL nesting and token limits across definitions, arguments and literal defaults', () => {
  const deep = '['.repeat(maxParserNesting - 1) + '1' + ']'.repeat(maxParserNesting - 1);
  const text = 'type T { f(x: Int = ' + deep + '): Int }';
  for (const prefix of ['', '# ]})\n', '"escaped \\" ]})" ', '"""block ]})""" ']) {
    expect(() => parse(prefix + text)).toThrow('GraphQL source exceeds maxSyntaxNesting.');
  }
  expect(() => parse(text, { maxTokens: 2 })).toThrow('Document contains more than 2 tokens.');
  const sdl = 'input I { a: [Int!] = [1] } extend input I { b: String }';
  expect(parse(sdl)).toEqual({ ...parse(sdl, { maxTokens: 100 }), tokenCount: undefined });
});

it('separates each operation with its reachable fragments in source order', () => {
  const document = parse(
    'type Query { value: Int } fragment A on Query { ...B } ' +
      'query __proto__ { ...A } fragment B on Query { ...A value } query Other { value }',
  );
  const separated = separateOperations(document);
  expect(Object.keys(separated)).toEqual(['__proto__', 'Other']);
  expect(separated.__proto__.definitions).toEqual([
    document.definitions[1],
    document.definitions[2],
    document.definitions[3],
  ]);
  for (const source of [document, structuredClone(document)]) {
    const result = separateOperations(source);
    expect(result.__proto__.definitions[0]).toBe(source.definitions[1]);
    expect(result.__proto__.definitions[1]).toBe(source.definitions[2]);
    expect(result.__proto__.definitions[2]).toBe(source.definitions[3]);
  }
  expect(separated.Other.definitions).toEqual([document.definitions[4]]);
  expect(separateOperations(parse('{ value }'))[''].definitions).toHaveLength(1);
  expect(isTypeDefinitionNode(document.definitions[0])).toBe(true);
  expect(isTypeDefinitionNode(document.definitions[1])).toBe(false);
  expect(isTypeDefinitionNode(parse('extend type Query { extra: Int }').definitions[0])).toBe(
    false,
  );
});

describe('AST compatibility', () => {
  it('exposes stable location-free views and converts an edited tree', () => {
    const document = parse('query Q($x: Int!) { alias: field(x: $x) }');
    expect(Object.getOwnPropertyDescriptor(document, 'definitions')?.get).toBeTypeOf('function');
    expect(Object.getOwnPropertyDescriptor(document.definitions, '0')?.get).toBeTypeOf('function');
    const native = toNativeDocument(document);
    const definition = getOperationAST(document);
    expect(definition).toBe(document.definitions[0]);
    expect(definition?.name).toBe(definition?.name);
    expect(
      Object.getOwnPropertyDescriptor(definition!.selectionSet.selections, '0')?.get,
    ).toBeTypeOf('function');
    expect(
      Object.getOwnPropertyDescriptor(definition!.variableDefinitions![0].variable, 'name')?.get,
    ).toBeTypeOf('function');
    expect(document).not.toHaveProperty('loc');
    expect(definition).not.toHaveProperty('loc');
    expect(toNativeDocument(document)).toBe(native);

    const edited = visit(document, {
      [Kind.FIELD]: field => ({ ...field, name: { kind: Kind.NAME, value: 'other' } }),
    });
    expect(print(edited)).toContain('alias: other(x: $x)');
    expect(print(document)).toContain('alias: field(x: $x)');
    expect(toNativeDocument(edited)).not.toBe(native);
    expect(getOperationAST(parse('query A {} query B {}'))).toBeNull();
    expect(getOperationAST(parse('query A {} query B {}'), 'B')?.name?.value).toBe('B');
  });

  it('indexes operations independently for replacement documents', () => {
    const document = parse('query A { one } query A { two } query B { three }');
    expect(getOperationAST(document)).toBeNull();
    expect(getOperationAST(document, 'A')).toBe(document.definitions[0]);
    expect(getOperationAST(document, 'B')).toBe(document.definitions[2]);
    expect(getOperationAST(document, 'unknown')).toBeNull();
    const original = parse('query Old { one }');
    const editable = structuredClone(original);
    expect(getOperationAST(editable, 'Old')).toBe(editable.definitions[0]);
    const replacement = visit(editable, {
      Name: node => (node.value === 'Old' ? { ...node, value: 'New' } : undefined),
    });
    expect(getOperationAST(replacement, 'Old')).toBeNull();
    expect(getOperationAST(replacement, 'New')).toBe(replacement.definitions[0]);
    expect(getOperationAST(editable, 'Old')).toBe(editable.definitions[0]);
    expect(getOperationAST(original, 'Old')).toBe(original.definitions[0]);
  });

  it('round-trips mixed documents, including SDL definition and extension variants', () => {
    const native = toNativeDocument(
      parse(`
      "description" schema @tag { query: Query }
      extend schema @tag
      scalar S
      extend scalar S @tag
      interface I { f: S }
      extend interface I @tag
      type Query implements I { f(arg: Input = {x: [1]}): S }
      extend type Query @tag
      union U = Query
      extend union U @tag
      enum E { X }
      extend enum E { Y }
      input Input { x: [Int!]! }
      extend input Input @tag
      directive @tag @tag repeatable on SCHEMA | OBJECT
      extend directive @tag @tag
      type Bodyless
      query { f }
      "fragment" fragment Part on Query { f }
    `),
    );
    const eager = fromNativeDocument(native);
    expect(Object.getOwnPropertyDescriptor(eager, 'definitions')?.get).toBeUndefined();
    expect(toNativeDocument(eager)).toEqual(native);
    const printed = print(eager);
    expect(printed).toContain('type Bodyless\n\nquery {');
    expect(toNativeDocument(parse(printed))).toEqual(native);
  });

  it('converts standalone literals, type references, identifiers and coordinates', () => {
    const value = parseValue('{a: [$v, 10, 1e-20, null, true, ENUM, """block"""]}');
    expect(toNativeNode(value).kind).toBe(NativeKind.Object);
    expect(fromNativeNode(toNativeNode(value))).toEqual(value);
    expect(print(parseConstValue('[true, false, null]'))).toBe('[true, false, null]');
    expect(print(parseType('[Foo!]!'))).toBe('[Foo!]!');
    expect(fromNativeNode(toNativeNode({ kind: Kind.NAME, value: 'Foo' }))).toEqual({
      kind: Kind.NAME,
      value: 'Foo',
    });
    for (const coordinate of ['Foo', 'Foo.field', 'Foo.field(arg:)', '@foo', '@foo(arg:)']) {
      const node = parseSchemaCoordinate(coordinate);
      expect(print(node)).toBe(coordinate);
      expect(fromNativeNode(toNativeNode(node))).toEqual(node);
    }
  });
});

describe('token-based compatibility', () => {
  it('links comment tokens and tracks the lines of block strings', () => {
    const lexer = new Lexer(new Source('# lead\r\n"""a\n  b"""\r\nnext'));
    const string = lexer.lookahead();
    expect(lexer.token.kind).toBe(TokenKind.SOF);
    expect(string.kind).toBe(TokenKind.BLOCK_STRING);
    expect(string.prev?.value).toBe(' lead');
    expect(string.line).toBe(2);
    expect(lexer.advance()).toBe(string);
    expect(lexer.advance()).toMatchObject({ value: 'next', line: 4, column: 1 });
    expect(lexer.lastToken).toBe(string);
    expect(lexer.advance().kind).toBe(TokenKind.EOF);
  });

  it('dispatches through fragment overrides and supports experimental fragments in mixed input', () => {
    class TrackingParser extends Parser {
      override parseFragmentDefinition(): FragmentDefinitionNode {
        const fragment = super.parseFragmentDefinition();
        return { ...fragment, name: { ...fragment.name, value: 'Overridden' } };
      }
    }
    const input =
      '{ ...F(x: 1) } fragment F($x: Int) on Query { field(x: $x) } type Query { field(x: Int): Int }';
    const parsed = parse(input, { fragmentArguments: true });
    const type = parsed.definitions[2];
    expect(Object.getOwnPropertyDescriptor(parsed.definitions[0], 'selectionSet')?.get).toBeTypeOf(
      'function',
    );
    expect(print(type)).toBe('type Query {\n  field(x: Int): Int\n}');
    expect(print(parsed)).toContain('...F(x: 1)');
    expect(parsed.definitions[1]).toMatchObject({
      variableDefinitions: [{ variable: { name: { value: 'x' } } }],
    });
    const subclass = new TrackingParser(input, { fragmentArguments: true });
    expect(subclass.parseDocument().definitions[1]).toMatchObject({
      name: { value: 'Overridden' },
    });
    expect(subclass.tokenCount).toBeGreaterThan(0);
  });

  it('applies parser limits and attributes syntax errors to the original Source', () => {
    const source = new Source('{\n  field(\n}', 'fixture.graphql');
    expect(() => parse(source)).toThrow(expect.objectContaining({ source, positions: [11] }));
    expect(() => parse('# a\n# b\n{}', { maxComments: 1 })).toThrow(/too many comments/);
    expect(() => parse('{ field }', { maxSourceLength: 4 })).toThrow(/maximum source length/);
  });

  it('reports the effective token ceiling at the offending lookahead in both parsers', () => {
    const source = new Source('{ field }');
    const options = { maxTokens: 8, maxLexicalTokens: 2 };
    const error = expect.objectContaining({
      message: 'Syntax Error: Document contains more than 2 tokens. Parsing aborted.',
      source,
      positions: [8],
      locations: [{ line: 1, column: 9 }],
    });
    class Extended extends Parser {}
    expect(() => parse(source, { maxTokens: 2 })).toThrow(error);
    expect(() => parse(source, options)).toThrow(error);
    expect(() => new Extended(source, options).parseDocument()).toThrow(error);
    expect(() => parse('', { ...options, lexer: new Lexer(source) })).toThrow(error);
    expect(parse('scalar Date { f }', { maxTokens: 5 }).tokenCount).toBe(5);
  });

  it('counts significant tokens in the successful grammar without a linked-token prepass', () => {
    const lookahead = vi.spyOn(Lexer.prototype, 'lookahead');
    try {
      const source = '\uFEFF # a\r\n{ ...F(n: """#""") } # b';
      expect(
        parse(source, { fragmentArguments: true, maxTokens: 9, maxComments: 2 }).tokenCount,
      ).toBe(9);
      expect(parse('{}, # end', { maxComments: 1 }).tokenCount).toBe(2);
      expect(() => parse(source, { fragmentArguments: true, maxTokens: 3 })).toThrow(
        /more than 3 tokens/,
      );
      expect(() => parse(source, { fragmentArguments: true, maxComments: 1 })).toThrow(
        expect.objectContaining({ positions: [source.lastIndexOf('#')] }),
      );
      expect(parseValue('[$v]', { maxTokens: 4 }).kind).toBe(Kind.LIST);
      expect(() => parseConstValue('[1]', { maxTokens: 2 })).toThrow(
        expect.objectContaining({ positions: [2] }),
      );
      expect(() => parseType('[T!]!', { maxLexicalTokens: 4 })).toThrow(
        expect.objectContaining({ positions: [4] }),
      );
      expect(() => parseType('T #tail', { maxComments: 0 })).toThrow(/too many comments/);
      expect(lookahead).not.toHaveBeenCalled();
    } finally {
      lookahead.mockRestore();
    }
  });

  it('does not count malformed lookahead as a lexical token', () => {
    expect(() => parse('{ ? }', { maxTokens: 1 })).toThrow(/Unexpected character/);
    for (const [source, offset] of [
      ['[12x]', 3],
      ['[-01]', 3],
      ['[1.e1]', 3],
      ['[1e+]', 4],
    ] as const) {
      for (const maxTokens of [1, 2, Infinity]) {
        expect(() => parseValue(source, { maxTokens })).toThrow(
          expect.objectContaining({
            positions: [offset],
            locations: [{ line: 1, column: offset + 1 }],
          }),
        );
      }
    }
  });
});

describe('visitors', () => {
  it('reports parent, path and ancestors and removes edited array entries', () => {
    const document = parse('{ a b }');
    const result = visit(document, {
      Field(node, key, parent, path, ancestors) {
        expect(path).toEqual(['definitions', 0, 'selectionSet', 'selections', key]);
        expect(Array.isArray(parent)).toBe(true);
        expect(ancestors.at(-1)).toMatchObject({ kind: Kind.SELECTION_SET });
        if (node.name.value === 'a') return null;
      },
    });
    expect(print(result)).toBe('{\n  b\n}');
  });

  it('isolates skip and break signals between parallel visitors', () => {
    const names: string[] = [];
    const fields: string[] = [];
    const document = parse('{ a { child } b c }');
    const result = visit(
      document,
      visitInParallel([
        {
          Field: node =>
            node.name.value === 'a' ? false : node.name.value === 'b' ? BREAK : undefined,
          Name: node => {
            names.push(node.value);
          },
        },
        {
          Field: node => {
            fields.push(node.name.value);
          },
        },
      ]),
    );
    expect(result).toBe(document);
    expect(names).toEqual([]);
    expect(fields).toEqual(['a', 'child', 'b', 'c']);
  });
});

it('combined documents preserve source order and brace lookahead', () => {
  const document = parse(
    'type Query "query" query { field } scalar Date { shorthand } extend scalar Date @tag',
  );
  expect(document.kind).toBe(Kind.DOCUMENT);
  expect(document.definitions.map(node => node.kind)).toEqual([
    Kind.OBJECT_TYPE_DEFINITION,
    Kind.OPERATION_DEFINITION,
    Kind.SCALAR_TYPE_DEFINITION,
    Kind.OPERATION_DEFINITION,
    Kind.SCALAR_TYPE_EXTENSION,
  ]);
  expect(() => parse('type Query @tag { shorthand }')).toThrow();
  expect(() => parse('extend schema @tag { shorthand }')).toThrow();
  expect(() => parse('"description" { field }')).toThrow();
});

it('the mixed grammar uses default executable options after an experimental parse', () => {
  const source = 'fragment F($x: Int) on Query { field }';
  expect(() => parseWithFragmentArguments(source)).not.toThrow();
  expect(() => parse(source)).toThrow();
});

it('keeps distinct stable literal occurrences and visitor paths for shared native constants', () => {
  const document = parse('{ f(a: [true true false false null null]) }');
  const nodes: object[] = [];
  const paths: (string | number | undefined)[] = [];
  visit(document, {
    enter(node, _key, _parent, path) {
      if (node.kind !== Kind.BOOLEAN && node.kind !== Kind.NULL) return;
      nodes.push(node);
      paths.push(path.at(-1));
    },
  });
  expect(paths).toEqual([0, 1, 2, 3, 4, 5]);
  expect(new Set(nodes).size).toBe(6);
  let index = 0;
  visit(document, {
    enter(node) {
      if (node.kind === Kind.BOOLEAN || node.kind === Kind.NULL) expect(node).toBe(nodes[index++]);
    },
  });
});

it('reports structural nesting at the opener across native, counted and token parser paths', () => {
  const query = '{ f '.repeat(8192) + '}'.repeat(8192);
  const value = '['.repeat(8192) + 'Int' + ']'.repeat(8192);
  const nesting = (offset: number) =>
    expect.objectContaining({
      message: expect.stringMatching(/Syntax Error: .*maxSyntaxNesting/),
      positions: [offset],
    });
  expect(() => parse(query)).toThrow(nesting(1024));
  expect(() => parse(query, { maxTokens: 50000 })).toThrow(nesting(1024));
  expect(() => parse(query, { maxTokens: 1 })).toThrow(/more than 1 tokens/);
  expect(() => parse('scalar A ' + query)).toThrow(nesting(1033));
  expect(() => parse(query, { lexer: new Lexer(new Source(query)) })).toThrow(nesting(1024));
  expect(() => parseValue(value, { maxComments: 1 })).toThrow(nesting(256));
  expect(() => parseType(value, { lexer: new Lexer(new Source(value)) })).toThrow(nesting(256));
  const prefix = 'input A { v: Int = ';
  expect(() => parse(prefix + value + ' }')).toThrow(nesting(prefix.length + 255));
  expect(parse('{ f }', { maxTokens: 3 }).tokenCount).toBe(3);
});

it('separates shared subtrees in depth-first order and fails on a cyclic selection set', () => {
  const document = structuredClone(parse('{ a { ...F } b c } fragment F on Query { x }'));
  const set = getOperationAST(document)!.selectionSet;
  const [a, b, c] = set.selections;
  if (a.kind !== Kind.FIELD || b.kind !== Kind.FIELD || c.kind !== Kind.FIELD)
    throw new Error('Expected fields');
  set.selections = [
    { ...a, selectionSet: set },
    {
      ...b,
      get selectionSet(): never {
        throw new Error('Reached a sibling after a cycle');
      },
    },
  ];
  expect(() => separateOperations(document)).toThrow(
    expect.objectContaining({
      name: 'RangeError',
      message: 'Maximum call stack size exceeded',
    }),
  );

  const selections = a.selectionSet!.selections;
  const reads: string[] = [];
  function branch(name: string) {
    return {
      kind: Kind.SELECTION_SET,
      get selections() {
        reads.push(name);
        return selections;
      },
    } as const;
  }
  const shared = branch('shared');
  const tree = structuredClone(parse('{ a b c } fragment F on Query { x }'));
  getOperationAST(tree)!.selectionSet.selections = [
    { ...a, selectionSet: shared },
    { ...b, selectionSet: shared },
    { ...c, selectionSet: branch('other') },
  ];
  expect(separateOperations(tree)[''].definitions[1]).toBe(tree.definitions[1]);
  expect(reads).toEqual(['shared', 'shared', 'other']);
});

it('preserves foreign definition and selection reads during operation separation', () => {
  const counts = { definitions: 0, operationKind: 0, fieldKind: 0 };
  const field = {
    get kind() {
      counts.fieldKind++;
      return Kind.FIELD;
    },
    name: { kind: Kind.NAME, value: 'x' },
  };
  const operation = {
    get kind() {
      counts.operationKind++;
      return Kind.OPERATION_DEFINITION;
    },
    operation: 'query' as const,
    selectionSet: { kind: Kind.SELECTION_SET, selections: [field] },
  };
  const definitions = [operation];
  const foreign = {
    kind: Kind.DOCUMENT,
    get definitions() {
      counts.definitions++;
      return definitions;
    },
  };
  expect(separateOperations(foreign)[''].definitions).toEqual([operation]);
  expect(counts).toEqual({ definitions: 2, operationKind: 3, fieldKind: 1 });
});

it('finds a fragment beneath deeply nested foreign fields', () => {
  const document = structuredClone(parse('{ ...F } fragment F on Query { x }'));
  const operation = { ...getOperationAST(document)! };
  const name = { kind: Kind.NAME, value: 'f' };
  for (let i = 0; i < 2000; i++) {
    const field = { kind: Kind.FIELD, name, selectionSet: operation.selectionSet };
    operation.selectionSet = { kind: Kind.SELECTION_SET, selections: [field] };
  }
  const tree = { kind: Kind.DOCUMENT, definitions: [operation, document.definitions[1]] };
  expect(separateOperations(tree)[''].definitions[1]).toBe(document.definitions[1]);
});

it('accepts the fragment argument alias on native, counted and custom lexer paths', () => {
  const source = '{ ...F(a: 1) } fragment F($a: Int) on Query { x(a: $a) }';
  const expected = print(parse(source, { fragmentArguments: true }));
  for (const options of [{}, { maxTokens: 100 }, { lexer: new Lexer(new Source(source)) }]) {
    expect(print(parse(source, { ...options, experimentalFragmentArguments: true }))).toBe(
      expected,
    );
  }
  expect(() =>
    parse(source, { fragmentArguments: false, experimentalFragmentArguments: true }),
  ).toThrow();
});

it('dispatches per-kind enter and leave maps through parallel visitors', () => {
  const events: string[] = [];
  const edited = visit(
    parse('{ a { b } }'),
    visitInParallel([
      {
        enter: {
          Field(node) {
            events.push('+' + node.name.value);
          },
        },
        leave: {
          Field(node) {
            events.push('-' + node.name.value);
            if (node.name.value === 'b') return { ...node, name: { ...node.name, value: 'c' } };
          },
        },
      },
    ]),
  );
  expect(events).toEqual(['+a', '+b', '-b', '-a']);
  expect(print(edited)).toBe(print(parse('{ a { c } }')));
});
