// @ref LLP 0004#tests-that-are-not-model-checking
import assert from 'node:assert/strict';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import * as stock from 'graphql';
import { test } from 'vitest';

import { coerceInput, coerceLiteral, coerceOutput, inputFixture, inputSDL as sdl, inputSeeds } from '../input-fixtures';

interface Result {
  readonly data?: unknown;
  readonly errors?: readonly { readonly path?: readonly (string | number)[] }[];
}

function shape(result: Result) {
  return {
    hasData: Object.hasOwn(result, 'data'),
    data: JSON.stringify(result.data),
    requestError: result.errors?.some(error => error.path === undefined) ?? false,
    paths: result.errors?.flatMap(error => error.path ? [error.path] : []) ?? [],
  };
}

test.each(inputSeeds)('seed %i covers OneOf and custom scalar coercion', async seed => {
  const native = schemaFromSDL(parseSchemaExtension(sdl));
  const compat = shim.buildSchema(sdl);
  const reference = stock.buildSchema(sdl);
  const compatToken = compat.getType('Token');
  const stockToken = reference.getType('Token');
  assert.ok(shim.isScalarType(compatToken) && stock.isScalarType(stockToken));

  for (const scalar of [compatToken, stockToken]) {
    scalar.coerceInputValue = coerceInput;
    scalar.coerceInputLiteral = coerceLiteral;
    scalar.coerceOutputValue = coerceOutput;
  }
  const { cases, root, scalars, echo, inspect } = inputFixture(seed);
  compat.getQueryType()!.getFields().echo.resolve = echo;
  compat.getQueryType()!.getFields().inspect.resolve = inspect;
  reference.getQueryType()!.getFields().echo.resolve = echo;
  reference.getQueryType()!.getFields().inspect.resolve = inspect;

  for (const { name, source, variables, expected, stockExpected, rejectsLiteralValidation } of cases) {
    try {
      const document = parse(source);
      const compatDocument = shim.parse(source);
      const stockDocument = stock.parse(source);
      assert.deepEqual(
        [validate(native, document, { scalars }).length === 0, shim.validate(compat, compatDocument).length === 0,
          stock.validate(reference, stockDocument).length === 0],
        // @ref LLP 0008#validation-api
        rejectsLiteralValidation ? [false, false, false] : [!!expected, !!expected, !!expected],
        'Validation verdict',
      );
      if (!expected) continue;

      const [nativeResult, compatResult, stockResult]: [Result, Result, Result] = await Promise.all([
        execute({
          schema: native, document, variables, root, scalars,
          resolvers: { 'Query.echo': echo, 'Query.inspect': inspect },
        }),
        shim.execute({ schema: compat, document: compatDocument, variableValues: variables, rootValue: root }),
        stock.execute({ schema: reference, document: stockDocument, variableValues: variables, rootValue: root }),
      ]);
      assert.deepEqual(shape(nativeResult), shape(expected), 'Native execution result');
      assert.deepEqual(shape(compatResult), shape(expected), 'Shim execution result');
      assert.deepEqual(shape(stockResult), shape(stockExpected ?? expected), 'Stock execution result');
    } catch (cause) {
      throw new Error(`Input differential seed ${seed}: ${name}\n${source}\nVariables: ${JSON.stringify(variables)}`, { cause });
    }
  }
});
