import assert from 'node:assert/strict';
import { parse as parseWeb } from '@0no-co/graphql.web';
import { executeIncrementally } from '@gqqql/execution';
import * as shim from '@gqqql/graphql-js';
import { parse } from '@gqqql/query-parser';
import { validate } from '@gqqql/validation';
import * as stock from 'graphql';
import { incrementalCases } from './incremental-workloads.ts';
import { scaledDocuments } from './pipeline-workloads.mjs';
import { validationCases, validationFixtures, validationReferences, validationSchema } from './validation-workloads.ts';
import { workloads as parserFixtures } from './workloads.ts';

const noLocation = { noLocation: true };

export function shimParserCases() {
  const scaled = scaledDocuments().map(({ name, query }) => ({ name, source: query }));
  return [...parserFixtures, ...scaled].map(({ name: workload, source }) => {
    const expected = parse(source);
    assert.deepEqual(shim.toNativeDocument(shim.parse(source, noLocation)), expected, workload);
    return { workload, cases: [
      { name: 'gqqql native', run: () => parse(source) },
      { name: 'gqqql shim', run: () => shim.parse(source, noLocation) },
      { name: 'graphql.web', run: () => parseWeb(source, noLocation) },
      { name: 'graphql-js 17', run: () => stock.parse(source, noLocation) },
    ] };
  });
}

export function shimValidationCases() {
  const schema = shim.wrapSchema(validationSchema());
  const native = validationCases();
  const references = validationReferences();
  return validationFixtures.map(({ name: workload, source, expectedErrors = 0 }, index) => {
    const document = shim.parse(source, noLocation);
    const editable = stock.parse(source, noLocation);
    const shimCases = [
      { name: 'gqqql shim parser-owned', run: () => shim.validate(schema, document) },
      { name: 'gqqql shim editable', run: () => shim.validate(schema, editable) },
    ];
    for (const { run } of shimCases) assert.equal(run().length, expectedErrors, workload);
    return { workload, cases: [
      native[index].cases[0], ...shimCases, references[index].cases[0],
    ] };
  });
}


export async function* shimStagedCases() {
  let request;
  const fixtures = incrementalCases({ execute(native) {
    request = native;
    return executeIncrementally(native);
  } });
  for (const fixture of fixtures) {
    if (fixture.workload !== 'nested defers' && fixture.workload !== 'wide streams') continue;
    const counts = await fixture.collect();
    assert.deepEqual(counts, fixture.expected);
    const native = request;
    const { schema, document, root } = native;
    const compatible = shim.wrapSchema(schema);
    const editable = { schema: compatible, rootValue: root, document: shim.fromNativeDocument(document) };
    const owned = { schema: compatible, rootValue: root, document: shim.parse(fixture.source, noLocation) };

    async function drainNative(observed) {
      const result = await executeIncrementally(native);
      let count = 0;
      for await (const payload of result) {
        observed?.push(payload);
        count++;
      }
      return count;
    }
    async function drainShim(args, observed) {
      const result = await shim.experimentalExecuteIncrementally(args);
      assert('subsequentResults' in result);
      observed?.push(result.initialResult);
      let count = 1;
      for await (const payload of result.subsequentResults) {
        observed?.push(payload);
        count++;
      }
      return count;
    }
    const checks = [];
    for (const item of [drainNative, drainShim.bind(undefined, editable), drainShim.bind(undefined, owned)]) {
      const payloads = [];
      assert.equal(await item(payloads), counts.payloads);
      checks.push(JSON.stringify(payloads));
    }
    assert.equal(checks[1], checks[0], fixture.workload + ' editable payloads');
    assert.equal(checks[2], checks[0], fixture.workload + ' parser-owned payloads');
    yield { phase: 'shim-staged', workload: fixture.workload, cases: [
      { name: 'native drain', asynchronous: true, run: drainNative },
      { name: 'shim editable drain', asynchronous: true, run: () => drainShim(editable) },
      { name: 'shim parser-owned drain', asynchronous: true, run: () => drainShim(owned) },
    ] };
  }
}
