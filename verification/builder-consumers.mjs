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
const directory = mkdtempSync(join(tmpdir(), 'gqqql-builder-consumers-'));
const manifest = JSON.parse(readFileSync(join(root, 'packages/builder/package.json'), 'utf8'));
const exports = Object.keys(manifest.exports).map(path => '@gqqql/builder' + (path === '.' ? '' : path.slice(1)));
try {
  symlinkSync(join(root, 'verification/node_modules'), join(directory, 'node_modules'));
  for (const mode of ['mts', 'cts']) {
    const other = mode === 'mts' ? 'require' : 'import';
    writeFileSync(join(directory, 'consumer.' + mode), `
import { createBuilder, type BuilderBundle, type Definition } from '@gqqql/builder';
import { saveSDL } from '@gqqql/builder/dev';
import type { ObjectRef as OtherObjectRef, BuilderBundle as OtherBundle, Builder as OtherBuilder, Definition as OtherDefinition } from '@gqqql/builder' with { 'resolution-mode': '${other}' };
import { createRunner } from '@gqqql/runtime/runner';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
type Context = { value: string };
const t = createBuilder<Context>();
const otherBuilder: OtherBuilder<Context> = t; void otherBuilder;
const Query = t.objectRef<{ hello: string }>()('Query');
const query = t.queryType(Query, { fields: f => ({ hello: f.string({ nonNull: true }) }) });
type OppositeDefinition<D> = D extends Definition<infer R, infer U, infer F, infer M> ? OtherDefinition<R, U, F, M> : never;
const oppositeDefinition: OppositeDefinition<typeof query> = query;
const roundTripDefinition: typeof query = oppositeDefinition; void roundTripDefinition;
const oppositeRef: OtherObjectRef<'Query', { hello: string }> = Query; void oppositeRef;
const bundle: BuilderBundle<Context> = t.schema({ query, types: [], root: { hello: 'ok' } });
const oppositeBundle: OtherBundle<Context> = bundle; saveSDL(oppositeBundle,{path:'x',write:()=>{}});
import { createFetchHandler } from '@gqqql/runtime/fetch';
import { createNodeHandler } from '@gqqql/runtime/node';
import type { RequestListener } from 'node:http';
import type { OperationBody, OperationResult, Runner } from '@gqqql/runtime/runner';
const prepared = createRunner<Context, string>({ ...bundle, createContext: ({ metadata }) => ({ value: metadata }), validateSchema: true });
declare const required: Runner<{viewer:string}>;
// @ts-expect-error
const widened: Runner<unknown> = required;
// @ts-expect-error
createFetchHandler<{viewer?:string}>(required);
// @ts-expect-error
createNodeHandler<{viewer?:string}>(required);
declare const body: OperationBody | readonly OperationBody[];
const result: Promise<OperationResult | OperationResult[]> = prepared.run(body, { metadata: 'ok' });
const fetchHandler = createFetchHandler(prepared);
fetchHandler(new Request('https://localhost'), 'ok');
const nodeHandler = createNodeHandler(prepared);
const listener: RequestListener = (req,res) => nodeHandler(req,res,'ok');
// @ts-expect-error
const missing: RequestListener = nodeHandler;
// @ts-expect-error
prepared.run(body);
// @ts-expect-error
prepared.run(body, { signal: new AbortController().signal });
// @ts-expect-error
prepared.run(body, { metadata: 'ok', context: {value:'override'} });
// @ts-expect-error
fetchHandler(new Request('https://localhost'));
// @ts-expect-error
createNodeHandler(fetchHandler);
// @ts-expect-error
createFetchHandler(prepared, {createContext: () => ({value:'override'})});
// @ts-expect-error
prepared(new Request('https://localhost'));
const optional = createRunner<Context,string|undefined>({...bundle, createContext:()=>({value:'ok'})});
optional.run(body);
optional.run(body,{signal:new AbortController().signal});
const bare: RequestListener = createNodeHandler(optional);
createFetchHandler(optional)(new Request('https://localhost'));
execute({ ...bundle, document: parse('{hello}'), context: { value: 'ok' } });
saveSDL(bundle, { path: 'schema.graphql', write: (path, sdl) => { const both: string = path + sdl; void both; } });
`);
  }
  writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    noEmit: true, strict: true, skipLibCheck: false, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext',
    types: ['node'], typeRoots: [join(root, 'node_modules/@types')],
  }, files: ['consumer.mts', 'consumer.cts'] }));
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', join(directory, 'tsconfig.json')], { stdio: 'pipe' });
  writeFileSync(join(directory, 'entries.mjs'), exports.map(path => `await import(${JSON.stringify(path)});`).join('\n'));
  writeFileSync(join(directory, 'entries.cjs'), exports.map(path => `require(${JSON.stringify(path)});`).join('\n'));
  for (const file of ['entries.mjs', 'entries.cjs']) execFileSync(process.execPath, [join(directory, file)], { stdio: 'pipe' });
  writeFileSync(join(directory, 'boundary.mjs'), `
export async function resolve(specifier, context, next) {
  if (specifier.includes('schema-parser')) throw new Error('SDL parser loaded: '+specifier);
  const result=await next(specifier,context);
  if (process.env.BUILDER_ROOT_ONLY==='1' && result.url.includes('/builder/dist/dev.')) throw new Error('Root loaded dev entry');
  return result;
}`);
  writeFileSync(join(directory, 'register.mjs'), `
import { register, createRequire } from 'node:module';
register('./boundary.mjs', import.meta.url);
const require=createRequire(import.meta.url), Module=require('node:module'), prior=Module._resolveFilename;
Module._resolveFilename=function(specifier,...args) {
  if(specifier.includes('schema-parser')) throw new Error('SDL parser loaded: '+specifier);
  const result=prior.call(this,specifier,...args);
  if(process.env.BUILDER_ROOT_ONLY==='1' && result.includes('/builder/dist/dev.')) throw new Error('Root loaded dev entry');
  return result;
};`);
  writeFileSync(join(directory, 'runner.mjs'), `
import assert from 'node:assert/strict';
import { createRunner } from '@gqqql/runtime/runner';
import { createWebSocketRunner } from '@gqqql/runtime/websocket';
assert.equal(typeof createRunner,'function'); assert.equal(typeof createWebSocketRunner,'function');
`);
  writeFileSync(join(directory, 'runner.cjs'), `const assert=require('node:assert/strict'), {createRunner}=require('@gqqql/runtime/runner'), {createWebSocketRunner}=require('@gqqql/runtime/websocket'); assert.equal(typeof createRunner,'function'); assert.equal(typeof createWebSocketRunner,'function');`);
  const usage = `
const t = api.createBuilder();
const Query = t.objectRef()('Query');
const query = t.queryType(Query, {fields:f=>({hello:f.string({nonNull:true,resolve:()=> 'ok'})})});
const bundle=t.schema({query,types:[]});
const runner=createRunner({...bundle,validateSchema:true});
const {createFetchHandler}=await import("@gqqql/runtime/fetch"); const response=await createFetchHandler(runner)(new Request('http://localhost/graphql?query='+encodeURIComponent('{hello}'),{headers:{'GraphQL-Require-Preflight':'1'}}));
assert.deepEqual(await response.json(),{data:{hello:'ok'}});
assert(createWebSocketRunner(bundle));
const {createNodeHandler}=await import('@gqqql/runtime/node');
assert.equal(typeof createNodeHandler(runner),'function');
`;
  writeFileSync(join(directory, 'builder.mjs'), `import assert from 'node:assert/strict'; import * as api from '@gqqql/builder'; import {createRunner} from '@gqqql/runtime/runner'; import {createWebSocketRunner} from '@gqqql/runtime/websocket'; ${usage}`);
  writeFileSync(join(directory, 'builder.cjs'), `const assert=require('node:assert/strict'), api=require('@gqqql/builder'), {createRunner}=require('@gqqql/runtime/runner'), {createWebSocketRunner}=require('@gqqql/runtime/websocket'); (async()=>{${usage}})().catch(error=>{console.error(error);process.exitCode=1;});`);
  for (const file of ['runner.mjs', 'runner.cjs', 'builder.mjs', 'builder.cjs']) execFileSync(process.execPath, ['--import', join(directory, 'register.mjs'), join(directory, file)], { stdio: 'pipe', env: { ...process.env, BUILDER_ROOT_ONLY: '1' } });
  writeFileSync(join(directory, 'dev.mjs'), `
import assert from 'node:assert/strict';
import * as esm from '@gqqql/builder';
import { createRequire } from 'node:module';
import { createBuilder } from '@gqqql/builder';
import { saveSDL } from '@gqqql/builder/dev';
import { execute } from '@gqqql/execution';
import { parse } from '@gqqql/query-parser';
const require=createRequire(import.meta.url), cjs=require('@gqqql/builder'), cdev=require('@gqqql/builder/dev');
for(const [a,b] of [[esm,cjs],[cjs,esm]]) {
 const first=a.createBuilder(), second=b.createBuilder();
 const ref=first.objectRef()('Query'), Node=first.objectRef()('Node');
 const nested=first.nonNull([first.nonNull([first.nonNull(Node)])]);
 const row={id:'1'};
 const base=first.objectType(Node,{description:'Base node',fields:f=>({id:f.field({type:first.nonNull(first.id)})})});
 const node=second.objectType(base,{description:'Recall node',fields:f=>({label:f.string({resolve:()=> 'mixed'})})});
 const definition=second.queryType(ref,{fields:f=>({
  hello:f.string({resolve:()=> 'cross'}),
  node:f.field({type:Node,resolve:()=>row}),
  nested:f.field({type:nested,resolve:()=>[[row]]}),
 })});
 const mixed=first.schema({query:definition,types:[base,base,node]});
 assert.deepEqual(JSON.parse(JSON.stringify(execute({...mixed,document:parse('{hello node{id label} nested{id label}}')}))),
  {data:{hello:'cross',node:{id:'1',label:'mixed'},nested:[[{id:'1',label:'mixed'}]]}});
 let text; cdev.saveSDL(mixed,{path:'mixed.graphql',write:(_path,sdl)=>{text=sdl;}});
 assert(text.includes('hello: String')); assert(text.includes('nested: [[Node!]!]!'));
 assert(text.includes('Base node')); assert(!text.includes('Recall node'));
 const copiedType={...first.nonNull(first.int),type:second.string};
 assert.throws(()=>second.arg({type:copiedType}),/original builder type expression/);
 assert.throws(()=>second.nonNull([copiedType]),/original builder type expression/);
 assert.throws(()=>second.objectType({...Node,name:'RenamedNode'},{fields:f=>({id:f.id()})}),/builder ref/);
 assert.throws(()=>second.objectType(Object.create(Node),{fields:f=>({id:f.id()})}),/builder ref/);
 assert.throws(()=>second.schema({query:{...definition},types:[base,node]}),/original builder definition/);
 let finished;
 second.objectType(second.objectRef()('FieldProbe'),{fields:f=>({value:finished=f.int({resolve:()=>1})})});
 const copiedField={...finished,type:first.string};
 assert.throws(()=>first.queryType(ref,{fields:()=>({value:copiedField})}),/original output field/);
 const copiedArg={...first.arg({type:first.int}),type:second.string};
 assert.throws(()=>second.queryType(ref,{fields:f=>({value:f.int({args:{n:copiedArg}})})}),/original input field/);

}
const t=createBuilder(), Query=t.objectRef()('Query');
const bundle=t.schema({query:t.objectType(Query,{fields:f=>({hello:f.string({resolve:()=> 'ok'})})}),types:[]});
let saved; await saveSDL(bundle,{path:'schema.graphql',write:(path,sdl)=>{saved={path,sdl};}});
assert.equal(saved.path,'schema.graphql'); assert(saved.sdl.includes('hello: String'));
`);
  execFileSync(process.execPath, ['--import', join(directory, 'register.mjs'), join(directory, 'dev.mjs')], { stdio: 'pipe' });
  assert.equal(exports.length, 2);
  console.log('Built builder consumers passed: 2 export paths, ESM/CJS imports, 2 strict NodeNext consumers, SDL saving, ESM/CJS builder+runner and runner-alone no-SDL boundaries.');
} catch (error) {
  if (error.stdout) process.stderr.write(error.stdout);
  if (error.stderr) process.stderr.write(error.stderr);
  throw error;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
