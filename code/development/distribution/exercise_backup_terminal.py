"""Real controlling-PTY bash, actual Agent/tool dispatch; synthetic local data."""
import argparse,json,os,pty,select,shutil,signal,subprocess,time,termios
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--source',type=Path,required=True);p.add_argument('--node',required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',action='store_true');p.add_argument('--mode',choices=['success','failure','interrupt','cli'],default='success');a=p.parse_args()
a.out.mkdir(parents=True,exist_ok=False);home=a.out/'home';root=home/'.augment';home.mkdir(mode=0o700)
shutil.copytree(a.source/'app',root/'app',ignore=shutil.ignore_patterns('node_modules','temp','__pycache__'))
deps=a.source/'app/node_modules' if (a.source/'app/node_modules').exists() else a.source/'node_modules'
(root/'app/node_modules').symlink_to(deps.resolve(),target_is_directory=True)
shutil.copytree(a.source/'tools/backup',root/'tools/backup')
for n in ['config','identity','workspace','memory','skills/custom']:(root/n).mkdir(parents=True,exist_ok=True)
(root/'config/augment.toml').write_text('[access]\nlevel=3\n')
(root/'identity/augment.md').write_text('# Synthetic fixture\n');(root/'identity/soul.md').write_text('Name: Fixture\n')
(root/'workspace/sentinel').write_text('whole fixture owner data')
# Slow capture enough to sample foreground ownership and deliver terminal input.
engine=root/'app/backup.py';s=engine.read_text();s=s.replace('listing = entries(root)','time.sleep(1.5)\n    listing = entries(root)');engine.write_text(s)
if a.mode=='failure':(root/'workspace/unsupported').mkdir();os.mkfifo(root/'workspace/unsupported/fifo')
probe=root/'app/pty-probe.ts';probe.write_text('''import {join} from 'node:path';import {Tools} from './tools.ts';import {Skills} from './skills.ts';import {Agent} from './agent.ts';import {gracefulChat} from './update-lifecycle.ts';
const root=process.argv[2];const lifecycle=gracefulChat(root);let result:any,step=0;
const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace'),mods:false,toolRoot:join(root,'tools')});
const execute=tools.execute.bind(tools);tools.execute=async(name,args)=>{result=await execute(name,args);return result;};
const agent=new Agent({tools,personality:'Synthetic fixture',maxSteps:3,provider:{async next(){return step++===0?{kind:'tool',tool:'backup',arguments:{}}:{kind:'reply',message:'Finished.'};}}});
process.on('SIGINT',()=>console.log('INTERRUPT'));process.stdin.setRawMode(true);process.stdin.resume();process.stdout.write('\\x1b[?1000h\\x1b[?1006hREADY\\n');let started=false;
process.stdin.on('data',async d=>{if(!started&&d.toString().includes('b')){started=true;console.log('START '+process.pid);try{await agent.run('Can you back yourself up please?');console.log('RESULT '+JSON.stringify(result));}catch(e){console.log('ERROR '+String(e));}console.log('DONE');}else if(d.toString().includes('q')){process.stdout.write('\\x1b[?1000l\\x1b[?1006l');process.stdin.setRawMode(false);lifecycle.close();process.exit(0);}else console.log('INPUT '+JSON.stringify(d.toString()));});
''')
pid,fd=pty.fork()
if pid==0:
 os.environ.update(HOME=str(home),PS1='PTY_PROMPT> ',TERM='xterm-256color',PYTHONDONTWRITEBYTECODE='1');os.chdir(home);os.execv('/bin/bash',['bash','--noprofile','--norc','-i'])
output=b'';samples=[]
def drain(duration=.1):
 global output
 until=time.monotonic()+duration
 while time.monotonic()<until:
  ready,_,_=select.select([fd],[],[],min(.05,max(0,until-time.monotonic())))
  if ready:
   try:output+=os.read(fd,65536)
   except OSError:return

def until(token,seconds=20):
 end=time.monotonic()+seconds
 while token not in output and time.monotonic()<end:drain()
 assert token in output,(token,output[-3000:])
try:
 until(b'PTY_PROMPT> ');shell_modes=termios.tcgetattr(fd);shell_fg=os.tcgetpgrp(fd)
 command=f"{a.node} {root/'app/cli.ts'} backup" if a.mode=='cli' else f"{a.node} {probe} {root}"
 os.write(fd,command.encode()+b'\n')
 if a.mode!='cli':until(b'READY');active_modes=termios.tcgetattr(fd);active_fg=os.tcgetpgrp(fd);os.write(fd,b'b')
 else:active_modes=None;active_fg=None
 until(b'START ' if a.mode!='cli' else command.encode())
 # Captures the real foreground process group even while the direct child stops.
 for i in range(40):
  drain(.05);samples.append({'foreground':os.tcgetpgrp(fd),'modes':termios.tcgetattr(fd)[:4]})
  if i==6 and a.mode!='cli':os.write(fd,b'\x1b[<64;42;13M\x1b[<19;64;42m')
  if i==8 and a.mode=='interrupt':os.killpg(active_fg,signal.SIGINT)
 if a.baseline:
  assert b'Stopped' in output and any(x['foreground']==shell_fg for x in samples),output[-3000:]
  result=dict(reproduced=True,shellForeground=shell_fg,activeForeground=active_fg,samples=samples,reason='Bash reclaimed controlling terminal after requesting foreground process SIGSTOP')
 else:
  if a.mode=='cli':
   drain(3);assert b'Whole Augment installation backed up' in output,output[-4000:]
  else:
   until(b'DONE',45);assert b'Stopped' not in output,output[-4000:];assert all(x['foreground']==active_fg for x in samples),samples
   assert termios.tcgetattr(fd)==active_modes,'raw modes changed during backup'
   assert b'Backup starting. Destination collection:' in output,output[-4000:]
   if a.mode=='success':
    assert b'"ok":true' in output,output[-4000:]
    phases=[b'Backup starting.',b'Backup: preparing a consistent snapshot',b'Backup: copying whole installation',b'Backup: verifying copied files',b'Backup verified and complete:']
    positions=[output.index(v) for v in phases];assert positions==sorted(positions)
   if a.mode in ('failure','interrupt'):
    assert b'Backup failed:' in output and b'Backup verified and complete:' not in output,output[-4000:]
   if a.mode=='failure':assert b'Unsupported special file' in output,output[-4000:]
   if a.mode=='interrupt':assert b'"ok":false' in output or b'ERROR ' in output,output[-4000:]
   os.write(fd,b'z');until(b'INPUT "z"');os.write(fd,b'q');drain(.5)
  assert os.tcgetpgrp(fd)==shell_fg;assert termios.tcgetattr(fd)==shell_modes,'shell termios not restored'
  os.write(fd,f'{a.node} {root/"app/cli.ts"} --help\n'.encode());until(b'augment backup');drain(.3)
  assert b'Augment is updating.' not in output and b'Stopped' not in output,output[-4000:]
  os.write(fd,b'printf "USABLE_SHELL_OK\\n"\n');until(b'USABLE_SHELL_OK\r\n')
  record=home/'.cache/augment-bootstrap/updating.json';assert not record.exists(),'admission not cleaned'
  result=dict(ok=True,mode=a.mode,shellForeground=shell_fg,activeForeground=active_fg,samples=samples,continuedInput=True,shellModesRestored=True,relaunchNotBlocked=True,liveModel=False)
finally:
 (a.out/'pty.txt').write_bytes(output)
 # Only synthetic local fixture process group; never guest owner processes.
 try:
  fg=os.tcgetpgrp(fd)
  if fg!=pid:os.killpg(fg,signal.SIGCONT);os.killpg(fg,signal.SIGKILL)
 except ProcessLookupError:pass
 try:os.kill(pid,signal.SIGKILL)
 except ProcessLookupError:pass
 os.close(fd);os.waitpid(pid,0)
(a.out/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({k:v for k,v in result.items() if k!='samples'}))
