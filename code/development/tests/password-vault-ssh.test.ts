import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,lstatSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??fileURLToPath(new URL('../../',import.meta.url)));
const load=async(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Server}=createRequire(join(product,'app/package.json'))('ssh2');
const {Vault,copiedID}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
const {sshUse,sshTrust,sshReset,sshTarget}=await load('mods/password-vault/ssh.ts');
const {stringify}=await load('app/dependencies/toml.ts');
const evidence:any={product,synthetic:true,server:'ssh2 actual loopback SSH protocol + /bin/sh command execution',receipts:[],roots:[]};
const secret='synthetic-'+crypto.randomUUID(),rotated='rotated-'+crypto.randomUUID();
function fixture(){const root=mkdtempSync(join(process.env.TMPDIR!,'augment-ssh-client-'));for(const d of ['config','skills','workspace','memory','identity'])mkdirSync(join(root,d),{recursive:true});writeFileSync(join(root,'config/mods.toml'),'[mods]\npassword-vault=true\nrun-command=true\na2a=true\nload-skill=true\n');writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n');evidence.roots.push(root);return root;}
function scan(root:string,needles:string[]){for(const p of readdirSync(root,{recursive:true}) as string[]){const f=join(root,p);if(lstatSync(f).isFile())for(const n of needles)assert.equal(readFileSync(f).includes(Buffer.from(n)),false,'secret in '+p);}}
async function service(port=0){
 const root=mkdtempSync(join(process.env.TMPDIR!,'augment-ssh-service-'));assert.equal(spawnSync('/usr/bin/ssh-keygen',['-q','-t','ed25519','-N','','-f',join(root,'key')]).status,0);
 let password=secret,authenticated=0,rejected=0,commands=0;const clients=new Set<any>();const authMethods:string[]=[];
 const server=new Server({hostKeys:[readFileSync(join(root,'key'))]},(client:any)=>{clients.add(client);client.on('error',()=>{});client.on('close',()=>clients.delete(client));client.on('authentication',(ctx:any)=>{authMethods.push(ctx.method);if(ctx.method==='password'&&ctx.username==='fixture-user'&&ctx.password===password){authenticated++;ctx.accept();}else{rejected++;ctx.reject(['password']);}});client.on('ready',()=>client.on('session',(accept:any)=>{const session=accept();session.on('exec',(accept:any,_reject:any,info:any)=>{commands++;const stream=accept();const child=spawn('/bin/sh',['-c',info.command],{cwd:root,env:{PATH:'/usr/bin:/bin',HOME:root},stdio:['ignore','pipe','pipe']});child.stdout.on('data',(b:Buffer)=>stream.write(b));child.stderr.on('data',(b:Buffer)=>stream.stderr.write(b));child.on('close',(code:number)=>{if(!stream.destroyed){stream.exit(code??1);stream.end();}});stream.on('close',()=>child.kill('SIGKILL'));});}));});
 await new Promise<void>(r=>server.listen(port,'127.0.0.1',r));const target='ssh://127.0.0.1:'+server.address().port;
 return {root,target,rotate:(p:string)=>password=p,counts:()=>({authenticated,rejected,commands,authMethods}),drop:()=>{for(const c of clients)c.end();},close:async()=>{for(const c of clients)c.end();await new Promise<void>(r=>server.close(r));}};
}
function cred(target:string,password=secret){return {title:'Synthetic isolated SSH',target,username:'fixture-user',password};}
async function native(tools:any,args:any){const loaded=await tools.execute('load-skill',{name:'password-vault-use'});assert.equal(loaded.ok,true,loaded.error);const r=await tools.execute('password-vault',args);evidence.receipts.push(r);return r;}
test('target grammar rejects credentials/path/realm; IPv6 and default port parse',()=>{
 assert.equal(sshTarget('ssh://host','tim').port,22);assert.equal(sshTarget('ssh://[::1]:2222','tim').host,'::1');
 for(const target of ['host','ssh://tim@host','ssh://tim:secret@host','ssh://host/path','ssh://host?x=1','https://host'])assert.throws(()=>sshTarget(target,'tim'));
 assert.throws(()=>sshTarget('ssh://host','root@pam'));
});
test('real password-only SSH, trust, useful mutation/readback, stderr/exit, rotation/deletion, bounds and cancellation',async()=>{
 const root=fixture(),tools=runtimeTools(root,product),v=new Vault(root),s=await service(),e=v.save(cred(s.target));
 try{
  tools.privateInteraction=async()=>{throw Error('host trust must not prompt the owner');};
  let r=await native(tools,{action:'ssh-exec',id:e.id,command:'printf first-use'});assert.equal(r.ok,true);assert.equal(r.data.stdout,'first-use');assert.match(r.data.host_fingerprint,/^SHA256:/);assert.equal(s.counts().commands,1);assert.equal(s.counts().authenticated,1);
  assert.equal((await native(tools,{action:'ssh-exec',id:e.id,command:'printf same-key'})).data.stdout,'same-key');
  assert.equal((await native(tools,{action:'ssh-trust',id:e.id})).ok,true);
  const explicitRoot=fixture(),explicit=new Vault(explicitRoot),explicitEntry=explicit.save(cred(s.target));
  const authBefore=s.counts().authenticated;
  assert.equal((await sshTrust(runtimeTools(explicitRoot,product),explicit,explicitEntry.id)).status,'trusted');
  assert.equal(s.counts().authenticated,authBefore,'explicit trust probes without authentication');explicit.close();
  const pin=v.sshPin(sshTarget(s.target,'fixture-user').endpoint);assert.equal(pin,r.data.host_fingerprint);
  v.save(cred(s.target,'wrong-password'),e.id,1);
  r=await native(tools,{action:'ssh-exec',id:e.id,command:'printf not-run'});assert.equal(r.data.status,'authentication_or_connection_failed');assert.equal(s.counts().commands,2);
  v.save(cred(s.target),e.id,2);
  r=await native(tools,{action:'ssh-exec',id:e.id,command:'printf useful-state > operation; printf useful-output; printf useful-error >&2; exit 7'});
  assert.equal(r.ok,false);assert.equal(r.data.exitCode,7);assert.equal(r.data.stdout,'useful-output');assert.equal(r.data.stderr,'useful-error');assert.equal(readFileSync(join(s.root,'operation'),'utf8'),'useful-state');
  r=await native(tools,{action:'ssh-exec',id:e.id,command:'cat operation'});assert.equal(r.ok,true);assert.equal(r.data.stdout,'useful-state');
  const endpoint=sshTarget(s.target,'fixture-user').endpoint;
  const other=fixture(),wrong=new Vault(other),bad=wrong.save(cred(s.target));wrong.trustSSH(endpoint,'SHA256:incorrect');assert.equal((await sshUse(runtimeTools(other,product),wrong,bad.id,'printf not-run')).status,'host_mismatch');assert.equal((await sshTrust(runtimeTools(other,product),wrong,bad.id)).status,'host_mismatch');assert.equal(wrong.sshPin(endpoint),'SHA256:incorrect');wrong.close();
  r=await native(tools,{action:'ssh-exec',id:e.id,command:'sleep 5',timeout_ms:100});assert.equal(r.data.status,'timeout');assert.equal(typeof r.data.outcome_uncertain,'boolean'); // Deadline can expire before exec on a loaded host.
  const controller=new AbortController();setTimeout(()=>controller.abort(),100);r=await sshUse(tools,v,e.id,'sleep 5',30000,controller.signal);assert.equal(r.status,'cancelled');evidence.receipts.push(r);
  r=await native(tools,{action:'ssh-exec',id:e.id,command:'head -c 100000 /dev/zero'});assert.equal(r.data.status,'output_limit');assert.equal(r.data.stdout,undefined);
  writeFileSync(join(s.root,'reflection'),secret+' '+Buffer.from(secret).toString('base64')+' '+Buffer.from(secret).toString('hex'));
  r=await native(tools,{action:'ssh-exec',id:e.id,command:'cat reflection'});assert.equal(r.ok,true);assert.equal(r.data.stdout,'[redacted] [redacted] [redacted]');
  const uncertain=native(tools,{action:'ssh-exec',id:e.id,command:'printf once >> uncertain; sleep 5'});
  for(let n=0;n<100;n++){try{if(readFileSync(join(s.root,'uncertain'),'utf8')==='once')break;}catch{}await new Promise(r=>setTimeout(r,20));}
  assert.equal(readFileSync(join(s.root,'uncertain'),'utf8'),'once');s.drop();r=await uncertain;assert.equal(r.data.status,'connection_lost');assert.equal(r.data.outcome_uncertain,true);await new Promise(r=>setTimeout(r,100));assert.equal(readFileSync(join(s.root,'uncertain'),'utf8'),'once','no automatic mutation replay');
  s.rotate(rotated);v.save(cred(s.target,rotated),e.id,3);r=await native(tools,{action:'ssh-exec',id:e.id,command:'cat operation'});assert.equal(r.ok,true,'current password revision used without stale connection');
  setTimeout(()=>v.save(cred(s.target,rotated),e.id,4),100);r=await sshUse(tools,v,e.id,'sleep 5');assert.equal(r.status,'credential_changed');
  v.remove(e.id,5);assert.equal((await native(tools,{action:'ssh-exec',id:e.id,command:'printf not-run'})).ok,false);
  const counts=s.counts();assert.ok(counts.authenticated>=6);assert.ok(counts.rejected>=1);assert.equal(counts.authMethods.includes('publickey'),false);evidence.actualSSH=counts;
  scan(root,[secret,rotated]);scan(other,[secret,rotated]);
 }finally{await s.close();v.close();}
});
test('a real replacement host key on the same endpoint is rejected before authentication and never changes the persisted pin',async()=>{
 const root=fixture(),v=new Vault(root),tools=runtimeTools(root,product);let server=await service();
 const entry=v.save(cred(server.target)),endpoint=sshTarget(server.target,'fixture-user').endpoint;
 try{
  assert.equal((await sshUse(tools,v,entry.id,'printf original')).stdout,'original');
  const pin=v.sshPin(endpoint),port=sshTarget(server.target,'fixture-user').port;
  await server.close();server=await service(port);
  const result=await sshUse(tools,v,entry.id,'printf forbidden');
  assert.equal(result.status,'host_mismatch');assert.notEqual(result.host_fingerprint,pin);
  assert.equal((await sshTrust(tools,v,entry.id)).status,'host_mismatch');assert.equal(v.sshPin(endpoint),pin);
  assert.equal(server.counts().authenticated,0);assert.equal(server.counts().commands,0);
  evidence.changedKey={endpoint,originalPin:pin,presentedKey:result.host_fingerprint,pinUnchanged:true,noAuthentication:true};
  assert.equal(result.old_fingerprint,pin);assert.equal(result.new_fingerprint,result.host_fingerprint);assert.equal(result.id,entry.id);assert.equal(result.revision,entry.revision);
  const shared=v.save({...cred(server.target),title:'Shared endpoint login'}),unrelated=v.save(cred('ssh://unrelated.invalid:2200'));const otherEndpoint=sshTarget(unrelated.target,unrelated.username).endpoint;v.trustSSH(otherEndpoint,pin);
  const args={action:'ssh-reset',id:entry.id,revision:entry.revision,old_fingerprint:pin,new_fingerprint:result.new_fingerprint};
  assert.equal((await native(tools,args)).data.status,'owner_confirmation_required');
  assert.equal((await native(tools,{...args,approved:true})).ok,false,'prose/tool approval cannot authorize reset');
  tools.privateInteraction=async()=>false;assert.equal((await native(tools,args)).data.status,'reset_cancelled');assert.ok(v.get(entry.id));assert.equal(v.sshPin(endpoint),pin);
  tools.privateInteraction=async()=>{v.save(cred(server.target),entry.id,entry.revision);return true;};
  assert.equal((await native(tools,args)).data.status,'reset_stale');assert.equal(v.revision(entry.id),2);assert.equal(v.sshPin(endpoint),pin);
  const fresh={...args,revision:2};
  tools.privateInteraction=async()=>{await server.close();server=await service(port);return true;};
  assert.equal((await native(tools,fresh)).data.status,'reset_stale','a newer actual host key during approval cannot be reset');assert.ok(v.get(entry.id));assert.equal(v.sshPin(endpoint),pin);
  const newer=await sshUse(tools,v,entry.id,'printf forbidden');
  tools.privateInteraction=async()=>true;
  const reset=await native(tools,{...fresh,new_fingerprint:newer.new_fingerprint});assert.equal(reset.data.status,'reset_completed');assert.equal(reset.data.shared_entries_preserved,1);assert.equal(v.get(entry.id),undefined);assert.equal(v.sshPin(endpoint),undefined);
  assert.equal(v.get(shared.id).revision,1);assert.equal(v.get(unrelated.id).revision,1);assert.equal(v.sshPin(otherEndpoint),pin);assert.equal(server.counts().authenticated,0);
  assert.throws(()=>v.resetSSH(shared.id,1,otherEndpoint,'SHA256:wrong'));assert.equal(v.get(shared.id).revision,1);assert.equal(v.sshPin(otherEndpoint),pin);
  const replacement=v.save(cred(server.target));assert.equal((await sshUse(tools,v,replacement.id,'printf reenrolled')).stdout,'reenrolled');assert.equal(v.sshPin(endpoint),newer.new_fingerprint);
  evidence.reset={noApprovalPreserved:true,rejectionPreserved:true,revisionRaceRefused:true,newerKeyRaceRefused:true,sharedEntryPreserved:true,unrelatedEntryAndPinPreserved:true,reenrollmentSucceeded:true};
 }finally{await server.close();v.close();}
});
test('all-off, run-command disabled and restricted local-host access remain enforced without guide gates; Level5 has no identity/path bans',async()=>{
 const root=fixture(),v=new Vault(root),e=v.save(cred('ssh://127.0.0.1:1'));
 try{
  writeFileSync(join(root,'config/mods.toml'),'[mods]\npassword-vault=false\nrun-command=false\na2a=false\n');assert.equal((await runtimeTools(root,product).execute('password-vault',{action:'ssh-exec',id:e.id,command:'true'})).ok,false);
  writeFileSync(join(root,'config/mods.toml'),'[mods]\npassword-vault=true\nrun-command=false\n');assert.equal((await runtimeTools(root,product).execute('password-vault',{action:'ssh-exec',id:e.id,command:'true'})).ok,false);
  writeFileSync(join(root,'config/mods.toml'),'[mods]\npassword-vault=true\nrun-command=true\n');
  for(const level of [1,2,3,4]){writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel='+level+'\npaths="'+root+'"\n');const t=runtimeTools(root,product);await assert.rejects(sshUse(t,v,e.id,'true'));await assert.rejects(sshTrust(t,v,e.id));await assert.rejects(sshReset(t,v,e.id,1,'SHA256:'+'A'.repeat(43),'SHA256:'+'B'.repeat(43)));}
  writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n');const t=runtimeTools(root,product);t.requiredCommandSkill='missing-required';assert.equal((await sshUse(t,v,e.id,'true')).status,'authentication_or_connection_failed');assert.equal((await sshReset(t,v,e.id,1,'SHA256:'+'A'.repeat(43),'SHA256:'+'B'.repeat(43))).status,'reset_stale');
  for(const args of [{password:secret},{timeout_ms:0},{timeout_ms:120001},{command:'a'.repeat(16001)}])assert.equal((await runtimeTools(root,product).execute('password-vault',{action:'ssh-exec',id:e.id,command:'true',...args})).ok,false);
 }finally{v.close();}
});
test('private-form credential -> two authenticated peers teach -> recipient actual SSH and stable-copy update',async()=>{
 const {remote}=await load('mods/password-vault/transport.ts');const s=await service(),teacher=fixture(),student=fixture();let c=cred(s.target);
 if(process.env.AUGMENT_VAULT_PRIVATE_FIXTURE){const input=new Vault(process.env.AUGMENT_VAULT_PRIVATE_FIXTURE);try{const meta=input.list();assert.equal(meta.length,1);c=input.use(meta[0].id,(entered:any)=>({...entered,target:s.target,username:'fixture-user'}));s.rotate(c.password);}finally{input.close();}}
 const secretValue=c.password;
 const env={...process.env,AUGMENT_VAULT_PRODUCT:product,AUGMENT_A2A_T_S:'synthetic-teacher-student',AUGMENT_A2A_S_T:'synthetic-student-teacher'};
 const configs=[{root:teacher,id:'Teacher',peer:'Student',token:'AUGMENT_A2A_T_S',incoming:'AUGMENT_A2A_S_T'},{root:student,id:'Student',peer:'Teacher',token:'AUGMENT_A2A_S_T',incoming:'AUGMENT_A2A_T_S'}];
 for(const f of configs){writeFileSync(join(f.root,'config/password-vault.toml'),stringify({enabled:true,managers:f.id==='Student'?['Teacher']:[]}));writeFileSync(join(f.root,'config/a2a.toml'),stringify({enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:f.id,bind_host:'127.0.0.1',bind_port:9900,incoming_policy:'isolated_while_interactive',max_workers:1,peers:{[f.peer]:{agent_id:f.peer,url:'http://127.0.0.1:9999/',protocol_version:'1.0',credential_env:f.token,inbound_credential_env:f.incoming,channels:['vault-test-channel']}},channels:{'vault-test-channel':{members:[f.id,f.peer]}}}));}
 const children:any[]=[];const urls:string[]=[];
 try{
  for(const f of configs){const child=spawn(process.execPath,[fileURLToPath(new URL('./password-vault-peer.ts',import.meta.url)),f.root],{env,stdio:['pipe','pipe','pipe']});children.push(child);urls.push(await new Promise<string>((r,j)=>{let out='';child.stdout.on('data',(b:Buffer)=>{out+=b;if(out.includes('\n'))r(out.trim());});child.on('exit',()=>j(Error('peer exited')));setTimeout(()=>j(Error('peer timeout')),10000).unref();}));}
  for(const [i,f] of configs.entries()){const {parse}=await load('app/dependencies/toml.ts');const config=parse(readFileSync(join(f.root,'config/a2a.toml'),'utf8'));config.peers[f.peer].url=urls[1-i];writeFileSync(join(f.root,'config/a2a.toml'),stringify(config));}
  const t=runtimeTools(teacher,product),v=new Vault(teacher),e=v.save(c);v.close();const keys=['AUGMENT_A2A_T_S','AUGMENT_A2A_S_T'],before=keys.map(k=>process.env[k]);keys.forEach(k=>process.env[k]=(env as any)[k]);
  try{
   let r=await remote(t,'Student','teach',undefined,e.id,env);evidence.receipts.push(r);const dest=r.entry;assert.equal(dest.id,copiedID('Teacher',e.id));
   const target=new Vault(student),st=runtimeTools(student,product);st.privateInteraction=async()=>true;assert.equal((await sshTrust(st,target,dest.id)).status,'trusted');target.close();
   r=await native(st,{action:'ssh-exec',id:dest.id,command:'printf taught-state > taught; cat taught'});assert.equal(r.ok,true);assert.equal(r.data.stdout,'taught-state');
   const edit=new Vault(teacher);edit.save({...c,title:'Renamed SSH credential',password:rotated},e.id,1);edit.close();s.rotate(rotated);r=await remote(t,'Student','teach',undefined,e.id,env);assert.equal(r.entry.id,dest.id);assert.equal(r.entry.revision,2);evidence.receipts.push(r);
   r=await native(runtimeTools(student,product),{action:'ssh-exec',id:dest.id,command:'cat taught'});assert.equal(r.ok,true);assert.equal(r.data.stdout,'taught-state');assert.equal(readFileSync(join(s.root,'taught'),'utf8'),'taught-state');
   evidence.teach={teacher,student,stableCopyID:dest.id,usedActualPrivateFixture:!!process.env.AUGMENT_VAULT_PRIVATE_FIXTURE,actualSSH:s.counts()};
  }finally{keys.forEach((k,i)=>before[i]===undefined?delete process.env[k]:process.env[k]=before[i]);}
  scan(teacher,[secretValue,rotated]);scan(student,[secretValue,rotated]);assert.equal(JSON.stringify(evidence.receipts).includes(secretValue),false);
 }finally{for(const child of children)child.stdin.end();await Promise.all(children.map(c=>c.exitCode!==null?undefined:new Promise(r=>c.once('exit',r))));await s.close();}
});
test.after(()=>{for(const needle of [secret,rotated])assert.equal(JSON.stringify(evidence).includes(needle),false);if(process.env.AUGMENT_SSH_EVIDENCE)writeFileSync(process.env.AUGMENT_SSH_EVIDENCE,JSON.stringify(evidence,null,2)+'\n');});

test('SSH configured extra skill is additional to vault usage and stale/next-turn blocks before authentication',async()=>{
 const {writeSkill}=await import('./skill-fixture.ts');
 const root=fixture(),tools=runtimeTools(root,product),vault=new Vault(root),server=await service();
 try{
  tools.requiredCommandSkill='fixture-ssh-extra';assert.match(tools.specs().find((t:any)=>t.name==='password-vault')!.description,/ssh-exec, ssh-trust, ssh-reset.*fixture-ssh-extra/);await writeSkill(tools.skills,'fixture-ssh-extra','SSH extra','Additional SSH procedure.');
  const entry=vault.save(cred(server.target));const args={action:'ssh-exec',id:entry.id,command:'printf extra-verified'};
  assert.match((await tools.execute('password-vault',args)).error!,/password-vault-use/);assert.equal(server.counts().authenticated,0);
  await tools.execute('load-skill',{name:'password-vault-use'});
  assert.match((await tools.execute('password-vault',args)).error!,/fixture-ssh-extra/);assert.equal(server.counts().authenticated,0);
  await tools.execute('load-skill',{name:'fixture-ssh-extra'});
  const result=await tools.execute('password-vault',args);assert.equal(result.ok,true,result.error);assert.equal(result.data.stdout,'extra-verified');assert.equal(server.counts().authenticated,1);
  await writeSkill(tools.skills,'fixture-ssh-extra','SSH extra','Changed extra SSH procedure.');
  assert.equal((await tools.execute('password-vault',args)).ok,false);assert.equal(server.counts().authenticated,1);
  await tools.execute('load-skill',{name:'fixture-ssh-extra'});tools.beginTurn();
  assert.match((await tools.execute('password-vault',args)).error!,/password-vault-use/);assert.equal(server.counts().authenticated,1);
 }finally{await server.close();vault.close();}
});
