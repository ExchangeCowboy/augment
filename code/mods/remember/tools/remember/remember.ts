import {selectActionFields} from '../../../../app/action-fields.ts';
import type { Tools } from '../../../../app/tools.ts';
import type { Arguments,ToolResult } from '../../../../app/types.ts';
import { RememberStore } from '../../store.ts';
import { maintain } from './maintenance.ts';
export async function execute(tools:Tools,args:Arguments):Promise<ToolResult>{
args=selectActionFields('remember',args); if(!tools.enabled('remember'))throw Error('Remember disabled.');
 if(['read','write','note','notes','workspace','checkpoint'].includes(String(args.action)))return {ok:true,data:maintain(tools,args)};
 tools.checkAccess(tools.root+'/memory/mainmemory.db',args.action==='correct'||args.action==='forget');
 const store=new RememberStore(tools.root),mode=tools.toolConfig('remember').token_mode;
 if(mode!=='economy'&&mode!=='unlimited')throw Error('remember token_mode must be economy or unlimited.');
 const action=args.action;let data:unknown;
 const keys=action==='search'?['action','query']:action==='more'?['action','reference']:action==='all'?['action','reference','cursor']:action==='correct'?['action','reference','reverse']:action==='forget'?['action','reference','scope','receipt']:[];
 if(Object.keys(args).some(key=>!keys.includes(key)))throw Error('Unexpected remember argument; owner scope/current message are harness-owned.');
 for(const [key,value]of Object.entries(args))if(typeof value!=='string')throw Error(`${key} must be a string.`);
 const text=(key:string)=>{const v=args[key];if(typeof v!=='string'||!v.trim())throw Error(`${key} is required.`);return v;};
 if(action==='search')data=store.search(text('query'),mode==='economy'?5:25);
 else if(action==='more')data=store.more(text('reference'),mode==='economy'?4500:24000);
 else if(action==='all')data=store.page(text('reference'),typeof args.cursor==='string'?args.cursor:undefined,mode==='economy'?10000:32000);
 else if(action==='correct'||action==='forget'){
 const current=tools.currentOwnerMessage;
 if(!current)throw Error('No durably recorded current owner message; maintenance denied.');
 const owner=store.source(current);const target=text('reference');
 if(action==='correct'){
 if(!/\b(correct|correction|actually|wrong|instead|reverse|retract|not true)\b/i.test(owner.content))throw Error('Current owner message must explicitly correct or reverse a claim.');
 data=store.correct(target,current,typeof args.reverse==='string'?args.reverse:undefined);
 }else{
 if(!/\b(forget|delete|erase)\b/i.test(owner.content)||!owner.content.includes(target))throw Error('Current owner must explicitly request deletion and name the exact reference.');
 if(args.scope!=='source'&&args.scope!=='session')throw Error('Specify exact scope source or session.');
 data=typeof args.receipt==='string'?store.forget(args.scope,target,args.receipt):store.preview(args.scope,target);
 }
 }else throw Error('Unknown remember action.');
 // Whole response conservative estimate, not a tokenizer count. Never cut warnings/provenance.
 const result={ok:true,data,budget:{unit:'conservative UTF-8 byte estimate / 3, not measured tokens',estimatedTokens:0}};
 const estimate=()=>{for(let i=0;i<3;i++)result.budget.estimatedTokens=Math.ceil(Buffer.byteLength(JSON.stringify({name:'remember',...result}))/3);};estimate();
 const max=action==='search'?1200:action==='more'?2000:4000;
 if(mode==='economy'&&result.budget.estimatedTokens>max){
 if(action==='search'&&Array.isArray(data)){while(data.length&&Buffer.byteLength(JSON.stringify({name:'remember',...result}))>max*3)data.pop();estimate();}
 else return {ok:false,error:'Selected evidence exceeds economy response budget; use token_mode=unlimited or a smaller source. No provenance/warning was truncated.'};
 }
 return result;
}
