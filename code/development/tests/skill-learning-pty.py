#!/usr/bin/env python3
"""Real sized PTY, offline provider seam only; no live model/fleet access."""
import os,sys,json,pty,fcntl,termios,struct,subprocess,time,select,re,sqlite3,shutil
from pathlib import Path
node,product,out=map(Path,sys.argv[1:4]);out.mkdir(parents=True,exist_ok=False)
data=out/'data';(data/'config').mkdir(parents=True);(data/'identity').mkdir();(data/'workspace').mkdir();(data/'skills/legacy-owner/references').mkdir(parents=True)
(data/'skills/legacy-owner/SKILL.md').write_text('---\nname: legacy-owner\ndescription: Owner procedure\n---\n\nPreserve supporting files.\n')
(data/'skills/legacy-owner/references/notes.md').write_text('owner supporting bytes')
for file in ['augment.md','souloverride.md','user.md']:shutil.copy2(product/'identity'/file,data/'identity'/file)
(data/'identity/soul.md').write_text('# Soul\nName: Márin 🦉\nAn isolated offline fixture.\n')
(data/'config/augment.toml').write_text('# PTY OWNER COMMENT\nwebui=false\n[provider]\ntype="codex"\n[skill_learning]\nforeground=false\nbackground=true\n[access]\nlevel=3\n')
(data/'config/mods.toml').write_text('[mods]\nload-skill=true\nedit-file=true\nrun-command=false\nremember=false\nclock=false\n')
fixture=r'''import {appendFileSync} from 'node:fs';
let rounds=0;
const skill=body=>'---\nname: pty-learned\ndescription: Use when repeating the PTY procedure\n---\n\n'+body+'\n';
export function createProvider(){return {ready:async()=>{},close:async()=>{},next:async input=>{
 appendFileSync(process.env.PROBE_CALLS,JSON.stringify({mode:input.mode??'decision',history:input.history,instructions:input.instructions,tools:input.tools})+'\n');
 if(input.mode==='dream'){rounds++;return {kind:'reply',message:JSON.stringify({changes:[{name:'pty-learned',content:skill(rounds===1?'Inspect actual terminal state before continuing.':'Inspect actual terminal state; preserve config folders during modpack updates.')} ]})};}
 const user=input.history.findLast(e=>e.role==='user')?.content??'';
 if(user.includes('Begin owner-requested personal onboarding'))return {kind:'reply',message:'I can automatically create and improve reusable skills as we work together. Keep it on?'};
 if(user==='no learning'){return {kind:'reply',message:'Review this proposal:\n```augment-onboarding\n'+JSON.stringify({soul:'# Soul\nName: Juniper\nOffline agreed identity.',user:'# User\nOffline fixture owner.',skill_learning:{foreground:false,background:false}})+'\n```'};}
 if(user.startsWith('learn')){const last=input.history.findLastIndex(e=>e.role==='user');const tools=input.history.slice(last).filter(e=>e.role==='tool'&&e.content.includes('load-skill')).length;if(tools<9)return {kind:'tool',tool:'load-skill',arguments:{name:'legacy-owner'}};input.onReplyPreview?.('Completed offline foreground work.');return {kind:'reply',message:'Completed offline foreground work.'};}
 const evidence=input.history.filter(e=>e.role==='tool').map(e=>{try{return JSON.parse(e.content);}catch{return null;}}).find(e=>e?.name==='skill_change_receipts');
 if(user==='what changed'){const changes=[...(evidence?.data?.recentChanges??[]),...(evidence?.data?.newChanges??[])];const last=changes.at(-1);return {kind:'reply',message:last?'Committed '+last.action+' skill '+last.name+': '+last.summary:'No skill receipt was supplied.'};}
 return {kind:'reply',message:'Offline ordinary conversation; nothing to save.'};
}};}
'''
(out/'provider.mjs').write_text(fixture)
(out/'loader.mjs').write_text("import {registerHooks} from 'node:module';import {readFileSync} from 'node:fs';registerHooks({load(url,c,next){if(url.endsWith('/app/providers/index.ts'))return {format:'module',shortCircuit:true,source:readFileSync("+json.dumps(str(out/'provider.mjs'))+",'utf8')};return next(url,c);}});")
master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',32,100,0,0));before=termios.tcgetattr(slave)
env=dict(os.environ,AUGMENT_DATA_DIR=str(data),PROBE_CALLS=str(out/'calls.jsonl'),TERM='xterm-256color',COLORTERM='truecolor',NODE_OPTIONS='--import='+str(out/'loader.mjs'))
proc=subprocess.Popen([str(node),str(product/'app/cli.ts')],stdin=slave,stdout=slave,stderr=slave,env=env,start_new_session=True)
raw=bytearray();checks=[]
def drain(timeout=.1):
 ready,_,_=select.select([master],[],[],timeout)
 if ready:
  try:raw.extend(os.read(master,131072))
  except OSError:pass
def plain():return re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]','',raw.decode(errors='replace'))
def wait(predicate,label,timeout=20):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  drain()
  if predicate():checks.append(label);return
  if proc.poll() is not None:raise AssertionError('CLI exited '+str(proc.returncode)+' while '+label+'\n'+plain()[-3000:])
 raise AssertionError('Timeout '+label+'\n'+plain()[-3000:])
def send(s):os.write(master,(s+'\r').encode());time.sleep(.05)
def changes():
 path=data/'private/skill-learning/changes.db'
 if not path.exists():return []
 with sqlite3.connect('file:'+str(path)+'?mode=ro',uri=True) as db:return db.execute('select action,summary,session from changes order by rowid').fetchall()
try:
 wait(lambda:'Márin 🦉' in plain() and 'YOU ›' in plain(),'configured name at actual prompt')
 assert (data/'skills/custom/legacy-owner/references/notes.md').read_text()=='owner supporting bytes';checks.append('startup migrates complete owner package')
 send('learn first');wait(lambda:len(changes())==1 and 'Created skill: pty-learned' in plain(),'post-response background create')
 assert plain().index('Completed offline foreground work.')<plain().index('Created skill: pty-learned');checks.append('foreground response precedes notice')
 send('what changed');wait(lambda:'Committed Created skill pty-learned:' in plain(),'next provider decision explains actual committed receipt')
 send('Preserve config folders during modpack updates.');wait(lambda:len(changes())==2,'under10 correction gets universal15s quiet update',timeout=22)
 assert changes()[1][0]=='Updated';assert len(list((data/'skills/custom').glob('pty-learned/SKILL.md')))==1;checks.append('update not duplicate')
 send('what changed');wait(lambda:'Committed Updated skill pty-learned:' in plain(),'updated receipt is model input')
 send('/onboarding');wait(lambda:'Keep it on?' in plain(),'conversational onboarding question')
 send('no learning');wait(lambda:'Nothing saved yet' in plain(),'reviewed proposal not a direct write')
 assert 'background=true' in (data/'config/augment.toml').read_text();checks.append('proposal leaves actual booleans intact')
 send('/onboarding confirm');wait(lambda:'Onboarding durably complete' in plain(),'owner confirmation saves')
 assert 'foreground=false' in (data/'config/augment.toml').read_text();assert 'background=false' in (data/'config/augment.toml').read_text();assert '# PTY OWNER COMMENT' in (data/'config/augment.toml').read_text();assert '# Automatic reusable' in (data/'config/augment.toml').read_text();checks.append('actual config booleans and comments survive')
 send('ordinary');wait(lambda:'Offline ordinary conversation; nothing to save.' in plain() and '♗ Juniper' in plain(),'name refreshed after onboarding and ordinary turn')
 assert '♗ Juniper' in plain();checks.append('reply identity refreshed without erasing scrollback')
 # Real navigation and live resize, preserving prior retained history/status.
 os.write(master,b'\x1b[5~\x1b[6~');fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',24,55,0,0));os.kill(proc.pid,28);time.sleep(.2);drain();checks.append('actual PTY navigation and resize survived')
 send('/exit');proc.wait(timeout=10)
 for _ in range(5):drain(.02)
 assert proc.returncode==0;assert termios.tcgetattr(slave)==before;checks.append('clean exit restores terminal attributes')
 calls=[json.loads(line) for line in (out/'calls.jsonl').read_text().splitlines()];reviews=[c for c in calls if c['mode']=='dream'];assert len(reviews)==2;assert all(c['tools']==[] for c in reviews);checks.append('two isolated no-tools reviews including quiet correction, zero redundant/disabled calls')
 assert all('pty-learned' in c['history'][0]['content'] for c in calls if any(e['role']=='user' and e['content']=='what changed' for e in c['history']) and c['mode']=='decision');checks.append('captured provider requests include runtime skill evidence')
 (out/'result.json').write_text(json.dumps({'offline':True,'product':str(product),'checks':checks,'count':len(checks),'providerCalls':len(calls),'reviewCalls':len(reviews),'changes':changes()},indent=2)+'\n')
 print(json.dumps({'passed':len(checks),'offline':True,'product':str(product),'results':str(out/'result.json')}))
finally:
 (out/'terminal.raw').write_bytes(raw)
 if proc.poll() is None:
  proc.terminate()
  try:proc.wait(timeout=5)
  except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
 os.close(master);os.close(slave)
