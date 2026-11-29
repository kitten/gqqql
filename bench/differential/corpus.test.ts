// @ref LLP 0004#tests-that-are-not-model-checking
import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import * as reference from 'graphql';
import { test } from 'vitest';
import { makeExecutionCase, resolverErrorMessages } from './execution';
import { fixedLanguageSeeds, makeLanguageCase } from './language';

const count = Number(process.env.GQQQL_DIFF_CASES ?? 64);
const start = Number(process.env.GQQQL_DIFF_SEED ?? 0x918a5e);
assert.ok(Number.isSafeInteger(count) && count > 0, 'Invalid GQQQL_DIFF_CASES');
assert.ok(Number.isSafeInteger(start) && start >= 0 && start <= 0xffff_ffff, 'Invalid GQQQL_DIFF_SEED');
const seededRun = process.env.GQQQL_DIFF_SEED !== undefined || process.env.GQQQL_DIFF_CASES !== undefined;
const seeds = Array.from({ length: count }, (_, i) => (start + Math.imul(i, 0x9e3779b9)) >>> 0);

const optionalAstLists = new Set([
  'arguments', 'directives', 'fields', 'interfaces', 'operationTypes', 'types', 'values', 'variableDefinitions',
]);

function ast(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ast);
  if (value === null || typeof value !== 'object') return value;
  const { kind } = value as { kind?: string };
  return Object.fromEntries(Object.entries(value)
    .filter(([key, child]) => {
      if (key === 'loc' || key === 'tokenCount' || child === undefined) return false;
      if (!Array.isArray(child) || child.length || !optionalAstLists.has(key)) return true;
      return (kind === 'ListValue' && key === 'values') || (kind === 'ObjectValue' && key === 'fields') ||
        (kind === 'SchemaDefinition' && key === 'operationTypes');
    })
    .map(([key, child]) => [key, ast(child)]));
}

function capture<T>(parseSource: (source: string) => T, source: string) {
  try {
    return { ok: true, document: parseSource(source) } as const;
  } catch (error) {
    return { ok: false, error } as const;
  }
}

function runCase<T extends { sdl: string; source: string }>(
  generate: (seed: number) => T,
  check: (fixture: T) => void | Promise<void>,
  cases = seeds,
) {
  return async () => {
    for (const seed of cases) {
      const fixture = generate(seed);
      try {
        await check(fixture);
      } catch (cause) {
        const input = 'variables' in fixture ? '\nVariables: ' + JSON.stringify(fixture.variables) : '';
        throw new Error(`Differential seed ${seed}\nSDL: ${fixture.sdl}\nDocument: ${fixture.source}${input}`, { cause });
      }
    }
  };
}

function schemas(sdl: string) {
  const nativeDocument = parseSchemaExtension(sdl);
  const shimDocument = shim.parse(sdl);
  const referenceDocument = reference.parse(sdl, { noLocation: true });
  assert.deepEqual(ast(shim.fromNativeDocument(nativeDocument)), ast(referenceDocument), 'Native SDL AST');
  assert.deepEqual(ast(shimDocument), ast(referenceDocument), 'Shim SDL AST');
  const native = schemaFromSDL(nativeDocument);
  const compat = shim.buildASTSchema(shimDocument);
  const stock = reference.buildASTSchema(referenceDocument);
  assert.equal(validateSchema(native).length, 0, 'Generated native schema is valid');
  assert.equal(shim.validateSchema(compat).length, 0, 'Generated shim schema is valid');
  assert.equal(reference.validateSchema(stock).length, 0, 'Generated reference schema is valid');
  return { native, compat, stock };
}

function documents(source: string) {
  const native = capture(parse, source);
  const compat = capture(shim.parse, source);
  const stock = capture(reference.parse, source);
  assert.equal(native.ok, stock.ok, 'Native syntax verdict');
  assert.equal(compat.ok, stock.ok, 'Shim syntax verdict');
  if (!native.ok && !compat.ok && !stock.ok) {
    assert.ok(native.error && typeof native.error === 'object' &&
      'kind' in native.error && native.error.kind === 'syntax');
    assert.ok(compat.error instanceof shim.GraphQLError && compat.error.locations?.length === 1);
    assert.ok(stock.error instanceof reference.GraphQLError && stock.error.locations?.length === 1);
    return;
  }
  assert.ok(native.ok && compat.ok && stock.ok);
  assert.equal(Object.hasOwn(compat.document, 'loc'), false, 'Shim documents omit source locations');
  assert.deepEqual(shim.toNativeDocument(compat.document), native.document, 'Native and shim ASTs agree');
  assert.deepEqual(ast(shim.fromNativeDocument(native.document)), ast(stock.document), 'Native executable AST');
  assert.deepEqual(ast(compat.document), ast(stock.document), 'Shim executable AST');
  return { native: native.document, compat: compat.document, stock: stock.document };
}

function validateDocuments(schema: ReturnType<typeof schemas>, document: NonNullable<ReturnType<typeof documents>>, valid: boolean) {
  const native = validate(schema.native, document.native);
  const compat = shim.validate(schema.compat, document.compat);
  const stock = reference.validate(schema.stock, document.stock);
  assert.ok(compat.every(error => error instanceof shim.GraphQLError));
  assert.deepEqual([native.length === 0, compat.length === 0], [stock.length === 0, stock.length === 0],
    'Validation verdict: ' + JSON.stringify({ native, compat, stock }));
  assert.equal(stock.length === 0, valid, 'Generated validation verdict: ' + JSON.stringify(stock));
}

test('seeded syntax and validation agree with GraphQL.js', runCase(makeLanguageCase, fixture => {
  const document = documents(fixture.source);
  assert.equal(document !== undefined, fixture.syntaxValid, 'Generated syntax verdict');
  if (document) {
    assert.notEqual(fixture.validationValid, undefined, 'Expected a generated validation verdict');
    validateDocuments(schemas(fixture.sdl), document, fixture.validationValid === true);
  }
}, seededRun ? seeds : fixedLanguageSeeds), 120_000);

interface Result {
  readonly data?: unknown;
  readonly errors?: readonly { readonly path?: readonly (string | number)[]; readonly message: string }[];
}

const resolverMessages = new Set(Object.values(resolverErrorMessages));

function resultShape(result: Result) {
  return {
    hasData: Object.hasOwn(result, 'data'),
    data: JSON.stringify(result.data),
    errors: result.errors?.map(({ path, message }) =>
      JSON.stringify([path ?? null, resolverMessages.has(message) ? message : null])).sort() ?? [],
  };
}

test('seeded execution agrees with GraphQL.js', runCase(makeExecutionCase, async fixture => {
  const schema = schemas(fixture.sdl);
  const document = documents(fixture.source);
  assert.ok(document, 'Generated executable document is valid syntax');
  validateDocuments(schema, document, true);
  for (const [coordinate, resolve] of Object.entries(fixture.resolve ?? {})) {
    const [name, field] = coordinate.split('.');
    const compat = schema.compat.getType(name);
    const stock = schema.stock.getType(name);
    assert.ok(shim.isObjectType(compat) && reference.isObjectType(stock));
    compat.getFields()[field].resolve = resolve;
    stock.getFields()[field].resolve = resolve;
  }
  const requests = [{ variables: fixture.variables, root: fixture.root }];
  if (fixture.variablesValid) {
    requests.push({
      variables: { ...fixture.variables, show: fixture.variables.show === false, hide: fixture.variables.hide !== true },
      root: { ...fixture.root, maybe: null },
    });
  }
  for (const { variables, root } of requests) {
    const [native, compat, stock]: [Result, shim.ExecutionResult, Result] = await Promise.all([
      execute({
        schema: schema.native, document: document.native, operationName: fixture.operationName,
        variables, root, resolvers: fixture.resolve,
      }),
      shim.execute({
        schema: schema.compat, document: document.compat, operationName: fixture.operationName,
        variableValues: variables, rootValue: root,
      }),
      reference.execute({
        schema: schema.stock, document: document.stock, operationName: fixture.operationName,
        variableValues: variables, rootValue: root,
      }),
    ]);
    assert.ok(compat.errors?.every(error => error instanceof shim.GraphQLError) ?? true);
    assert.equal(Object.hasOwn(stock, 'data'), fixture.variablesValid, 'Variable coercion outcome');
    assert.deepEqual(resultShape(native), resultShape(stock), 'Native execution result');
    assert.deepEqual(resultShape(compat), resultShape(stock), 'Shim execution result');
  }
}), 120_000);
