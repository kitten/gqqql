import { execute, lazy, type BatchResolver, type FieldResolver } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
import { schemaFromSDL } from '@gqqql/schema';
import { parseSchema } from '@gqqql/schema-parser';
import { createRequire } from 'node:module';
import * as graphql16 from 'graphql16';
import type { ExecutionWorkload } from './execution-workloads.js';

// NOTE(@kitten): Load graphql and graphql-jit through the same module loader.
const require = createRequire(import.meta.url);
const graphql: typeof import('graphql') = require('graphql');
const { compileQuery, isCompiledQuery }: typeof import('graphql-jit') = require('graphql-jit');

export function prepareNative(workload: ExecutionWorkload) {
  const schema = schemaFromSDL(parseSchema(workload.sdl));
  const document = parse(workload.query);
  return (
    asyncMode: boolean, batch: boolean,
    onLoad?: (ids: readonly number[]) => void,
  ): () => ReturnType<typeof execute> => {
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
  };
}

export function native(
  workload: ExecutionWorkload, asyncMode: boolean, batch: boolean,
  onLoad?: (ids: readonly number[]) => void,
): () => ReturnType<typeof execute> {
  return prepareNative(workload)(asyncMode, batch, onLoad);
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

export function referenceVariants(workload: ExecutionWorkload, asyncMode: boolean) {
  const mode = asyncMode ? 'async' : 'sync';
  if (workload.lazyField) return [];
  const schema = baseline(graphql, workload, asyncMode);
  const schema16 = baseline(graphql16, workload, asyncMode);
  const document = graphql.parse(workload.query, { noLocation: true });
  const document16 = graphql16.parse(workload.query, { noLocation: true });
  const inputs = { rootValue: workload.root, variableValues: workload.variables };
  function compile() {
    const jit = compileQuery(schema, document);
    if (!isCompiledQuery(jit)) {
      const messages = jit.errors?.map(error => error.message).join(', ');
      throw new Error('graphql-jit could not compile ' + workload.name + ': ' + messages);
    }
    return jit;
  }
  const jit = compile();
  return [
    { name: 'graphql-js 17 ' + mode + ' per-object', run: () => graphql.execute({ schema, document, ...inputs }) },
    { name: 'graphql-js 16 ' + mode + ' per-object', run: () => graphql16.execute({ schema: schema16, document: document16, ...inputs }) },
    { name: 'graphql-jit ' + mode + ' per-object', run: () => jit.query(workload.root, undefined, workload.variables) },
    ...(asyncMode ? [] : [{
      name: 'graphql-jit ' + mode + ' compile + execute',
      run: () => compile().query(workload.root, undefined, workload.variables),
    }]),
  ];
}
