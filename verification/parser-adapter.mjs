import { ParserLimitError } from '@gqqql/query-parser';

function isParseRejection(error, source) {
  if (!Number.isSafeInteger(error?.offset) || error.offset < 0 || error.offset > source.length) return false;
  if (error instanceof ParserLimitError) {
    return error.limit === 'maxSyntaxNesting' && '([{'.includes(source[error.offset]);
  }
  return Object.getPrototypeOf(error) === Object.prototype && typeof error.message === 'string';
}

function parseWith(source, parse, project) {
  let node;
  try {
    node = parse(source);
  } catch (error) {
    if (isParseRejection(error, source)) return { ok: false };
    throw error;
  }
  return { ok: true, ast: project(node) };
}

export function parseExecutable(binding, source) {
  return parseWith(source, binding.parse, document => {
    const { documentKind, operationKind, fragmentKind } = binding;
    if (![documentKind, operationKind, fragmentKind].every(Number.isSafeInteger) ||
        new Set([documentKind, operationKind, fragmentKind]).size !== 3) {
      throw new TypeError('Expected distinct numeric tags for executable AST nodes.');
    }
    if (document?.kind !== documentKind || !Array.isArray(document?.definitions) ||
        document.definitions.length === 0) {
      throw new TypeError('Expected an executable document AST.');
    }
    const definitions = Array.from(document.definitions, definition => {
      if (definition?.kind === operationKind) return 'operation';
      if (definition?.kind === fragmentKind) return 'fragment';
      throw new TypeError('Unexpected definition in the executable document AST.');
    });
    return { definitions };
  });
}

const coordinateArity = new Map([
  ['type', 1],
  ['member', 2],
  ['argument', 3],
  ['directive', 1],
  ['directiveArgument', 2],
]);

export function parseCoordinate(binding, source) {
  return parseWith(source, binding.parse, node => {
    if (!Number.isSafeInteger(node?.kind)) {
      throw new TypeError('Expected a numeric coordinate AST tag.');
    }
    const { kind, path } = binding.project(node);
    if (!coordinateArity.has(kind) || !Array.isArray(path) ||
        path.length !== coordinateArity.get(kind) ||
        Array.from(path).some(name => typeof name !== 'string' || !/^[_A-Za-z][_0-9A-Za-z]*(?![\s\S])/.test(name))) {
      throw new TypeError('Invalid coordinate AST projection.');
    }
    return { kind, path };
  });
}

export function errorMessage(error) {
  return typeof error?.message === 'string' ? error.message : String(error);
}
