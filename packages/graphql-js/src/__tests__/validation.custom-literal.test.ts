import { expect, test, vi } from 'vitest';
import {
  buildSchema,
  executeSync,
  GraphQLError,
  graphql,
  graphqlSync,
  GraphQLScalarType,
  Kind,
  Lexer,
  parse,
  parseValue,
  print,
  Source,
  validate,
  ValuesOfCorrectTypeRule,
} from '../index';
import { parse as parseLocated } from 'graphql';
import { validationPasses } from '../language/conversion';
import { Parser } from '../language/parser';

const sdl =
  'scalar Token\ninput Box { list: [Token!] }\ntype Query { single(value: Token): String, boxed(value: Box): String }';

const fixtures = [
  ['inline', '{ single(value: "bad") }', 'Query.single(value:)'],
  ['input object and list', '{\n  boxed(value: {list: ["ok",\n    "bad"]})\n}', 'Box.list'],
  ['input object as scalar', '{ single(value: {labels: ["bad"]}) }', 'Query.single(value:)'],
  ['variable default', 'query Q($value: Token = "bad") { single(value: $value) }', 'Token'],
] as const;

for (const [label, source, coordinate] of fixtures) {
  test('matches validation diagnostics for a custom scalar ' + label, () => {
    for (const throws of [true, false]) {
      const schema = buildSchema(sdl);
      const token = schema.getType('Token') as GraphQLScalarType;
      token.parseLiteral = node => {
        if (node.kind === Kind.STRING && node.value === 'ok') return 'ok';
        if (throws) throw new Error('Token rejected');
      };
      const printed = label === 'input object as scalar' ? '{labels: ["bad"]}' : '"bad"';
      const error = {
        message: throws
          ? 'Expected value of type "Token", but encountered error "Token rejected"; found: ' +
            printed +
            '.'
          : 'Expected value of type "Token", found: ' + printed + '.',
        extensions: { coordinate },
      };
      expect(
        validate(schema, parse(source), [ValuesOfCorrectTypeRule]).map(issue => issue.toJSON()),
      ).toEqual([error]);
      const resolve = vi.fn();
      expect(
        JSON.parse(
          JSON.stringify(
            graphqlSync({
              schema,
              source,
              rootValue: { single: resolve, boxed: resolve },
              variableValues: { value: 'ok' },
            }),
          ),
        ),
      ).toEqual({ errors: [error] });
      expect(resolve).not.toHaveBeenCalled();
    }
  });
}

test.each(['{}', '"""first\nsecond"""', '"""' + 'x'.repeat(71) + '"""', String.raw`"\u001b"`])(
  'uses the ordinary printer for rejected literal %s',
  literal => {
    const schema = buildSchema(sdl);
    (schema.getType('Token') as GraphQLScalarType).parseLiteral = () => undefined;
    const [error] = validate(schema, parse('{ single(value: ' + literal + ') }'));
    expect(error.message).toBe(
      'Expected value of type "Token", found: ' + print(parseValue(literal)) + '.',
    );
  },
);

test.each([0, 1])('skips scalar diagnostics beyond maxErrors %i', maxErrors => {
  const schema = buildSchema(sdl);
  const message = vi.fn(() => {
    throw new Error('discarded diagnostic');
  });
  const cause = Object.defineProperty({}, 'message', { get: message });
  (schema.getType('Token') as GraphQLScalarType).parseLiteral = node => {
    if (node.kind === Kind.STRING && node.value === 'hidden') throw cause;
    return undefined;
  };
  const source = `{ ${maxErrors ? 'first: single(value: "visible")' : ''} single(value: "hidden") }`;
  for (const document of [parse(source), parseLocated(source)]) {
    const errors = validate(schema, document, undefined, { maxErrors });
    expect(errors).toHaveLength(maxErrors + 1);
    expect(errors[maxErrors].message).toBe(
      'Too many validation errors, error limit reached. Validation aborted.',
    );
  }
  expect(message).not.toHaveBeenCalled();
});

test('passes explicit scalar errors through without reading their messages', () => {
  const schema = buildSchema(sdl);
  const error = new GraphQLError('Invalid token');
  const message = vi.fn(() => 'Invalid token');
  Object.defineProperty(error, 'message', { get: message });
  (schema.getType('Token') as GraphQLScalarType).parseLiteral = () => {
    throw error;
  };
  const source = '{ single(value: "bad") }';
  for (const document of [parse(source), parseLocated(source)]) {
    expect(validate(schema, document)[0]).toBe(error);
  }
  expect(message).not.toHaveBeenCalled();
});

test('preserves an explicit GraphQLError and honors noLocation', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  const error = new GraphQLError('Invalid token');
  token.parseLiteral = () => {
    throw error;
  };
  expect(validate(schema, parse('{ single(value: "bad") }'))[0]).toBe(error);
  token.parseLiteral = () => undefined;
  const doc = parse('{ single(value: "bad") }', { noLocation: true });
  expect(validate(schema, doc)[0]?.toJSON()).toEqual({
    message: 'Expected value of type "Token", found: "bad".',
    extensions: { coordinate: 'Query.single(value:)' },
  });
});

test('uses supplied literal nodes when a host rebuilds a validation error', () => {
  const schema = buildSchema(sdl);
  (schema.getType('Token') as GraphQLScalarType).parseLiteral = () => undefined;
  const document = parseLocated('{ single(value: "bad") }');
  const [error] = validate(schema, document);
  expect(error.nodes?.[0].loc?.start).toBe(16);
  const rebuilt = new GraphQLError(error.message, {
    nodes: error.nodes,
    extensions: error.extensions,
  });
  expect(rebuilt.locations).toEqual([{ line: 1, column: 17 }]);
  expect(rebuilt.toJSON()).toEqual(error.toJSON());
});

test('never reads the original source or starts the parser or lexer for late failures', () => {
  const schema = buildSchema(sdl);
  (schema.getType('Token') as GraphQLScalarType).parseLiteral = () => undefined;
  const source = new Source(
    '#' +
      'x'.repeat(8000) +
      '\n{' +
      Array.from({ length: 40 }, (_, i) => 'f' + i + ': single(value: "bad")').join(' ') +
      ' __schema { types { fields { type { fields { type { fields { name } } } } } } } }',
  );
  const document = parse(source);
  const read = vi.fn(() => {
    throw new Error('unexpected source read');
  });
  Object.defineProperty(source, 'body', { get: read });
  const parseAgain = vi.spyOn(Parser.prototype, 'parseDocument');
  const lex = vi.spyOn(Lexer.prototype, 'advance');
  try {
    const errors = validate(schema, document).map(error => error.toJSON());
    expect(errors).toHaveLength(41);
    expect(errors.at(-1)?.extensions?.coordinate).toBe('Query.__schema');
    expect(errors.every(error => !error.locations)).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(parseAgain).not.toHaveBeenCalled();
    expect(lex).not.toHaveBeenCalled();
  } finally {
    parseAgain.mockRestore();
    lex.mockRestore();
  }
});

test('uses the validation result for arguments and variable defaults in a combined shim request', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  token.parseLiteral = vi.fn((node, variables) => {
    expect(variables).toBeUndefined();
    return node.kind === Kind.STRING ? node.value : undefined;
  });
  const result = graphqlSync({
    schema,
    source: 'query Q($v: Token = "a") { single(value: $v) boxed(value: {list: ["b", "c"]}) }',
    rootValue: {
      single({ value }: { value: string }) {
        return value;
      },
      boxed({ value }: { value: { list: readonly string[] } }) {
        return value.list.join('+');
      },
    },
  });
  expect(result).toEqual({ data: { single: 'a', boxed: 'b+c' } });
  expect(token.parseLiteral).toHaveBeenCalledTimes(3);
});

test('shares opaque literal results only within the combined request', async () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  const source = '{ single(value: "a") }';
  const document = parse(source);
  const first = { id: Symbol('first') };
  const second = Symbol('second');
  const read = vi.fn(() => first);
  token.coerceInputLiteral = read;
  const rootValue = {
    single({ value }: { value: unknown }) {
      return value === first ? 'first' : value === second ? 'second' : 'unknown';
    },
  };
  const finished = vi.fn();
  expect(
    await graphql({ schema, source, rootValue, hooks: { asyncWorkFinished: finished } }),
  ).toEqual({ data: { single: 'first' } });
  expect(read).toHaveBeenCalledOnce();
  expect(validate(schema, document)).toEqual([]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(executeSync({ schema, document, rootValue })).toEqual({ data: { single: 'first' } });
  expect(read).toHaveBeenCalledTimes(3);
  token.coerceInputLiteral = () => undefined;
  expect(validate(schema, document, [ValuesOfCorrectTypeRule])).toHaveLength(1);
  expect(graphqlSync({ schema, source, rootValue }).errors).toHaveLength(1);
  token.coerceInputLiteral = vi.fn(() => second);
  expect(validate(schema, document)).toEqual([]);
  expect(executeSync({ schema, document, rootValue })).toEqual({ data: { single: 'second' } });
  expect(graphqlSync({ schema, source, rootValue })).toEqual({ data: { single: 'second' } });
  const { validatedExecutionArgs } = finished.mock.calls[0][0];
  expect(
    executeSync({ ...validatedExecutionArgs, hooks: undefined, variableValues: undefined }),
  ).toEqual({ data: { single: 'second' } });
  expect(token.coerceInputLiteral).toHaveBeenCalledTimes(4);
});

test('preserves names and scalar messages up to their diagnostic limits', () => {
  const schema = buildSchema(sdl);
  const name = 'n'.repeat(256);
  const detail = 'x'.repeat(1024);
  for (const suffix of ['', 'z']) {
    (schema.getType('Token') as GraphQLScalarType).parseLiteral = () => {
      throw new Error(detail + suffix);
    };
    const document = parse(`{ ${name + suffix} single(value: "bad") }`);
    const marker = suffix ? '... (truncated)' : '';
    expect(validate(schema, document).map(error => error.message)).toEqual([
      `Field ${name}${marker} is not defined on Query.`,
      `Expected value of type "Token", but encountered error "${detail}${marker}"; found: "bad".`,
    ]);
  }
});

test('truncates the rendering of an oversized rejected literal', () => {
  const literal = '['.repeat(120) + '"""' + 'a\n'.repeat(60_000) + '"""' + ']'.repeat(120);
  const source = 'query Q($value: Token = ' + literal + ') { single(value: $value) }';
  const rendering = literal.slice(0, 1024);
  for (const throws of [true, false]) {
    const schema = buildSchema(sdl);
    const token = schema.getType('Token') as GraphQLScalarType;
    token.parseLiteral = () => {
      if (throws) throw new Error('Token rejected');
    };
    const error = {
      message:
        'Expected value of type "Token", ' +
        (throws ? 'but encountered error "Token rejected"; found: ' : 'found: ') +
        rendering +
        '... (truncated).',
      extensions: { coordinate: 'Token' },
    };
    expect(validate(schema, parse(source)).map(issue => issue.toJSON())).toEqual([error]);
    expect(JSON.parse(JSON.stringify(graphqlSync({ schema, source })))).toEqual({
      errors: [error],
    });
  }
});

test('retains only document checks independent of live custom literal hooks', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  token.parseLiteral = () => 'ok';
  for (const source of ['{ single }', 'query ($v: Token) { single(value: $v) }']) {
    const document = parse(source);
    expect(validate(schema, document)).toEqual([]);
    expect(validationPasses(document, schema)?.has(ValuesOfCorrectTypeRule)).toBe(true);
  }
  const documents = fixtures.map(([, source]) => parse(source));
  for (const document of documents) expect(validate(schema, document)).toEqual([]);
  token.parseLiteral = () => undefined;
  for (const document of documents) expect(validate(schema, document).length).toBeGreaterThan(0);
});

test('applies live scalar hooks when a visitor invokes ValuesOfCorrectTypeRule directly', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  const document = parse('{ single(value: "bad") }');
  const delegate: typeof ValuesOfCorrectTypeRule = context => ValuesOfCorrectTypeRule(context);
  token.parseLiteral = () => 'ok';
  const unused = parse('{ single }');
  expect(validate(schema, unused, [delegate], { maxErrors: 0 })).toEqual([]);
  expect(validationPasses(unused, schema)?.has(ValuesOfCorrectTypeRule)).toBe(false);
  expect(validate(schema, document, [delegate])).toEqual([]);
  const failure = new GraphQLError('Rejected token');
  token.parseLiteral = () => {
    throw failure;
  };
  expect(validate(schema, document, [delegate])[0]).toBe(failure);
});

test('replays typed occurrences in order against live hooks and preserves error cutoffs', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  const source =
    'query Q($v:Token="default"){a:single(value:$v) b:boxed(value:{list:["x","y"]}) c:boxed(value:{list:"z"})}';
  const document = parse(source);
  const seen: string[] = [];
  token.parseLiteral = node => {
    seen.push(print(node));
    return 'ok';
  };
  expect(validate(schema, document)).toEqual([]);
  const passes = validationPasses(document, schema)!;
  expect(passes.literals?.map(l => l.coordinate)).toEqual([
    'Token',
    'Box.list',
    'Box.list',
    'Box.list',
  ]);
  expect(seen).toEqual(['"default"', '"x"', '"y"', '"z"']);
  const original = new GraphQLError('rejected');
  token.parseLiteral = node => {
    seen.push(print(node));
    if (print(node) === '"x"') throw original;
    return undefined;
  };
  for (const maxErrors of [0, 1, 2, 10]) {
    seen.length = 0;
    const actual = validate(schema, document, undefined, { maxErrors });
    const warm = seen.slice();
    seen.length = 0;
    const cold = validate(schema, parse(source), undefined, { maxErrors });
    expect(actual.map(e => e.toJSON())).toEqual(cold.map(e => e.toJSON()));
    expect(warm).toEqual(seen);
    if (maxErrors >= 2) expect(actual[1]).toBe(original);
  }
  token.parseLiteral = () => 1;
  expect(validate(schema, document)).toEqual([]);
  expect(passes.has(ValuesOfCorrectTypeRule)).toBe(false);
});

test('limits occurrence retention and follows replacement input coercion behind the default parser', () => {
  const schema = buildSchema(sdl);
  const token = schema.getType('Token') as GraphQLScalarType;
  const parser = token.parseLiteral;
  for (const length of [1, 64, 65]) {
    const document = parse('{boxed(value:{list:[' + 'true '.repeat(length) + ']})}');
    token.coerceInputValue = () => true;
    expect(validate(schema, document)).toEqual([]);
    expect(validationPasses(document, schema)?.literals?.length).toBe(
      length <= 64 ? length : undefined,
    );
    if (length > 64) expect(validationPasses(document, schema)?.literals).toBeNull();
    token.coerceInputValue = () => undefined;
    expect(validate(schema, document)).toHaveLength(length);
    expect(token.parseLiteral).toBe(parser);
  }
});
