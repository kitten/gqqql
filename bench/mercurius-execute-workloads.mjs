import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execute } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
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

export function* mercuriusWarmCases(phase = 'mercurius-warm') {
  const schema = schemaFromSDL(parseSchema(mercuriusSchema));
  const compatible = shim.buildSchema(mercuriusSchema);
  const reference = buildSchema(mercuriusSchema);
  const plainResolvers = Object.fromEntries(Object.entries(mercuriusResolvers)
    .map(([name, resolve]) => ['Query.' + name, resolve]));
  for (const [name, resolve] of Object.entries(mercuriusResolvers)) {
    compatible.getQueryType().getFields()[name].resolve = resolve;
    reference.getQueryType().getFields()[name].resolve = resolve;
  }
  const aliased = {
    query: '{ roster: users { key: id label: name points: score enabled: active squad: team peers: friends { key: id label: name } } }',
    data: {
      roster: mercuriusWorkloads.wide.data.users.map(({ id, name, score, active, team, friends }) => ({
        key: id, label: name, points: score, enabled: active, squad: team,
        peers: friends.map(({ id, name }) => ({ key: id, label: name })),
      })),
    },
  };
  const fixtures = { ...mercuriusWorkloads, aliased };
  for (const workload of ['hello', 'wide', 'variables', 'multi-root', 'aliased']) {
    const { query, variables = {}, data } = fixtures[workload];
    const document = parse(query);
    const shimDocument = shim.parse(query);
    const referenceDocument = parseReference(query);
    assert.deepEqual(validate(schema, document), []);
    assert.deepEqual(shim.validate(compatible, shimDocument), []);
    assert.deepEqual(validateReference(reference, referenceDocument), []);
    const nativeArgs = { schema, document, variables, plainResolvers, validate: false };
    const shimArgs = { schema: compatible, document: shimDocument, variableValues: variables };
    const stockArgs = { schema: reference, document: referenceDocument, variableValues: variables };
    if (phase === 'mercurius-cold') {
      const runStock = (jit) => {
        const current = parseReference(query, { noLocation: true });
        const errors = validateReference(reference, current);
        if (errors.length) throw new Error(JSON.stringify(errors));
        if (jit) return JSON.stringify(compileQuery(reference, current).query(undefined, undefined, variables));
        return JSON.stringify(executeSync({ ...stockArgs, document: current }));
      };
      const cases = [
        { name: 'gqqql native pipeline', run() {
          const current = parse(query);
          const errors = validate(schema, current);
          if (errors.length) throw new Error(JSON.stringify(errors));
          return JSON.stringify(execute({ ...nativeArgs, document: current }));
        } },
        { name: 'gqqql shim pipeline', run() {
          const current = shim.parse(query, { noLocation: true });
          const errors = shim.validate(compatible, current);
          if (errors.length) throw new Error(JSON.stringify(errors));
          return JSON.stringify(shim.executeSync({ ...shimArgs, document: current }));
        } },
        { name: 'graphql-js 17 pipeline', run: () => runStock(false) },
        { name: 'graphql-jit pipeline', run: () => runStock(true) },
        { name: 'graphql-jit compile and execute', run() {
          return compileQuery(reference, referenceDocument).query(undefined, undefined, variables);
        } },
      ];
      const expected = JSON.stringify({ data });
      for (const entry of cases) {
        const result = entry.run();
        assert.equal(typeof result === 'string' ? result : JSON.stringify(result), expected, workload + ' / ' + entry.name);
      }
      yield { phase, workload, cases };
      continue;
    }
    const jit = compileQuery(reference, referenceDocument);
    assert(isCompiledQuery(jit), JSON.stringify(jit.errors));
    const executions = [
      { name: 'gqqql native', run: () => execute(nativeArgs) },
      { name: 'gqqql shim', run: () => shim.execute(shimArgs) },
      { name: 'graphql-js 17', run: () => executeSync(stockArgs) },
      { name: 'graphql-jit', run: () => jit.query(undefined, undefined, variables) },
    ];
    const expected = JSON.stringify({ data });
    for (const { name, run } of executions) {
      const result = run();
      assert.equal(typeof result.then, 'undefined', name);
      assert.equal(JSON.stringify(result), expected, name);
    }
    yield { phase: 'mercurius-warm', workload, cases: [
      ...executions,
      ...executions.map(({ name, run }) => ({ name: name + ' with JSON', run: () => JSON.stringify(run()) })),
      { name: 'graphql-jit compile only', run: () => compileQuery(reference, referenceDocument) },
    ] };
  }
}

export function* shimEditableCases() {
  const schema = shim.buildSchema(mercuriusSchema);
  for (const [name, resolve] of Object.entries(mercuriusResolvers)) {
    schema.getQueryType().getFields()[name].resolve = resolve;
  }
  for (const workload of ['hello', 'wide', 'variables', 'multi-root', 'mixed-192']) {
    const { query, variables, data } = mercuriusWorkloads[workload];
    const document = parseReference(query, { noLocation: true });
    const args = { schema, document, variableValues: variables };
    const owned = { ...args, document: shim.parse(query) };
    const cases = [
      { name: 'editable execute', run: () => shim.executeSync(args) },
      { name: 'owned execute', run: () => shim.executeSync(owned) },
      { name: 'fresh editable execute', run: () => shim.executeSync({ ...args, document: structuredClone(document) }) },
    ];
    const expected = JSON.stringify({ data });
    for (const { name, run } of cases) assert.equal(JSON.stringify(run()), expected, workload + ' / ' + name);
    yield { workload, cases: [
      ...cases,
      { name: 'conversion', run: () => shim.toNativeDocument(document) },
    ] };
  }
}
