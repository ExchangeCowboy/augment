import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:net';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??new URL('../../',import.meta.url).pathname);
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Vault}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
test('disabled SSH is actionable not_applied without schema, network, private form or persisted mutation',async()=>{
 const r=mkdtempSync(join(process.env.TMPDIR!,'owner-trial-'));let connections=0,forms=0;const server=createServer(s=>{connections++;s.destroy();});await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));let v:any;
 try{
 for(const d of ['config','workspace','identity','skills','memory'])mkdirSync(join(r,d),{recursive:true});
 writeFileSync(join(r,'config/mods.toml'),'[mods]\npassword-vault-lite=true\npassword-vault=false\nrun-command=false\na2a=false\nteach-agent=false\n');writeFileSync(join(r,'config/augment.toml'),'[access]\nlevel=5\n[onboarding]\nfirst_run=false\n');
 const t=runtimeTools(r,product);t.privateInteraction=async()=>{forms++;throw Error('must not prompt');};v=new Vault(r);const target='ssh://127.0.0.1:'+server.address().port,e=v.save({title:'Synthetic',target,username:'synthetic',password:'synthetic-only'}),reference={id:e.id,revision:e.revision},before=JSON.stringify(v.list());
 for(const private_input of [undefined,[{reference,target,channel:'stdin',prompt:{stream:'stderr',text:'password:'}}]]){
 const result=await t.execute('vault',{action:'ssh-exec',reference,command:'synthetic-no-execution',...(private_input?{private_input}:{})});
 assert.equal(result.ok,false);assert.equal(result.data.code,'SSH_CAPABILITY_DISABLED');assert.equal(result.data.outcome,'not_applied');assert.match(result.error,/run-command/);assert.doesNotMatch(result.error,/Correct syntax|Effects.*uncertain|synthetic-only/);
 }
 assert.equal(forms,0);assert.equal(connections,0);assert.equal(JSON.stringify(v.list()),before);assert.equal(v.revision(e.id),1);assert.equal(v.sshPin(JSON.stringify(['127.0.0.1',server.address().port])),undefined);
 const malformed=await t.execute('vault',{action:'ssh-exec',reference,command:[]});assert.equal(malformed.ok,false);assert.match(malformed.error,/Correct syntax/);
 // Enabling execution in this disposable fixture must not weaken active stdin validation.
 writeFileSync(join(r,'config/mods.toml'),'[mods]\npassword-vault-lite=true\npassword-vault=false\nrun-command=true\na2a=false\nteach-agent=false\n');
 const allowed=runtimeTools(r,product);
 for(const descriptor of [{reference:{...reference,revision:2},target,channel:'stdin'},{reference,target:'process://local',channel:'stdin'},{reference,target,channel:'pty'}]){
  const denied=await allowed.execute('vault',{action:'ssh-exec',reference,command:'synthetic-no-execution',private_input:[descriptor]});assert.equal(denied.ok,false);assert.equal(denied.data.outcome,'not_applied');if(descriptor.channel==='pty')assert.match(denied.error,/Correct syntax/);else assert.doesNotMatch(denied.error,/Correct syntax/);assert.equal(connections,0);
 }
 const transport=await allowed.execute('vault',{action:'ssh-exec',reference,command:'synthetic-no-execution',timeout_ms:500});assert.equal(transport.ok,false);assert.doesNotMatch(transport.error,/Correct syntax/);assert.equal(connections,1);assert.equal(JSON.stringify(v.list()),before);
 }finally{v?.close();await new Promise<void>(done=>server.close(()=>done()));rmSync(r,{recursive:true,force:true});}
});
