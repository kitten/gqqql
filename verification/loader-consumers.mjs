// @ref LLP 0001#packed-package-boundary
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const directory = mkdtempSync(join(tmpdir(), 'gqqql-loader-consumers-'));
try {
  symlinkSync(join(root, 'verification/node_modules'), join(directory, 'node_modules'));
  const exports = ['execution', 'runtime'].flatMap(name => {
    const manifest = JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8'));
    return Object.keys(manifest.exports).map(path => '@gqqql/' + name + (path === '.' ? '' : path.slice(1)));
  });
  for (const format of ['mts', 'cts']) {
    const other = format === 'mts' ? 'require' : 'import';
    const source = exports.map((specifier, i) => `import * as entry${i} from ${JSON.stringify(specifier)}; void entry${i};`).join('\n') + `
import { createLoader, lazy, orderResults, fieldFailure,
  type Arguments, type BatchResolver, type FieldFailure, type FieldResolver,
  type LazyValue, type LoaderHandle, type ObjectLoader, type PlainFieldResolver } from '@gqqql/execution';
import type { LazyValue as OtherLazy, FieldFailure as OtherFailure } from '@gqqql/execution' with { 'resolution-mode': '${other}' };
type Context = { offset: number };
type Row = { value: number };
type Args = { ids: string[] };
const source = createLoader({ batch: (keys: readonly string[], ctx: Context) => keys.map(() => ({ value: ctx.offset })) });
const handle: LoaderHandle<string, Context, Row> = source;
const token: LazyValue<string, Context, number> = handle.load('one', row => row.value);
const otherToken: OtherLazy<string, Context, number> = token;
const failure: OtherFailure = fieldFailure('failed');
const back: FieldFailure = failure;
const normalized = lazy(handle, 'one', row => row.value);
const rows = orderResults(['one'], [{ id: 'one' }], row => row.id);
const object: ObjectLoader<Context> = { loader: createLoader<unknown,Context,unknown>({ batch: keys => keys }), isKey: value => typeof value === 'string' };
const plain: PlainFieldResolver<Row,Args,Context,number> = (parent, args, ctx) => parent.value + args.ids.length + ctx.offset;
const rich: FieldResolver<Row,Args,Context,number> = (parent, args, ctx, field) => plain(parent, field.args, ctx);
const batch: BatchResolver<Context,Args,Row,number> = (field, parents, ctx) => parents.map(parent => rich(parent, field.args, ctx, field));
let argumentsShape: Arguments<Args> = { ids: [] };
void [otherToken, back, normalized, rows, object, batch, argumentsShape];
`;
    writeFileSync(join(directory, 'consumer.' + format), source);
  }
  writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    noEmit: true, strict: true, skipLibCheck: false, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext',
    types: ['node'], typeRoots: [join(root, 'node_modules/@types')],
  }, files: ['consumer.mts', 'consumer.cts'] }));
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', join(directory, 'tsconfig.json')], { cwd: root, stdio: 'pipe' });
  writeFileSync(join(directory, 'entries.mjs'), exports.map(specifier => `await import(${JSON.stringify(specifier)});`).join('\n'));
  writeFileSync(join(directory, 'entries.cjs'), exports.map(specifier => `require(${JSON.stringify(specifier)});`).join('\n'));
  for (const file of ['entries.mjs', 'entries.cjs']) execFileSync(process.execPath, [join(directory, file)], { stdio: 'pipe' });
  writeFileSync(join(directory, 'register.mjs'), "import { register } from 'node:module'; register('./boundary.mjs', import.meta.url);\n");
  writeFileSync(join(directory, 'boundary.mjs'), `export function resolve(specifier, context, next) {
    if (specifier.includes('schema-parser')) throw new Error('Runner loaded SDL parser: ' + specifier);
    return next(specifier, context);
  }\n`);
  writeFileSync(join(directory, 'runner.mjs'), `
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as esm from '@gqqql/execution';
import { Kind } from '@gqqql/ast';
import { schemaFromConfig } from '@gqqql/schema/internal';
import { parse } from '@gqqql/query-parser';
import { createRunner } from '@gqqql/runtime/runner';
import { createWebSocketRunner } from '@gqqql/runtime/websocket';
const require = createRequire(import.meta.url);
const cjs = require('@gqqql/execution');
require('@gqqql/runtime/runner'); require('@gqqql/runtime/websocket');
const field = (name,type) => ({kind:Kind.FieldDefinition,name,type:{kind:Kind.NamedType,name:type},arguments:[],directives:[],description:null});
const object = (name,fields) => ({kind:Kind.ObjectType,name,fields,interfaces:[],directives:[],extension:false,description:null});
const schema = schemaFromConfig({types:[object('Query',[field('value','Int'),field('other','Int'),field('node','Node')]),object('Node',[field('value','Int')])]});
for (const [producer, consumer] of [[esm,cjs],[cjs,esm]]) {
  let calls = 0;
  const handle = producer.createLoader({batch:keys => { calls++; return keys.map(() => ({value:4})); }});
  const request = { schema, document:parse('{ value other }'), plainResolvers:{
    'Query.value':() => handle.load('one',row => row.value),
    'Query.other':() => producer.lazy(handle,'one',row => row.value+1),
  }};
  const result = consumer.execute(request);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{data:{value:4,other:5}});
  assert.equal(calls,1);
  const failed = consumer.execute({schema,document:parse('{value}'),root:{value:producer.fieldFailure('cross-format failure')}});
  assert.equal(failed.errors[0].message,'cross-format failure');
  const selected = consumer.execute({schema, document:parse('{node{alias:value}}'), resolvers:{
    'Query.node':(_parent,_args,_context,info) => {
      const selection = producer.getSelection(info);
      assert.equal(selection,consumer.getSelection(info));
      assert.deepEqual(Array.from(selection, ([name, child]) => [name,child.names()]), [['value',[]]]);
      return {value:4};
    },
  }});
  assert.deepEqual(JSON.parse(JSON.stringify(selected)),{data:{node:{alias:4}}});
  const objectLoaders = {Node:{loader:handle,isKey:value => typeof value==='string'}};
  const objectResult=consumer.execute({schema,document:parse('{node{value}}'),root:{node:'one'},objectLoaders});
  assert.deepEqual(JSON.parse(JSON.stringify(objectResult)),{data:{node:{value:4}}});
  const runner=createRunner({schema,objectLoaders,root:{node:'one'}});
  const {createFetchHandler}=await import("@gqqql/runtime/fetch"); const response=await createFetchHandler(runner)(new Request('http://localhost/graphql?query='+encodeURIComponent('{node{value}}'),{headers:{'GraphQL-Require-Preflight':'1'}}));
  assert.deepEqual(await response.json(),{data:{node:{value:4}}});
  const ws=createWebSocketRunner({schema,objectLoaders,root:{node:'one'}});
  assert(ws);
}
`);
  execFileSync(process.execPath, ['--import', join(directory, 'register.mjs'), join(directory, 'runner.mjs')], { stdio: 'pipe' });
  assert(exports.length > 0);
  console.log(`Built loader consumers passed: ${exports.length} export paths, ESM/CJS imports, two strict NodeNext consumers, mixed-format lazy/failure/object loading and runner no-SDL boundary.`);
} catch (error) {
  if (error.stdout) process.stderr.write(error.stdout);
  if (error.stderr) process.stderr.write(error.stderr);
  throw error;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
