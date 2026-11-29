// @ref LLP 0004#seeded-differential-corpus
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { execute } from '@gqqql/execution';
import { fromNativeDocument, visit } from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL, validateSchema } from '@gqqql/schema';
import { parseSchemaExtension } from '@gqqql/schema-parser';
import { validate } from '@gqqql/validation';

import { makeExecutionCase } from './execution.ts';
import { fixedLanguageSeeds, makeLanguageCase } from './language.ts';

if (process.argv.slice(2).includes('--help')) {
  process.stdout.write(`Build with pnpm run build, then run:
  pnpm exec node bench/differential/reach.mjs [fixture-module ...]

GQQQL_DIFF_SEED and GQQQL_DIFF_CASES select the extended seed stream.
Each optional module exports reachCases({ profile, start, count, seeds }).
It returns iterable fixtures with sdl and source, and optional seed, name,
syntaxValid, validationValid and requests. Each requests entry supplies
native execute options such as variables, root, resolvers and scalars.
`);
  process.exit(0);
}

const start = Number(process.env.GQQQL_DIFF_SEED ?? 0x918a5e);
const extendedCount = Number(process.env.GQQQL_DIFF_CASES ?? 12_000);
assert.ok(Number.isSafeInteger(start) && start >= 0 && start <= 0xffff_ffff, 'Invalid GQQQL_DIFF_SEED');
assert.ok(Number.isSafeInteger(extendedCount) && extendedCount > 0, 'Invalid GQQQL_DIFF_CASES');

function stream(first, count) {
  return Array.from({ length: count }, (_, i) => (first + Math.imul(i, 0x9e3779b9)) >>> 0);
}

function tally(counts, labels) {
  for (const label of new Set(labels)) counts[label] = (counts[label] ?? 0) + 1;
}

function astFeatures(document) {
  const labels = new Set();
  visit(document, {
    enter(node, _key, parent, _path, ancestors) {
      const owner = Array.isArray(parent) ? ancestors.at(-1) : parent;
      labels.add(node.kind);
      switch (node.kind) {
        case 'OperationDefinition':
          labels.add(`operation ${node.operation} (${node.name ? 'named' : 'anonymous'})`);
          break;
        case 'OperationTypeDefinition':
          labels.add(`schema root ${node.operation}`);
          break;
        case 'Directive':
          labels.add(`@${node.name.value} on ${owner?.kind}`);
          break;
        case 'DirectiveDefinition':
          if (node.repeatable) labels.add('repeatable directive definition');
          break;
        case 'Field':
          if (node.alias) labels.add('field alias');
          if (node.name.value.startsWith('__')) labels.add('introspection field');
          break;
        case 'StringValue':
          labels.add(node.block ? 'block string' : 'quoted string');
          break;
        case 'InlineFragment':
          labels.add(node.typeCondition ? 'typed inline fragment' : 'untyped inline fragment');
          break;
        case 'ListValue':
          if (!node.values.length) labels.add('empty list literal');
          break;
        case 'ObjectValue':
          if (!node.fields.length) labels.add('empty object literal');
          break;
      }
      if (node.defaultValue) labels.add(`${node.kind} default`);
      if (node.description) labels.add(`${node.kind} description`);
      if (node.interfaces?.length) labels.add(`${node.kind} implements interface`);
    },
  });
  return labels;
}

function valueShape(value) {
  if (value === null) return 'null';
  return Array.isArray(value) ? 'list' : typeof value;
}

function inputFeatures(labels, value) {
  const shape = valueShape(value);
  labels.add(`supplied value: ${shape}`);
  if (shape === 'list' || shape === 'object') {
    for (const child of Object.values(value)) inputFeatures(labels, child);
  }
}

function observeHook(fn, mode, labels) {
  return function (...args) {
    try {
      const value = fn.apply(this, args);
      if (value != null && typeof value.then === 'function') {
        return Promise.resolve(value).then(
          result => {
            labels.add(`${mode}: fulfilled`);
            return result;
          },
          error => {
            labels.add(`${mode}: rejected`);
            throw error;
          },
        );
      }
      labels.add(`${mode}: returned ${valueShape(value)}`);
      return value;
    } catch (error) {
      labels.add(`${mode}: threw`);
      throw error;
    }
  };
}

function instrument(request, labels) {
  const observed = { ...request };
  let customResolver = false;
  for (const mode of ['resolvers', 'plainResolvers', 'batchResolvers', 'abstractResolvers']) {
    if (!request[mode]) continue;
    customResolver ||= Object.values(request[mode]).some(Boolean);
    observed[mode] = Object.fromEntries(Object.entries(request[mode]).map(([key, fn]) =>
      [key, fn && observeHook(fn, mode, labels)]));
  }
  if (request.fallbackResolver) {
    customResolver = true;
    observed.fallbackResolver = observeHook(request.fallbackResolver, 'fallbackResolver', labels);
  }
  labels.add(customResolver ? 'custom resolver configured' : 'only default resolvers configured');
  if (request.scalars) {
    observed.scalars = new Map([...request.scalars].map(([name, hooks]) => [name, Object.fromEntries(
      Object.entries(hooks).map(([hook, fn]) => [hook, fn && observeHook(fn, `scalar ${hook}`, labels)]),
    )]));
  }
  return observed;
}

async function observeRequest(report, schema, document, publicDocument, request) {
  report.requests++;
  const labels = new Set();
  const variables = request.variables ?? {};
  const supplied = Object.values(variables);
  labels.add(supplied.length ? 'variables supplied' : 'no variables supplied');
  for (const value of supplied) inputFeatures(labels, value);

  const operations = publicDocument.definitions.filter(node => node.kind === 'OperationDefinition');
  const operation = request.operationName == null && operations.length === 1
    ? operations[0]
    : operations.find(node => node.name?.value === request.operationName && request.operationName != null);
  if (operation) {
    labels.add(`selected operation: ${operation.operation}`);
    if (operations.length > 1) labels.add('selected operation in multi-operation document');
    for (const definition of operation.variableDefinitions ?? []) {
      if (!Object.hasOwn(variables, definition.variable.name.value)) {
        labels.add(definition.defaultValue ? 'omitted variable with default' : 'omitted variable without default');
      }
    }
  }

  const result = await execute({ ...instrument(request, labels), schema, document });
  labels.add(Object.hasOwn(result, 'data') ? 'data present' : 'data absent');
  if (result.data === null) labels.add('root data null');
  if (!result.errors?.length) labels.add('no errors');
  for (const { path } of result.errors ?? []) {
    labels.add(path ? 'field error' : 'pathless request error');
    if (path?.some(segment => typeof segment === 'number')) labels.add('error path with list index');
  }
  tally(report.requestFeatures, labels);
}

function* seededFixtures(seeds, generate) {
  for (const seed of seeds) yield { seed, ...generate(seed) };
}

function* executionFixtures(seeds) {
  for (const fixture of seededFixtures(seeds, makeExecutionCase)) {
    const { variables, root, operationName, resolve: resolvers } = fixture;
    const requests = [{ variables, root, operationName, resolvers }];
    if (fixture.variablesValid) {
      requests.push({
        ...requests[0],
        variables: { ...variables, show: variables.show === false, hide: variables.hide !== true },
        root: { ...root, maybe: null },
      });
    }
    yield { ...fixture, requests };
  }
}

async function measure(fixtures) {
  const report = {
    fixtures: 0,
    syntaxAccepted: 0,
    syntaxRejected: 0,
    validationAccepted: 0,
    validationRejected: 0,
    requests: 0,
    parsedDocumentFeatures: Object.create(null),
    validatedDocumentFeatures: Object.create(null),
    parsedSDLFeatures: Object.create(null),
    requestFeatures: Object.create(null),
  };
  for await (const fixture of fixtures) {
    report.fixtures++;
    try {
      let document;
      try {
        document = parse(fixture.source);
      } catch (error) {
        if (error?.kind !== 'syntax') throw error;
        assert.notEqual(fixture.syntaxValid, true, 'Unexpected syntax rejection');
        report.syntaxRejected++;
        continue;
      }
      assert.notEqual(fixture.syntaxValid, false, 'Unexpected syntax acceptance');
      report.syntaxAccepted++;
      const publicDocument = fromNativeDocument(document);
      const features = astFeatures(publicDocument);
      tally(report.parsedDocumentFeatures, features);

      const schemaDocument = parseSchemaExtension(fixture.sdl);
      tally(report.parsedSDLFeatures, astFeatures(fromNativeDocument(schemaDocument)));
      const schema = schemaFromSDL(schemaDocument);
      assert.equal(validateSchema(schema).length, 0, 'Generated schema is invalid');

      const valid = validate(schema, document).length === 0;
      if (fixture.validationValid !== undefined) assert.equal(valid, fixture.validationValid);
      if (!valid) {
        report.validationRejected++;
        assert.ok(!fixture.requests?.length, 'Execution requests require a valid document');
        continue;
      }
      report.validationAccepted++;
      tally(report.validatedDocumentFeatures, features);
      for (const request of fixture.requests ?? []) {
        await observeRequest(report, schema, document, publicDocument, request);
      }
    } catch (cause) {
      throw new Error(`Reach seed ${fixture.seed ?? '(none)'} ${fixture.name ?? ''}\nSDL: ${fixture.sdl}\nDocument: ${fixture.source}`, { cause });
    }
  }
  for (const [key, value] of Object.entries(report)) {
    if (typeof value === 'object') report[key] = Object.fromEntries(Object.entries(value).sort());
  }
  return report;
}

const supplemental = [];
for (const path of process.argv.slice(2)) {
  const { reachCases } = await import(pathToFileURL(resolve(path)).href);
  assert.equal(typeof reachCases, 'function', `${path} must export reachCases`);
  supplemental.push({ path, reachCases });
}

const report = {
  units: {
    documentFeatures: 'Fixtures containing the feature at least once in an accepted AST. Validated documents also passed native validation.',
    parsedSDLFeatures: 'Fixtures containing the feature at least once in the parsed SDL. The language gate skips SDL for rejected executable syntax.',
    requestFeatures: 'Instrumented native execution requests observing the label at least once, across initial execution and replays. Input labels describe supplied values or declarations.',
  },
  profiles: {},
};
for (const [profile, first, count] of [['default', 0x918a5e, 64], ['extended', start, extendedCount]]) {
  const seeds = stream(first, count);
  const languageSeeds = profile === 'default' ? fixedLanguageSeeds : seeds;
  const groups = {
    language: await measure(seededFixtures(languageSeeds, makeLanguageCase)),
    execution: await measure(executionFixtures(seeds)),
  };
  for (const { path, reachCases } of supplemental) {
    groups[path] = await measure(await reachCases({ profile, start: first, count, seeds }));
  }
  report.profiles[profile] = {
    languageSeeds: profile === 'default' ? 'fixedLanguageSeeds' : 'seed stream',
    stream: { start: first, count, step: 0x9e3779b9 },
    groups,
  };
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
