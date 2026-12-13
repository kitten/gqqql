// @ref LLP 0019#builder-composition-and-native-bundle
import {expect,it} from 'vitest';
import {execute} from '@gqqql/execution';
import {parse} from '@gqqql/query-parser';
import {createBuilder,type InterfaceFieldBuilder} from '../index';

it('preserves an explicitly supplied null root',()=>{
 const t=createBuilder();const Q=t.objectRef<null>()('Query');
 const query=t.object(Q,{fields:f=>({value:f.string({resolve:root=>root===null?'null root':'wrong root'})})});
 const bundle=t.schema({query,types:[],root:null});
 expect(bundle.root).toBeNull();
 expect(execute({...bundle,document:parse('{value}')})).toEqual({data:{value:'null root'}});
});

it('rejects cross-builder OneOf profile mismatches',()=>{
 const a=createBuilder({features:{oneOf:true}}),b=createBuilder({features:{oneOf:false}});
 const Q=a.objectRef<{}>()('Query');const query=a.object(Q,{fields:f=>({value:f.int({resolve:()=>1})})});
 expect(()=>b.schema({query,types:[]})).toThrow('feature profiles');
 expect(()=>b.object(query,{fields:f=>({other:f.int({resolve:()=>2})})})).toThrow('feature profiles');
});

it('rejects declaration and subscription fields at untyped object boundaries',()=>{
 const t=createBuilder();const unsafe=t as any;let field:any;
 const I=t.interfaceRef<{value?:string|null}>()('Node');
 unsafe.interface(I,{fields:(f:InterfaceFieldBuilder)=>({value:field=f.string()})});
 const Q=t.objectRef<{}>()('Query');
 const query=unsafe.object(Q,{fields:()=>({value:field})});
 expect(()=>unsafe.schema({query,types:[]})).toThrow('field mode');
 const S=t.objectRef<{}>()('Subscription');
 t.subscription(S,{fields:f=>({value:field=f.subscription({type:t.string,subscribe:async function*(){yield 'event'},resolve:event=>event})})});
 const query2=unsafe.object(Q,{fields:()=>({value:field})});
 expect(()=>unsafe.schema({query:query2,types:[]})).toThrow('field mode');
});

it('rejects hoisted incremental fields at an untyped ordinary-profile boundary',()=>{
 const enabled=createBuilder({features:{incrementalDelivery:true}});
 const ordinary=createBuilder();let field:any;
 enabled.object(enabled.objectRef<{}>()('Enabled'),{fields:f=>({
  values:field=f.field({type:[enabled.int],resolve:async function*(){yield 1}}),
 })});
 const unsafe=ordinary as any;
 const query=unsafe.object(ordinary.objectRef<{}>()('Query'),{fields:()=>({values:field})});
 expect(()=>unsafe.schema({query,types:[]})).toThrow('field feature profiles');
});
