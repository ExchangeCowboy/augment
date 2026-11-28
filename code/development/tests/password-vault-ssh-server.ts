// Isolated synthetic SSH protocol server for real CLI acceptance. Never uses fleet credentials.
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {mkdtempSync,readFileSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const [product,root]=process.argv.slice(2),{Server}=createRequire(join(product,'app/package.json'))('ssh2');
const {Vault}=await import(pathToFileURL(join(product,'mods/password-vault/store.ts')).href);
const service=mkdtempSync(join(process.env.TMPDIR!,'augment-ssh-pty-service-'));
if(spawnSync('ssh-keygen',['-q','-t','ed25519','-N','','-f',join(service,'host-key')]).status!==0)throw Error('key generation failed');
const clients=new Set<any>(),children=new Set<any>();
const server=new Server({hostKeys:[readFileSync(join(service,'host-key'))]},(client:any)=>{
 clients.add(client);client.on('close',()=>clients.delete(client));client.on('error',()=>{});
 client.on('authentication',(ctx:any)=>{let ok=false;if(ctx.method==='password'){const v=new Vault(root);try{const e=v.list()[0];if(e)ok=v.use(e.id,(c:any)=>ctx.username===c.username&&ctx.password===c.password);}finally{v.close();}}ok?ctx.accept():ctx.reject(['password']);});
 client.on('ready',()=>client.on('session',(accept:any)=>{const session=accept();session.on('exec',(accept:any,_reject:any,info:any)=>{const stream=accept(),child=spawn('/bin/sh',['-c',info.command],{cwd:service,detached:true,env:{PATH:'/usr/bin:/bin',HOME:service},stdio:['ignore','pipe','pipe']});children.add(child);child.once('close',()=>children.delete(child));child.stdout.on('data',b=>stream.write(b));child.stderr.on('data',b=>stream.stderr.write(b));child.on('close',code=>{if(!stream.destroyed){stream.exit(code??1);stream.end();}});stream.on('close',()=>{try{process.kill(-child.pid!,'SIGKILL');}catch{}});});}));
});
server.listen(Number(process.argv[4]??0),'127.0.0.1',()=>console.log(JSON.stringify({target:'ssh://127.0.0.1:'+server.address().port,service})));
process.stdin.resume();process.stdin.on('end',()=>{for(const c of clients)c.destroy();for(const c of children){try{process.kill(-c.pid,'SIGKILL');}catch{}}server.close();});
