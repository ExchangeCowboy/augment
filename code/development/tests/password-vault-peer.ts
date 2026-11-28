import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??new URL('../../',import.meta.url).pathname);
const {A2AServer}=await import(pathToFileURL(join(product,'mods/a2a/tools/a2a/server.ts')).href);
const {loadA2AConfig}=await import(pathToFileURL(join(product,'mods/a2a/tools/a2a/config.ts')).href);
const root=process.argv[2],server=new A2AServer(root,loadA2AConfig(root));
console.log(await server.listen(0));
process.stdin.resume();process.stdin.once('end',async()=>{await server.close();});
