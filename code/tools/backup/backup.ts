import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Tools} from '../../app/tools.ts';
import type {Arguments,ToolResult} from '../../app/types.ts';
import {recovery} from '../../app/backup.ts';
export async function execute(tools:Tools,args:Arguments):Promise<ToolResult>{
 if(Object.keys(args).some(k=>k!=='location')||args.location!==undefined&&(typeof args.location!=='string'||!args.location.trim()))throw Error('backup accepts only an optional nonempty location.');
 if(resolve(tools.root)!==resolve(dirname(fileURLToPath(import.meta.url)),'../..'))throw Error('Whole-installation backup requires code and data in the same Augment installation. Unset AUGMENT_DATA_DIR and use that installation; a data-only snapshot is not a whole backup.');
 const location=typeof args.location==='string'?resolve(tools.cwd,args.location):undefined;
 const result=await recovery(tools.root,'backup',location,true,tools.backupDisplay);
 return {ok:true,data:result};
}
