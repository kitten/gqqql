import { Kind } from '@gqqql/ast';
import { execute } from '@gqqql/execution';
import { isSyntaxError } from '@gqqql/errors';
import { parse, parseSchemaCoordinate } from '@gqqql/query-parser';
import { parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { parseDocument, parseDocumentWithFragmentArguments } from './mixed-document.mjs';
import { resolveCoordinate, schemaFromSDL, validateSchema } from '@gqqql/schema';

const parsers = new Map([
  ['typeSystem', [parseSchema, Kind.SchemaDocument]],
  ['typeSystemExtension', [parseSchemaExtension, Kind.SchemaDocument]],
  ['document', [parseDocument, Kind.Document]],
]);

export function parseSDL(grammar, source, fragmentArguments) {
  const entry = parsers.get(grammar);
  if (!entry) throw new TypeError('Unknown document grammar.');
  const [parseSource, kind] = entry;
  try {
    const document = fragmentArguments && grammar === 'document' ?
      parseDocumentWithFragmentArguments(source) : parseSource(source);
    if (document.kind !== kind || !document.definitions.length) throw new TypeError('Unexpected document AST.');
    return true;
  } catch (error) {
    if (isSyntaxError(error)) return false;
    throw error;
  }
}

const schemas = new Map();
export function schemaFor(source) {
  if (typeof source !== 'string') throw new TypeError('Expected a schema document.');
  if (!schemas.has(source)) schemas.set(source, schemaFromSDL(parseSchemaExtension(source)));
  return schemas.get(source);
}

export function schemaAnswer({ sdl }) {
  let schema;
  try {
    schema = schemaFor(sdl);
  } catch (error) {
    if (isSyntaxError(error)) return { valid: false };
    throw error;
  }
  return { valid: validateSchema(schema).length === 0 };
}

export function coordinateAnswer(request) {
  if (typeof request.coordinate !== 'string') throw new TypeError('Expected a coordinate string.');
  let coordinate;
  try {
    coordinate = parseSchemaCoordinate(request.coordinate);
  } catch (error) {
    if (isSyntaxError(error)) return { ok: false };
    throw error;
  }

  const schema = schemaFor(request.sdl);
  try {
    const element = resolveCoordinate(schema, coordinate);
    return { ok: true, resolved: element === null ? null : { kind: element.kind, path: element.path } };
  } catch (error) {
    if (error?.code === 'coordinateMissingContainer' || error?.code === 'coordinateContainerKind') {
      return { ok: true, error: error.message };
    }
    throw error;
  }
}

export function introspectionAnswer({ sdl, query }) {
  return execute({ schema: schemaFor(sdl), document: parse(query) });
}

export function fieldResolvers(schema, resolve) {
  const resolvers = Object.create(null);
  for (const type of schema.types.values()) {
    if (type.kind !== Kind.ObjectType) continue;
    for (const field of type.fields) resolvers[type.name + '.' + field.name] = resolve;
  }
  return resolvers;
}
