import { readFileSync } from 'node:fs';
import { errorMessage, parseCoordinate } from './parser-adapter.mjs';

const kitPackage = import.meta.resolve('@0no-co/graphql-tla/package.json');
const vectorsPath = new URL('./kit/coordinate/vectors.json', kitPackage);

function formatCoordinate({ kind, path: [first, second, third] }) {
  switch (kind) {
    case 'type': return first;
    case 'member': return `${first}.${second}`;
    case 'argument': return `${first}.${second}(${third}:)`;
    case 'directive': return `@${first}`;
    case 'directiveArgument': return `@${first}(${second}:)`;
    default: throw new TypeError('Unknown coordinate production.');
  }
}

export function checkCoordinateVector(binding, vector) {
  const { id, coordinate: source, expected, reference } = vector;
  try {
    const actual = parseCoordinate(binding, source);
    if (actual.ok === expected.ok &&
        (!actual.ok || (actual.ast.kind === reference.production && formatCoordinate(actual.ast) === source))) {
      return null;
    }
    return {
      id, source,
      expected: expected.ok ? { ok: true, kind: reference.production } : { ok: false },
      actual,
    };
  } catch (error) {
    return { id, source, crash: errorMessage(error) };
  }
}

export function runCoordinateParse(binding) {
  const { name, version } = JSON.parse(readFileSync(new URL(kitPackage), 'utf8'));
  const { vectors } = JSON.parse(readFileSync(vectorsPath, 'utf8'));
  const ids = new Set();
  const failures = [];
  for (const vector of vectors) {
    const { id, coordinate: source, expected, reference } = vector;
    if (typeof id !== 'string' || ids.has(id) || typeof source !== 'string' ||
        typeof expected?.ok !== 'boolean' ||
        (expected.ok && typeof reference?.production !== 'string')) {
      throw new Error('Malformed pinned graphql-tla coordinate vector.');
    }
    ids.add(id);
    const failure = checkCoordinateVector(binding, vector);
    if (failure) failures.push(failure);
  }
  if (vectors.length === 0) throw new Error('No coordinate syntax vectors were checked.');
  return {
    area: 'coordinate-parse',
    implementation: 'gqqql',
    oracle: `${name}@${version} kit/coordinate/vectors.json`,
    submitted: vectors.length,
    passed: vectors.length - failures.length,
    failures,
    ok: failures.length === 0,
  };
}
