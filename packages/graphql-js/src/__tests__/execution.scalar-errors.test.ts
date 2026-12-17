// @ref LLP 0011#shapes-at-the-boundary-decided
import { expect, test } from 'vitest';
import {
  buildSchema,
  executeSync,
  experimentalExecuteIncrementally,
  getOperationAST,
  getVariableValues,
  GraphQLError,
  GraphQLScalarType,
  graphqlSync,
  parse,
  validate,
  validateExecutionArgs,
} from '../index';

const source = 'query($box: Box) { read(box: $box) }';
const document = parse(source);
const variableValues = { box: { sizes: [null, -1] } };
const inputPath = ['box', 'sizes', 1];
const output = parse('{ alias: sizes }');
const rootValue = { sizes: [null, -1] };
const literal = '{ alias: read(box: { sizes: [null, -1] }) }';

function fixture(cause: unknown) {
  const schema = buildSchema(`
    scalar Size
    input Box { sizes: [Size] }
    type Query { read(box: Box): Int sizes: [Size] }
  `);
  const size = schema.getType('Size') as GraphQLScalarType;
  const reject = () => {
    throw cause;
  };
  size.parseValue = reject;
  size.serialize = reject;
  size.parseLiteral = reject;
  return schema;
}

test('retains scalar classification, nodes and original cause alongside engine paths', async () => {
  const previous = new Error('private');
  const extensions = Object.freeze({ code: 'GRAPHQL_VALIDATION_FAILED', unit: 'bytes' });
  const cause = new GraphQLError('Invalid size', {
    extensions,
    cause: previous,
    nodes: getOperationAST(document),
    path: ['unrelated'],
  });
  const schema = fixture(cause);
  expect(validate(schema, parse(literal))).toEqual([cause]);
  expect(graphqlSync({ schema, source: literal }).errors?.[0]).toBe(cause);
  const args = { schema, document, variableValues };
  const validated = validateExecutionArgs(args);
  if (!Array.isArray(validated)) throw new Error('Expected coercion failure');
  const variable = getVariableValues(
    schema,
    getOperationAST(document)!.variableDefinitions!,
    variableValues,
  );
  for (const error of [
    variable.errors![0],
    validated[0],
    executeSync(args).errors![0],
    graphqlSync({ schema, source, variableValues }).errors![0],
  ]) {
    expect(error.toJSON()).toEqual({
      message: cause.message,
      extensions: { ...extensions, inputPath },
    });
    expect(error.originalError).toBe(cause);
    expect(error.cause).toBe(cause);
    expect(error.nodes).toBe(cause.nodes);
  }
  const argument = executeSync({ schema, document: parse(literal) }).errors![0];
  expect(argument.toJSON()).toEqual({
    message: cause.message,
    path: ['alias'],
    extensions: { ...extensions, inputPath, coordinate: 'Query.read' },
  });
  expect(argument.cause).toBe(cause);
  const result = executeSync({ schema, document: output, rootValue });
  expect(result.data).toEqual({ alias: [null, null] });
  const streamed = await experimentalExecuteIncrementally({
    schema,
    document: parse('{alias: sizes @stream(initialCount: 1)}'),
    rootValue,
  });
  if (!('subsequentResults' in streamed)) throw new Error('Expected a stream');
  const step = await streamed.subsequentResults.next();
  const patch = step.value?.incremental?.[0].errors?.[0];
  await streamed.subsequentResults.return();
  if (!(patch instanceof GraphQLError)) throw new Error('Expected a scalar error');
  for (const error of [result.errors![0], patch]) {
    expect(error.toJSON()).toEqual({
      message: cause.message,
      path: ['alias', 1],
      extensions: { ...extensions, coordinate: 'Query.sizes' },
    });
    expect(error.originalError).toBe(cause);
    expect(error.cause).toBe(cause);
    expect(error.nodes).toBe(cause.nodes);
    expect(error.extensions).not.toBe(extensions);
  }
  expect(cause.cause).toBe(previous);
});

test('bounds scalar messages without splitting a surrogate pair and defaults only the input code', () => {
  const prefix = 'x'.repeat(1023);
  const cause = new GraphQLError(prefix + '😀', { extensions: Object.freeze({ unit: 'bytes' }) });
  const schema = fixture(cause);
  const input = executeSync({ schema, document, variableValues }).errors![0];
  const serialized = executeSync({ schema, document: output, rootValue }).errors![0];
  expect(input.message).toBe(prefix + '... (truncated)');
  expect(serialized.message).toBe(input.message);
  expect(input.extensions).toEqual({ unit: 'bytes', code: 'BAD_USER_INPUT', inputPath });
  expect(serialized.extensions).toEqual({ unit: 'bytes', coordinate: 'Query.sizes' });
  expect(cause.extensions).toEqual({ unit: 'bytes' });
});

test('keeps unexpected scalar messages, nested errors and arbitrary extensions private', () => {
  const privateError = new GraphQLError('private', { extensions: { code: 'PRIVATE' } });
  for (const cause of [
    Object.assign(new Error('private'), { extensions: privateError.extensions }),
    { message: 'private', extensions: privateError.extensions, cause: privateError },
    'private',
  ]) {
    const schema = fixture(cause);
    const input = executeSync({ schema, document, variableValues }).errors![0];
    const serialized = executeSync({ schema, document: output, rootValue }).errors![0];
    expect(input.message).toBe('Scalar "Size" rejected the value.');
    expect(serialized.message).toBe(input.message);
    expect(input.extensions).toEqual({ code: 'BAD_USER_INPUT', inputPath });
    expect(serialized.extensions).toEqual({ coordinate: 'Query.sizes' });
    expect(input.cause).toBe(cause);
    expect((serialized.cause as { cause: unknown }).cause).toBe(cause);
    expect(serialized.path).toEqual(['alias', 1]);
    expect(JSON.stringify([input, serialized])).not.toMatch(/private/i);
  }
});

test('a resolver can supply inputPath without opting into scalar conversion', () => {
  const schema = buildSchema('type Query { read: Int }');
  const cause = new GraphQLError('x'.repeat(1100), {
    path: ['supplied'],
    extensions: { code: 'REJECTED', inputPath: ['value'] },
  });
  schema.getQueryType()!.getFields().read.resolve = () => {
    throw cause;
  };
  const error = executeSync({ schema, document: parse('{ alias: read }') }).errors![0];
  expect(error.path).toEqual(cause.path);
  expect(error.message).toBe(cause.message);
  expect(error.extensions).toEqual({ ...cause.extensions, coordinate: 'Query.read' });
  expect(error.originalError).toBe(cause);
});

test('engine input paths take precedence over conflicting scalar extensions', () => {
  const cause = new GraphQLError('Invalid size', {
    path: ['supplied'],
    extensions: { inputPath: ['supplied'], code: 'INVALID_SIZE' },
  });
  const schema = fixture(cause);
  const error = executeSync({ schema, document: parse(literal) }).errors![0];
  expect(error.path).toEqual(['alias']);
  expect(error.message).toBe(cause.message);
  expect(error.extensions).toEqual({ inputPath, code: 'INVALID_SIZE', coordinate: 'Query.read' });
});
