import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';

test('service exposes ownership lifecycle and rollback only removes its exact newly created unit',async()=>{
 const {installService}=await import('../../app/install-service.ts');const root=await mkdtemp(join(tmpdir(),'service-receipt-'));
 let loaded=false;const ownership:boolean[]=[];const calls:string[][]=[];let rollback:(()=>Promise<void>)|undefined;
 const target=join(root,'xdg/systemd/user/augment.service');
 const run=async(exe:string,args:string[])=>{calls.push([exe,...args]);if(args.includes('daemon-reload'))loaded=true;
  if(exe==='systemd-analyze')return {stdout:join(root,'xdg/systemd/user')+'\n',status:0};
  if(args.includes('show'))return {stdout:`LoadState=${loaded?'loaded':'not-found'}\nFragmentPath=${loaded?target:''}\nTransient=no\nUnitFileState=\n`,status:0};
  return {stdout:args.includes('show-user')?'Linger=yes\n':'',status:0};};
 try{await (installService as any)({cli:'/fixture/cli.ts',node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',run,onOwnership:async(owned:boolean)=>{ownership.push(owned);},onReady:(fn:()=>Promise<void>)=>{rollback=fn;}});
 assert.deepEqual(ownership,[true]);assert.ok(rollback);await rollback!();assert.deepEqual(ownership,[true,false]);await assert.rejects(readFile(target),/ENOENT/);assert.ok(calls.some(c=>c.includes('disable')));
 }finally{await rm(root,{recursive:true,force:true});}
});

for(const state of ['alternate-loaded','masked','transient','alternate-file','alternate-mask','unknown'])test(`Linux service refuses ${state} conflicts before any side effect`,async()=>{
 const {installService}=await import('../../app/install-service.ts');
 const root=await mkdtemp(join(tmpdir(),'augment-conflict-'));
 const calls:string[][]=[];
 try{
  const alternate=join(root,'alternate');await mkdir(alternate);
  if(state==='alternate-file')await writeFile(join(alternate,'augment.service'),'[Service]\nExecStart=/foreign\n');
  if(state==='alternate-mask'){const {symlink}=await import('node:fs/promises');await symlink('/dev/null',join(alternate,'augment.service'));}
  const run=async(exe:string,args:string[])=>{
   calls.push([exe,...args]);
   if(exe==='systemd-analyze')return {stdout:alternate+'\n',status:0};
   if(args.includes('show'))return {stdout:state==='unknown'?'':`LoadState=${state==='alternate-loaded'?'loaded':state==='masked'?'masked':'not-found'}\nFragmentPath=${state==='alternate-loaded'?'/foreign/augment.service':''}\nTransient=${state==='transient'?'yes':'no'}\nUnitFileState=${state==='masked'?'masked':''}\n`,status:0};
   return {stdout:'Linger=yes\n',status:0};
  };
  await assert.rejects(installService({cli:'/fixture/cli.ts',node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',run}),/existing|already exists|conflict|unverifiable/i);
  assert(!calls.some(c=>c.some(a=>['enable','disable','stop','enable-linger','daemon-reload'].includes(a))),JSON.stringify(calls));
  await assert.rejects(readFile(join(root,'xdg/systemd/user/augment.service')),/ENOENT/);
 }finally{await rm(root,{recursive:true,force:true});}
});

for(const takeover of ['before-enable','after-enable'])test(`Linux service rejects foreign fragment ${takeover} without disabling it`,async()=>{
 const {installService}=await import('../../app/install-service.ts');
 const root=await mkdtemp(join(tmpdir(),'augment-takeover-'));const calls:string[][]=[];
 try{
  const target=join(root,'xdg/systemd/user/augment.service');let reloaded=false,enabled=false;
  const run=async(exe:string,args:string[])=>{
   calls.push([exe,...args]);
   if(args.includes('daemon-reload'))reloaded=true;
   if(args.includes('enable'))enabled=true;
   const foreign=reloaded&&(takeover==='before-enable'||enabled);
   if(exe==='systemd-analyze')return {stdout:join(root,'alternate')+'\n',status:0};
   if(args.includes('show'))return {stdout:`LoadState=${reloaded?'loaded':'not-found'}\nFragmentPath=${reloaded?(foreign?'/foreign/augment.service':target):''}\nTransient=no\nUnitFileState=${enabled?'enabled':''}\n`,status:0};
   return {stdout:args.includes('show-user')?'Linger=yes\n':'',status:0};
  };
  await assert.rejects(installService({cli:'/fixture/cli.ts',node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',run}),/fragment|ownership/i);
  assert(!calls.some(c=>c.includes('disable')||c.includes('stop')),JSON.stringify(calls));
  if(takeover==='before-enable')assert(!enabled,'foreign unit must not be enabled');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Linux unit is accepted by the actual native systemd parser',async t=>{
 if(process.platform!=='linux'||spawnSync('systemd-analyze',['--version']).status!==0){t.skip('native systemd parser unavailable');return;}
 const {serviceUnit}=await import('../../app/install-service.ts');
 const root=await mkdtemp(join(tmpdir(),'augment-unit-'));
 try{
  const file=join(root,'augment.service');await writeFile(file,serviceUnit(resolve('app/cli.ts'),process.execPath,root));
  const result=spawnSync('systemd-analyze',['--user','verify',file],{encoding:'utf8'});
  assert.equal(result.status,0,result.stdout+result.stderr);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Linux native user-service plan quotes paths, pins selected root, and requires linger',async()=>{
 const module=await import('../../app/install-service.ts').catch(()=>({}));
 assert.equal(typeof (module as any).serviceUnit,'function','native systemd service planner is missing');
 const text=(module as any).serviceUnit('/opt/augment space/app/cli.ts','/opt/node/bin/node','/home/test/agent $ root');
 assert.match(text,/ExecStart="\/opt\/node\/bin\/node" "\/opt\/augment space\/app\/cli.ts" webui/);
 assert.match(text,/AUGMENT_DATA_DIR=\/home\/test\/agent \$ root/);
 assert.match(text,/WantedBy=default.target/);
 assert.match(text,/Restart=on-failure/);
 assert.match((module as any).serviceUnit('/opt/$literal/cli.ts','/node','/data'),/\/opt\/\$\$literal\/cli.ts/);
 assert.throws(()=>(module as any).serviceUnit('/x\ny','/node','/data'),/control/);
});
test('Linux service verifies newly enabled linger and cleans only its own unit after a failed start',async()=>{
 const {installService}=await import('../../app/install-service.ts');
 const root=await mkdtemp(join(tmpdir(),'augment-service-failure-'));
 try{
  const calls:string[][]=[];let linger=false;
  const run=async(exe:string,args:string[])=>{
   calls.push([exe,...args]);
   if(args.includes('enable-linger'))linger=true;
   if(exe==='systemd-analyze')return {stdout:join(root,'xdg/systemd/user')+'\n',status:0};
   if(args.includes('show'))return {stdout:`LoadState=${calls.some(c=>c.includes('daemon-reload'))?'loaded':'not-found'}\nFragmentPath=${calls.some(c=>c.includes('daemon-reload'))?join(root,'xdg/systemd/user/augment.service'):''}\nTransient=no\nUnitFileState=\n`,status:0};
   return {stdout:args.includes('show-user')?`Linger=${linger?'yes':'no'}\n`:'',status:args.includes('enable')?1:0};
  };
  await assert.rejects(installService({cli:resolve('app/cli.ts'),node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',run}),/failed/);
  assert(calls.some(c=>c.join(' ')==='loginctl enable-linger fixture'));
  assert.equal(calls.filter(c=>c.includes('show-user')).length,2);
  assert(calls.some(c=>c.join(' ')==='systemctl --user disable --now augment.service'));
  await assert.rejects(readFile(join(root,'xdg/systemd/user/augment.service')),/ENOENT/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('Linux service installation verifies readback and active state without overwriting existing unit',async()=>{
 const module=await import('../../app/install-service.ts').catch(()=>({}));
 assert.equal(typeof (module as any).installService,'function','native user service installer is missing');
 const root=await mkdtemp(join(tmpdir(),'augment-service-'));
 const calls:string[][]=[];
 try{
  const run=async(exe:string,args:string[])=>{
   calls.push([exe,...args]);
   if(exe==='systemd-analyze')return {stdout:join(root,'xdg/systemd/user')+'\n',status:0};
   if(args.includes('show'))return {stdout:`LoadState=${calls.some(c=>c.includes('daemon-reload'))?'loaded':'not-found'}\nFragmentPath=${calls.some(c=>c.includes('daemon-reload'))?join(root,'xdg/systemd/user/augment.service'):''}\nTransient=no\nUnitFileState=\n`,status:0};
   return {stdout:args.includes('show-user')?'Linger=yes\n':'',status:0};
  };
  await assert.rejects((module as any).installService({cli:'/opt/augment/app/cli.ts',node:process.execPath,data:root,configHome:join(root,'disabled-xdg'),username:'fixture',run,webui:false}),/Service requires webui = true/);
  assert.equal(calls.length,0,'disabled WebUI must not contact the user manager');
  const target=await (module as any).installService({cli:'/opt/augment/app/cli.ts',node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',run});
  assert.match(await readFile(target,'utf8'),/webui/);
  assert(calls.some(c=>c.join(' ')==='systemctl --user is-active --quiet augment.service'));
  const before=await readFile(target,'utf8');
  await assert.rejects((module as any).installService({cli:'/different',node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',run}),/already exists/);
  assert.equal(await readFile(target,'utf8'),before);
 }finally{await rm(root,{recursive:true,force:true});}
});
