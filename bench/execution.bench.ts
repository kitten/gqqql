import { execute, lazy, type BatchResolver, type FieldResolver } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { serialize } from '@gqqql/response';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { createRequire } from 'node:module';
import * as graphql16 from 'graphql16';
import { bench, describe, expect } from 'vitest';
import { executionWorkloads, lazySize, type ExecutionWorkload } from './execution-workloads.js';
import { matrixOptions, preflight, type Run } from './execution-preflight.js';

// Load both from the same module system so JIT and the schema share GraphQL types.
const require = createRequire(import.meta.url);
const graphql: typeof import('graphql') = require('graphql');
const { compileQuery, isCompiledQuery }: typeof import('graphql-jit') = require('graphql-jit');

function native(
  workload: ExecutionWorkload, asyncMode: boolean, batch: boolean,
  onLoad?: (ids: readonly number[]) => void,
): () => ReturnType<typeof execute> {
  const schema = schemaFromSDL(parseSchema(workload.sdl));
  const document = parse(workload.query);
  const resolvers: Record<string, FieldResolver> = {};
  const batchResolvers: Record<string, BatchResolver> = {};
  for (const [coordinate, read] of Object.entries(workload.resolvers)) {
    if (batch) {
      batchResolvers[coordinate] = asyncMode
        ? async ({ args }, parents) => parents.map(parent => read(parent, args))
        : ({ args }, parents) => parents.map(parent => read(parent, args));
    } else {
      resolvers[coordinate] = asyncMode ? async (parent, args) => read(parent, args) : read;
    }
  }
  if (workload.lazyField) {
    const read = (ids: readonly number[]) => ids.map(id => id * 2 + 1);
    const load = onLoad ? (ids: readonly number[]) => { onLoad(ids); return read(ids); } : read;
    const loader = asyncMode ? async (ids: readonly number[]) => load(ids) : load;
    const resolve = (parent: unknown) => lazy(loader, (parent as { id: number }).id);
    if (batch) batchResolvers[workload.lazyField] = (_field, parents) => parents.map(resolve);
    else resolvers[workload.lazyField] = resolve;
  }
  const request = { schema, document, root: workload.root, variables: workload.variables, resolvers, batchResolvers };
  return () => execute(request);
}

function baseline<Schema extends { getTypeMap(): unknown }>(
  api: { buildSchema(sdl: string): Schema },
  workload: ExecutionWorkload,
  asyncMode: boolean,
): Schema {
  const schema = api.buildSchema(workload.sdl);
  const types = schema.getTypeMap() as Record<string, {
    getFields(): Record<string, { resolve?: FieldResolver }>;
  }>;
  for (const [coordinate, read] of Object.entries(workload.resolvers)) {
    const [type, field] = coordinate.split('.');
    types[type].getFields()[field].resolve = asyncMode ? async (parent, args) => read(parent, args) : read;
  }
  return schema;
}

for (const workload of executionWorkloads) {
  const cases: { name: string; run: () => void | Promise<void> }[] = [];
  for (const asyncMode of [false, true]) {
    const mode = asyncMode ? 'async' : 'sync';
    const variants: { name: string; run: Run }[] = [];
    for (const batch of [false, true]) {
      const name = 'gqqql ' + mode + (batch ? ' batch' : ' per-object');
      const run = native(workload, asyncMode, batch);
      const expectedJson = JSON.stringify({ data: workload.expected });
      if (workload.lazyField) {
        const calls: (readonly number[])[] = [];
        const trace = native(workload, asyncMode, batch, ids => calls.push(ids));
        expect(serialize(await trace()), workload.name + ' / ' + name).toBe(expectedJson);
        expect(calls, workload.name + ' / ' + name + ' loader keys').toEqual([
          Array.from({ length: lazySize }, (_, id) => id),
        ]);
      } else {
        expect(serialize(await run()), workload.name + ' / ' + name).toBe(expectedJson);
      }
      variants.push({ name, run });
    }
    if (!workload.lazyField) {
      const schema = baseline(graphql, workload, asyncMode);
      const schema16 = baseline(graphql16, workload, asyncMode);
      const document = graphql.parse(workload.query, { noLocation: true });
      const document16 = graphql16.parse(workload.query, { noLocation: true });
      const inputs = { rootValue: workload.root, variableValues: workload.variables };
      const jit = compileQuery(schema, document);
      if (!isCompiledQuery(jit)) {
        const messages = jit.errors?.map(error => error.message).join(', ');
        throw new Error('graphql-jit could not compile ' + workload.name + ': ' + messages);
      }
      variants.push(
        { name: 'graphql-js 17 ' + mode + ' per-object', run: () => graphql.execute({ schema, document, ...inputs }) },
        { name: 'graphql-js 16 ' + mode + ' per-object', run: () => graphql16.execute({ schema: schema16, document: document16, ...inputs }) },
        { name: 'graphql-jit ' + mode + ' per-object', run: () => jit.query(workload.root, undefined, workload.variables) },
      );
    }
    for (const { name, run } of variants) {
      await preflight(workload.name + ' / ' + name, run, { data: workload.expected }, asyncMode);
      cases.push({ name, run: asyncMode ? async () => { await run(); } : () => { run(); } });
    }
  }
  describe('execute ' + workload.name, () => {
    for (const { name, run } of cases) bench(name, run, matrixOptions);
  });
}
