import type {Tools} from '../../../../app/tools.ts';
import type {Arguments,ToolResult} from '../../../../app/types.ts';
import {cortexArguments} from '../../../../app/cortex-arguments.ts';
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {parse} from '../../../../app/dependencies/toml.ts';
import {searchDocuments,readDocument,createDocument,updateDocument,deleteDocument} from '../../store.ts';
export async function execute(tools:Tools,input:Arguments):Promise<ToolResult>{return executeSync(tools,input);}
export function admitCortexAction(tools:Tools,action:string){
 // A combined interface must not revive an explicitly disabled focused action.
 if(tools.settings['cortex-'+action]===false)throw Error(`Cortex ${action} is disabled by configuration.`);
 const file=join(tools.root,'config','cortex-'+action+'.toml');
 try{const stat=lstatSync(file);if(stat.isSymbolicLink()||!stat.isFile())throw Error('Invalid Cortex action settings.');const config=parse(readFileSync(file,'utf8'));if(typeof config.enabled!=='boolean')throw Error('Invalid Cortex action enabled setting.');if(!config.enabled)throw Error(`Cortex ${action} is disabled by configuration.`);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
}
export function executeSync(tools:Tools,input:Arguments,historyId?:string):ToolResult{
 const args=cortexArguments(input),action=String(args.action);admitCortexAction(tools,action);
 let data:unknown;
 switch(action){
 case 'search':data=searchDocuments(tools.root,args.query);break;
 case 'read':data=readDocument(tools.root,args.path,args.start_line,args.start_column);break;
 case 'delete':data=deleteDocument(tools.root,args.path,args.revision);break;
 case 'create':data=createDocument(tools.root,args.path,args.content);break;
 case 'update':data=updateDocument(tools.root,args.path,args.revision,args.old_text,args.new_text,historyId!==undefined,historyId);break;
 }
 return {ok:true,data};
}
