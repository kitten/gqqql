import { Kind } from '@gqqql/ast';
import { isSyntaxError } from '@gqqql/errors';
import { parse, parseSchemaCoordinate } from '@gqqql/query-parser';
import { parseDocument, parseSchema, parseSchemaExtension } from '@gqqql/schema-parser';
import { getField, introspectSchema, introspectType, resolveCoordinate, rootType, schemaFromSDL, validateSchema } from '@gqqql/schema';

const parsers = new Map([
  ['typeSystem', [parseSchema, Kind.SchemaDocument]],
  ['typeSystemExtension', [parseSchemaExtension, Kind.SchemaDocument]],
  ['document', [parseDocument, Kind.Document]],
]);

export function parseSDL(grammar, source) {
  const entry = parsers.get(grammar);
  if (!entry) throw new TypeError('Unknown document grammar.');
  const [parseSource, kind] = entry;
  try {
    const document = parseSource(source);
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

function literal(args, name) {
  return args.find(arg => arg.name === name)?.value;
}

function included(node) {
  return node.directives.every(directive => {
    const condition = literal(directive.arguments, 'if');
    if (directive.name === 'skip') return condition?.value !== true;
    if (directive.name === 'include') return condition?.value === true;
    return true;
  });
}

// LLP 0007 exercises the public introspection views using only selections in
// the introspection domain. This projection will use the executor in LLP 0009.
export function introspectionAnswer({ sdl, query }) {
  const schema = schemaFor(sdl);
  const { definitions } = parse(query);
  const operation = definitions.find(item => item.kind === Kind.Operation);
  const root = rootType(schema, 'query');
  if (!operation || operation.operation !== 'query' || !root) {
    return { errors: [{ message: 'Expected an introspection query.' }] };
  }
  const fragments = new Map(definitions.filter(item => item.kind === Kind.Fragment).map(item => [item.name, item]));
  const rootView = {
    typeName: root.name,
    read(name, _includeDeprecated, args) {
      if (name === '__typename') return root.name;
      if (name === '__schema') return introspectSchema(schema);
      if (name === '__type') {
        const argument = literal(args, 'name');
        return argument?.kind === Kind.String ? introspectType(schema, argument.value) : undefined;
      }
    },
  };

  function collect(selectionSets, typeName) {
    const fields = new Map();
    const expanded = new Set();
    function add(set) {
      for (const node of set.selections) {
        if (!included(node)) continue;
        if (node.kind === Kind.FragmentSpread) {
          if (!expanded.has(node.name)) {
            expanded.add(node.name);
            const fragment = fragments.get(node.name);
            if (fragment?.typeCondition === typeName) add(fragment.selectionSet);
          }
        } else if (node.kind === Kind.InlineFragment) {
          if (node.typeCondition === null || node.typeCondition === typeName) add(node.selectionSet);
        } else {
          const key = node.alias ?? node.name;
          const matches = fields.get(key);
          if (matches) matches.push(node);
          else fields.set(key, [node]);
        }
      }
    }
    for (const set of selectionSets) add(set);
    return fields;
  }

  function project(value, selections) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(item => project(item, selections));
    const selected = [];
    for (const [key, fields] of collect(selections, value.typeName)) {
      const { name, arguments: args } = fields[0];
      if (!getField(schema, schema.types.get(value.typeName), name)) throw new ProjectionError(name);
      const read = value.read(name, literal(args, 'includeDeprecated')?.value === true, args);
      if (read === undefined) throw new ProjectionError(name);
      selected.push([key, project(read, fields.flatMap(node => node.selectionSet ? [node.selectionSet] : []))]);
    }
    return Object.fromEntries(selected);
  }

  try {
    return { data: project(rootView, [operation.selectionSet]) };
  } catch (error) {
    if (!(error instanceof ProjectionError)) throw error;
    return { errors: [{ message: error.message }] };
  }
}

class ProjectionError extends Error {
  constructor(field) {
    super('Cannot project introspection field ' + field + '.');
  }
}

export function fieldResolvers(schema, resolve) {
  const resolvers = Object.create(null);
  for (const type of schema.types.values()) {
    if (type.kind !== Kind.ObjectType) continue;
    for (const field of type.fields) resolvers[type.name + '.' + field.name] = resolve;
  }
  return resolvers;
}
