import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';
import { mercuriusResolvers, mercuriusSchema, mercuriusWorkloads } from './compat/mercurius-workloads.mjs';

const require = createRequire(import.meta.url);
const { buildSchema, executeSync, parse: parseReference, validate: validateReference } = require('graphql');
const { compileQuery, isCompiledQuery } = require('graphql-jit');

export function mercuriusExecuteCases() {
  const schema = schemaFromSDL(parseSchema(mercuriusSchema));
  const reference = buildSchema(mercuriusSchema);
  const plainResolvers = Object.fromEntries(Object.entries(mercuriusResolvers)
    .map(([name, resolve]) => ['Query.' + name, resolve]));
  for (const [name, resolve] of Object.entries(mercuriusResolvers)) {
    reference.getQueryType().getFields()[name].resolve = resolve;
  }
  return ['hello', 'wide', 'variables', 'multi-root'].map(workload => {
    const { query, variables, data } = mercuriusWorkloads[workload];
    const document = parse(query);
    const referenceDocument = parseReference(query);
    assert.deepEqual(validate(schema, document), []);
    assert.deepEqual(validateReference(reference, referenceDocument), []);
    const jit = compileQuery(reference, referenceDocument);
    assert(isCompiledQuery(jit), JSON.stringify(jit.errors));
    const cases = [
      { name: 'gqqql native', run: () => execute({ schema, document, variables, plainResolvers }) },
      { name: 'graphql-js 17', run: () => executeSync({
        schema: reference, document: referenceDocument, variableValues: variables,
      }) },
      { name: 'graphql-jit', run: () => jit.query(undefined, undefined, variables ?? {}) },
    ];
    const expected = JSON.stringify({ data });
    for (const { name, run } of cases) {
      const result = run();
      assert.equal(typeof result.then, 'undefined', name);
      assert.equal(JSON.stringify(result), expected, name);
    }
    return { workload, cases };
  });
}
