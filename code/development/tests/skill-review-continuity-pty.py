#!/usr/bin/env python3
"""Two actual normal CLI lifecycles; stock roots + offline provider, no service/model/network."""
import os,sys,json,pty,fcntl,termios,struct,subprocess,time,select,re,sqlite3,shutil
from pathlib import Path
node,product,out=map(Path,sys.argv[1:4]);out.mkdir(parents=True,exist_ok=False)
data=out/'data'
for d in ('config','identity','workspace','skills'): (data/d).mkdir(parents=True,exist_ok=True)
for f in ('augment.md','souloverride.md','user.md'):shutil.copy2(product/'identity'/f,data/'identity'/f)
(data/'identity/soul.md').write_text('# Soul\nName: Continuity\nOffline fixture only.\n')
(data/'config/augment.toml').write_text('webui=false\n[provider]\ntype="codex"\n[access]\nlevel=3\n[skill_learning]\nforeground=false\nbackground=true\n')
(data/'config/mods.toml').write_text('[mods]\nedit-file=true\nrun-command=false\nload-skill=false\nremember=false\nclock=false\n')
provider=r'''import {appendFileSync} from 'node:fs';
export function createProvider(){return {ready:async()=>{},close:async()=>{},next:async input=>{
 appendFileSync(process.env.PROBE_CALLS,JSON.stringify({mode:input.mode??'decision',history:input.history,instructions:input.instructions})+'\n');
 if(input.mode==='dream'){
  const evidence=JSON.parse(input.history[0].content);const correction=JSON.stringify(evidence.transcript).includes('Preserve config folders');
  const body='Owner-taught Minecraft modpack procedure: choose mods, assemble client/server, test startup.'+(correction?' Preserve config folders during updates.':'');
  return {kind:'reply',message:JSON.stringify({changes:[{name:'minecraft-modpack',content:'---\nname: minecraft-modpack\ndescription: Use when assembling an owner Minecraft modpack\n---\n\n'+body+'\n'}]})};
 }
 const last=input.history.findLastIndex(e=>e.role==='user'),user=input.history[last]?.content;
 if(user==='Teach my Minecraft modpack process'){
  const actions=input.history.slice(last).filter(e=>e.role==='tool').length;
  if(actions<9)return {kind:'tool',tool:'not-real',arguments:{}};
  return {kind:'reply',message:'OWNER-PROCESS-ACKNOWLEDGED'};
 }
 return {kind:'reply',message:user==='Preserve config folders during updates.'?'CORRECTION-ACKNOWLEDGED':'NEW-CONVERSATION-REPLY'};
}};}
'''
(out/'provider.mjs').write_text(provider)
(out/'loader.mjs').write_text("import {registerHooks} from 'node:module';import {readFileSync} from 'node:fs';registerHooks({load(url,c,next){if(url.endsWith('/app/providers/index.ts'))return {format:'module',shortCircuit:true,source:readFileSync("+json.dumps(str(out/'provider.mjs'))+",'utf8')};return next(url,c);}});")
env=dict(os.environ,AUGMENT_DATA_DIR=str(data),PROBE_CALLS=str(out/'calls.jsonl'),NODE_OPTIONS='--import='+str(out/'loader.mjs'),TERM='xterm-256color',COLORTERM='truecolor')
checks=[];raw=bytearray();proc=None;master=slave=None

def launch():
 global proc,master,slave,raw,before
 raw=bytearray();master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',30,105,0,0));before=termios.tcgetattr(slave)
 proc=subprocess.Popen([str(node),str(product/'app/cli.ts')],env=env,stdin=slave,stdout=slave,stderr=slave,start_new_session=True)
def drain():
 if select.select([master],[],[],.05)[0]:
  try:raw.extend(os.read(master,131072))
  except OSError:pass
def plain():return re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]','',raw.decode(errors='replace'))
def wait(predicate,label,timeout=20):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  drain()
  if predicate():checks.append(label);return
  if proc.poll() is not None:raise AssertionError('Exited '+str(proc.returncode)+' '+label+'\n'+plain()[-2000:])
 raise AssertionError('Timeout '+label+'\n'+plain()[-2000:])
def send(text):os.write(master,(text+'\r').encode())
def rows(sql):
 path=data/'private/skill-learning/changes.db'
 if not path.exists():return []
 with sqlite3.connect('file:'+str(path)+'?mode=ro',uri=True) as db:return db.execute(sql).fetchall()
def changes():return rows('SELECT session,action,id FROM changes ORDER BY rowid')
def pending():return rows('SELECT DISTINCT e.session FROM evidence e JOIN coverage c ON c.session=e.session WHERE e.seq>c.reviewed')
def stop(label):
 send('/exit');proc.wait(timeout=10)
 for _ in range(4):drain()
 assert proc.returncode==0 and termios.tcgetattr(slave)==before
 (out/(label+'.raw')).write_bytes(raw);os.close(master);os.close(slave)
try:
 launch();wait(lambda:'YOU ›' in plain(),'normal source/extracted prompt')
 send('Teach my Minecraft modpack process');wait(lambda:'Created skill: minecraft-modpack' in plain() and not pending(),'create after exactly10 reply preparations')
 assert len(changes())==1;origin=changes()[0][0]
 send('Preserve config folders during updates.');wait(lambda:'CORRECTION-ACKNOWLEDGED' in plain(),'later under10 correction delivered')
 assert pending()==[(origin,)];stop('before-close');assert len(changes())==1;checks.append('close before quiet leaves durable originating pending coverage')
 launch();wait(lambda:'YOU ›' in plain(),'fresh normal launch no owner/model task replay')
 wait(lambda:len(changes())==2 and not pending(),'next normal launch resumes closed conversation after quiet',timeout=22)
 assert changes()[1][0]==origin and changes()[1][1]=='Updated';assert 'Preserve config folders' in (data/'skills/custom/minecraft-modpack/SKILL.md').read_text();checks.append('updated original skill, no duplicate save')
 send('Neutral new conversation');wait(lambda:'NEW-CONVERSATION-REPLY' in plain(),'new conversation stays ordinary')
 stop('after-restart')
 calls=[json.loads(line) for line in (out/'calls.jsonl').read_text().splitlines()];reviews=[r for r in calls if r['mode']=='dream'];assert len(reviews)==2
 assert len([c for c in calls if c['mode']=='decision' and next((e['content'] for e in reversed(c['history']) if e['role']=='user'),None)=='Teach my Minecraft modpack process'])==10
 new=calls[-1];assert new['mode']=='decision';assert 'skill_change_receipts' not in json.dumps(new['history']);assert 'minecraft-modpack' in new['instructions'];checks.append('origin receipts do not leak to fresh conversation; updated skill catalog visible')
 (out/'result.json').write_text(json.dumps({'offline':True,'product':str(product),'checks':checks,'count':len(checks),'reviewCalls':len(reviews),'changes':changes()},indent=2)+'\n');print(json.dumps({'passed':len(checks),'result':str(out/'result.json')}))
finally:
 if proc is not None and proc.poll() is None:
  proc.kill();proc.wait(timeout=5)
