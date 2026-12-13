// @ref LLP 0013#builder-comparisons
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {cpus,platform,release} from 'node:os';
import {createBuilder} from '../packages/builder/dist/index.js';
import {execute,fieldFailure} from '../packages/execution/dist/index.js';
import {parse} from '../packages/query-parser/dist/index.js';
import {parseSchema} from '../packages/schema-parser/dist/index.js';
import {resolveFeatures} from '../packages/ast/dist/index.js';
import {schemaFromSDL,profileSchemaFromSDL,printSchema} from '../packages/schema/dist/internal.js';
import {createRunner} from '../packages/runtime/dist/runner.js';
import DataLoader from 'dataloader';
import {buildSchema,execute as stockExecute,parse as stockParse} from 'graphql';
const args=process.argv.slice(2),option=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const samples=Number(option('--samples','9')),duration=Number(option('--duration','150'));
if(!Number.isInteger(samples)||samples<3||!Number.isFinite(duration)||duration<1)throw Error('Invalid sampling settings');
const quantile=(a,p)=>[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*p))];
const rows=[];
const ordered=items=>args.includes('--reverse')?[...items].reverse():items;
const thenable=v=>v&&typeof v.then==='function';
const sdl='type Query { nodes: [Node!]! } type Node { id: ID!, value: Int!, child: Node }';
const root={nodes:Array.from({length:1000},(_,i)=>({id:String(i),value:i,child:null}))};
const plain={ 'Query.nodes':p=>p.nodes,'Node.id':p=>p.id,'Node.value':p=>p.value,'Node.child':p=>p.child };
const rich=Object.fromEntries(Object.entries(plain).map(([k,fn])=>[k,function(p,a,c,f){assert(f.name);return fn(p,a,c)}]));
function build(mode='default'){
 const t=createBuilder(),Node=t.objectRef()('Node'),Query=t.objectRef()('Query');
 const opts=(type,coord)=>({type,...(mode==='default'?{}:{resolve:(mode==='plain'?plain:rich)[coord]})});
 const N=t.object(Node,{fields:f=>({id:f.field(opts(t.nonNull(t.id),'Node.id')),value:f.field(opts(t.nonNull(t.int),'Node.value')),child:f.field(opts(Node,'Node.child'))})});
 const Q=t.object(Query,{fields:f=>({nodes:f.field(opts(t.nonNull([t.nonNull(Node)]),'Query.nodes'))})});
 return t.schema({query:Q,types:[N],root});
}
function fromSDL(mode='default',bound=false){
 return {schema:bound?profileSchemaFromSDL(parseSchema(sdl),resolveFeatures()):schemaFromSDL(parseSchema(sdl)),root,...(mode==='plain'?{plainResolvers:plain}:mode==='rich'?{resolvers:rich}:{})};
}
const doc=parse('{nodes{id value child{id}}}'),expected={data:{nodes:root.nodes.map(x=>({id:x.id,value:x.value,child:null}))}};
function normalize(value){return JSON.parse(JSON.stringify(value));}
async function measure(name,run,check){
 for(let i=0;i<100;i++)check(await run());
 global.gc?.();const heap=process.memoryUsage().heapUsed,timings=[];let cpu=0,ops=0,last;
 for(let sample=0;sample<samples;sample++){
  const start=performance.now(),startCPU=process.cpuUsage();let count=0;
  if(run.constructor.name==='AsyncFunction'){
   do{last=await run();count++}while(performance.now()-start<duration);
  }else{
   do{for(let i=0;i<32;i++)last=run();count+=32}while(performance.now()-start<duration);
  }
  timings.push((performance.now()-start)*1e6/count);const c=process.cpuUsage(startCPU);cpu+=c.user+c.system;ops+=count;
 }
 check(last);global.gc?.();
 rows.push({name,medianNs:quantile(timings,.5),p75Ns:quantile(timings,.75),p99SampleNs:quantile(timings,.99),sampleNs:timings,operations:ops,cpuUsPerOperation:cpu/ops,retainedDeltaBytes:process.memoryUsage().heapUsed-heap});
}
const coldArm=option('--cold-arm',null);
if(coldArm){
 const start=performance.now();
 const bundle=coldArm.startsWith('builder')?build():fromSDL('default',coldArm.includes('bound'));
 const value=coldArm.endsWith('runner')?createRunner({...bundle,validateSchema:true}):bundle;
 const ns=(performance.now()-start)*1e6;
 assert(coldArm.endsWith('runner')?typeof value==='function':!!value.schema);
 console.log(JSON.stringify({ns}));process.exit(0);
}
for(const arm of ordered(['builder-schema','sdl-schema','sdl-bound-schema','builder-runner','sdl-runner','sdl-bound-runner'])){
 const sampleNs=[];
 for(let i=0;i<samples;i++){
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--cold-arm',arm],{encoding:'utf8'});
  if(child.status!==0)throw Error(child.stderr||child.stdout);
  sampleNs.push(JSON.parse(child.stdout).ns);
 }
 rows.push({name:'cold-first/'+arm,medianNs:quantile(sampleNs,.5),p75Ns:quantile(sampleNs,.75),p99SampleNs:quantile(sampleNs,.99),sampleNs,freshProcess:true,includesModuleLoading:false});
}
const built=build(),twin=fromSDL();assert.equal(printSchema(built.schema),printSchema(twin.schema));
for(const [name,run,check] of ordered([
 ['startup/builder-schema',()=>build(),b=>assert.equal(printSchema(b.schema),printSchema(twin.schema))],
 ['startup/sdl-schema',()=>fromSDL(),b=>assert.equal(printSchema(b.schema),printSchema(twin.schema))],
 ['startup/sdl-bound-schema',()=>fromSDL('default',true),b=>assert.equal(printSchema(b.schema),printSchema(twin.schema))],
 ['startup/builder-runner',()=>createRunner({...build(),validateSchema:true}),v=>assert.equal(typeof v,'function')],
 ['startup/sdl-runner',()=>createRunner({...fromSDL(),validateSchema:true}),v=>assert.equal(typeof v,'function')],
 ['startup/sdl-bound-runner',()=>createRunner({...fromSDL('default',true),validateSchema:true}),v=>assert.equal(typeof v,'function')],
]))await measure(name,run,check);
for(const [name,bundle]of ordered([['builder',built],['sdl',twin]]))
 await measure('printing/'+name,()=>printSchema(bundle.schema),v=>assert.equal(v,printSchema(twin.schema)));
for(const mode of ['default','plain','rich']){
 const b=build(mode),s=fromSDL(mode);
 if(mode==='default')assert(!b.plainResolvers&&!b.resolvers);
 else for(const [coord,fn] of Object.entries(mode==='plain'?plain:rich))assert.equal(b[mode==='plain'?'plainResolvers':'resolvers'][coord],fn);
 for(const [name,bundle] of ordered([['builder',b],['sdl',s]])){
  const request={...bundle,document:doc};assert(!thenable(execute(request)));
  await measure('execution/'+mode+'/'+name,()=>execute(request),v=>assert.deepEqual(normalize(v),expected));
 }
}
const waveSDL='type Query { nodes: [Node!]! } type Node { id: Int!, value: Int!, child: Node }';
const source='{nodes{id value child{id value child{id value}}}}',waveDoc=parse(source);
const nodes=Array.from({length:64},(_,i)=>({id:i%8,child:{id:i%8+8,child:{id:i%8}}}));
const waveExpected={data:{nodes:nodes.map(n=>({id:n.id,value:n.id*2,child:{id:n.child.id,value:n.child.id*2,child:{id:n.child.child.id,value:n.child.child.id*2}}}))}};
for(const async of [false,true]){
 const t=createBuilder(),calls=[];
 const loader=t.loader({batch:(keys,ctx)=>{ctx.push([...keys]);const rows=keys.map(id=>({id,value:id*2}));return async?Promise.resolve(rows):rows}});
 const Node=t.objectRef()('Node'),Query=t.objectRef()('Query');
 const N=t.object(Node,{fields:f=>({id:f.int({nonNull:true}),value:f.int({nonNull:true,resolve:p=>loader.load(p.id,row=>row.value)}),child:f.field({type:Node})})});
 const Q=t.object(Query,{fields:f=>({nodes:f.field({type:t.nonNull([t.nonNull(Node)])})})});
 const request={...t.schema({query:Q,types:[N],root:{nodes}}),document:waveDoc,context:calls};
 const first=execute(request);assert.equal(!!thenable(first),async);assert.deepEqual(normalize(await first),waveExpected);
 assert.deepEqual(calls,[Array.from({length:8},(_,i)=>i),Array.from({length:8},(_,i)=>i+8)]);
 const run=async?async()=>{calls.length=0;return execute(request)}:()=>{calls.length=0;return execute(request)};
 await measure('waves/builder-'+(async?'async':'sync'),run,v=>assert.deepEqual(normalize(v),waveExpected));
 Object.assign(rows.at(-1),{callsPerWave:[1,1,0],uniqueMisses:16,destinations:192,crossWaveHits:64,projection:true,sync:!async});
}
// @ref LLP 0019#verification-and-acceptance
async function loaderEdgePreflights(){
 const t=createBuilder();let value=1,calls=0;
 const loader=t.loader({batch:keys=>{calls++;return keys.map(()=>value)}});
 const Q=t.objectRef()('Query'),M=t.objectRef()('Mutation');
 const query=t.object(Q,{fields:f=>({good:f.int({resolve:()=>loader.load('key')}),bad:f.int({resolve:()=>loader.load('key',()=>{throw Error('projection failed')})}),failure:f.int({resolve:()=>fieldFailure(Error('row failed'))})})});
 const mutation=t.mutationType(M,{fields:f=>({read:f.int({resolve:()=>loader.load('key')}),write:f.int({resolve:()=>{value++;return loader.load('key')}})})});
 const bundle=t.schema({query,mutation,types:[]});
 const projected=await execute({...bundle,document:parse('{good bad failure}')});
 assert.deepEqual(normalize(projected.data),{good:1,bad:null,failure:null});assert.equal(projected.errors.length,2);assert.equal(calls,1);
 calls=0;assert.deepEqual(normalize(await execute({...bundle,document:parse('mutation{a:read write b:read}')})),{data:{a:1,write:2,b:2}});assert.equal(calls,3);
 let release;const pending=t.loader({batch:()=>new Promise(resolve=>{release=resolve})});
 const pendingQuery=t.object(Q,{fields:f=>({value:f.int({resolve:()=>pending.load('key')})})});
 const controller=new AbortController();const result=execute({...t.schema({query:pendingQuery,types:[]}),document:parse('{value}'),signal:controller.signal});
 assert(thenable(result));controller.abort();assert((await result).errors.length);release([1]);await Promise.resolve();
}
await loaderEdgePreflights();
const stockSchema=buildSchema(waveSDL),stockDoc=stockParse(source);let stockCalls;
async function stockRun(){stockCalls=[];const l=new DataLoader(keys=>{stockCalls.push([...keys]);return Promise.resolve(keys.map(id=>({id,value:id*2})))});return stockExecute({schema:stockSchema,document:stockDoc,rootValue:{nodes},contextValue:l,fieldResolver:(p,a,c,f)=>f.fieldName==='value'?c.load(p.id).then(v=>v.value):p[f.fieldName]})}
assert.deepEqual(normalize(await stockRun()),waveExpected);assert.equal(stockCalls.length,1);
await measure('waves/graphql-js+dataloader',stockRun,v=>assert.deepEqual(normalize(v),waveExpected));Object.assign(rows.at(-1),{batchCalls:1,uniqueMisses:16});
const report={node:process.version,cpu:cpus()[0]?.model,os:`${platform()} ${release()}`,samples,durationMs:duration,preflights:['projection-failure','field-failure','serial-root-invalidation','cancellation'],rows};
const out=JSON.stringify(report,null,2)+'\n';const dest=option('--output',null);if(dest)writeFileSync(dest,out);else console.log(out);
