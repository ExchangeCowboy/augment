#!/usr/bin/env python3
"""Owner-confirmed scoped reset. Never signals consumers or traverses external links."""
import contextlib,json,os,re,shutil,sqlite3,stat,sys
from pathlib import Path
from backup import admission,RUNTIME
from update_processes import consumers
SIDECARS=('', '-wal','-shm','-journal')

def plain_directory(path):
 s=path.lstat()
 if not stat.S_ISDIR(s.st_mode) or path.resolve()!=path or s.st_uid!=os.getuid():raise ValueError('Reset requires an owned directory without symlink traversal: '+str(path))

def exists(path):return os.path.lexists(path)

def checked(root,relative):
 path=root/relative
 current=root
 for part in Path(relative).parts[:-1]:
  current=current/part
  if exists(current):plain_directory(current)
 return path

def paths(root,scope):
 out=[]
 def add(name):
  checked(root,name)
  if exists(root/name):out.append(name)
 def database(name):
  for suffix in SIDECARS:add(name+suffix)
 if scope in ('memory','all'):
  for name in ['memory/mainmemory.db','memory/skill-learning.db','private/skill-learning/changes.db']:database(name)
  for name in ['memory/corememory.md','memory/unfinished.md','skills/custom','data/cortex','memory/cortex','private/skill-learning']:add(name)
 if scope in ('identity','all'):add('identity')
 if scope=='all':
  for name in ['workspace','data/a2a','data/teach-agent','data/diagnostics','diagnostics','app/metrics','app/logs']:add(name)
  for folder in ['memory','app/temp']:
   directory=root/folder
   if exists(directory):
    plain_directory(directory)
    for child in directory.iterdir():
     rel=str(child.relative_to(root))
     if rel=='memory/webui':
      plain_directory(child)
      for item in child.iterdir():
       name=str(item.relative_to(root))
       if item.name not in ('widgets.json','effects.json') and not any(name==lock+s for lock in RUNTIME for s in SIDECARS):add(name)
     elif not any(rel==lock+s for lock in RUNTIME for s in SIDECARS):add(rel)
 # Keep parents only once. Coordination databases are never removed while held.
 return sorted({p for p in out if not any(p.startswith(q+'/') for q in out if p!=q)})

def preflight(root,scope):
 plain_directory(root)
 if root in (Path('/'),Path.home().resolve()):raise ValueError('Refusing a home/filesystem root reset.')
 main=checked(root,'config/augment.toml')
 if not main.is_file() or main.is_symlink():raise ValueError('Unrecognized Augment data root; config/augment.toml is required.')
 # Directory destinations must be local owned directories, not external mounts/links.
 for name in (['identity'] if scope=='identity' else ['skills/custom','data/cortex','memory/cortex','private/skill-learning']+(['identity'] if scope=='all' else []))+(['workspace','data/a2a','data/teach-agent','data/diagnostics','diagnostics','app/metrics','app/logs'] if scope=='all' else []):
  p=checked(root,name)
  if exists(p):plain_directory(p)
 plan=paths(root,scope)
 # Mounted directories may expose data outside this application's ownership even
 # without symlinks (including same-device bind mounts). Refuse before deletion.
 mounts=[Path(re.sub(r'\\([0-7]{3})',lambda m:chr(int(m[1],8)),line.split()[4])) for line in Path('/proc/self/mountinfo').read_text().splitlines()]
 for name in plan:
  target=root/name
  if target.is_dir() and not target.is_symlink() and any(target==m or target in m.parents for m in mounts):raise ValueError('Reset refuses a mounted deletion target; no external mount is removed.')
 return plan

@contextlib.contextmanager
def quiescent(root):
 found=consumers(root)
 if found:raise ValueError('Reset refused: Augment data is in use (PID '+', '.join(map(str,sorted(found)))+'). Close owner sessions and stop services normally; nothing was reset.')
 held=[]
 try:
  for name in sorted(RUNTIME):
   p=checked(root,name)
   if not exists(p):continue
   if p.is_symlink() or not p.is_file():raise ValueError('Unsafe coordination database; nothing was reset.')
   db=sqlite3.connect(p.as_uri()+'?mode=rw',uri=True,timeout=0);held.append(db)
   db.execute('BEGIN IMMEDIATE')
   if name.endswith('a2a-sessions.db'):
    tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if any(table in tables and db.execute('SELECT 1 FROM '+table+' LIMIT 1').fetchone() for table in ['owners','worker']):raise ValueError('Reset refused: active or uncertain owner/worker lease. Reconcile it through supported owner controls; no lease was removed.')
  if consumers(root):raise ValueError('Reset refused: a consumer appeared during admission; nothing was reset.')
  yield
 finally:
  for db in reversed(held):db.rollback();db.close()

def remove(root,relative):
 # CPython's fd-based rmtree unlinks child symlinks instead of following them.
 if not shutil.rmtree.avoids_symlink_attacks:raise ValueError('Safe directory removal is unavailable on this platform.')
 fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:
  parts=Path(relative).parts
  for part in parts[:-1]:
   nextfd=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd);os.close(fd);fd=nextfd
  try:s=os.stat(parts[-1],dir_fd=fd,follow_symlinks=False)
  except FileNotFoundError:return
  if stat.S_ISDIR(s.st_mode):shutil.rmtree(parts[-1],dir_fd=fd)
  else:os.unlink(parts[-1],dir_fd=fd)
  os.fsync(fd)
 finally:os.close(fd)

def identity_defaults(product,root):
 defaults=product/'app/identity-defaults'
 if not defaults.exists():
  if root==product or not (product/'development/install-local.ts').is_file():raise ValueError('Stock identity defaults unavailable; repair the installation before resetting identity.')
  defaults=product/'identity'
 plain_directory(defaults)
 result={}
 for p in defaults.iterdir():
  if p.is_symlink() or not p.is_file():raise ValueError('Invalid stock identity default.')
  result[p.name]=p.read_bytes()
 if not result:raise ValueError('Stock identity defaults are empty.')
 return result

def main():
 if len(sys.argv)!=4 or sys.argv[2] not in ('memory','identity','all'):raise ValueError('Usage: augment reset memory|identity|all')
 root=Path(sys.argv[1]).absolute();scope=sys.argv[2];product=Path(sys.argv[3]).resolve()
 plan=preflight(root,scope);defaults=identity_defaults(product,root) if scope in ('identity','all') else None
 if not os.isatty(0) or not os.isatty(1):raise ValueError('Reset requires direct owner confirmation in an interactive terminal. No --yes bypass.')
 # Node's execve can hand off a nonblocking stdin; restore blocking terminal reads.
 os.set_blocking(0,True)
 print('Reset '+scope+' in '+str(root)+'.')
 print({'memory':'Delete conversation mainmemory, custom skills, Cortex and pending learning/review state, including SQLite companions. WebUI metadata/drafts/media/activity and metrics stay.', 'identity':'Replace identity/ with release defaults only.', 'all':'Reset memory and identity; delete owned workspace files, WebUI conversation/draft/media/activity, metrics/logs/temp data and A2A/teaching history.'}[scope])
 print('Retain ALL settings (including name/location/onboarding, widgets/effects), credentials/vault, backups, installed code and provider runtimes. No secure-erasure claim; backups may retain copies.')
 if input('Type reset '+scope+' to confirm (anything else cancels): ').strip()!='reset '+scope:print('Reset cancelled; nothing deleted.');return
 deleted=[]
 with admission(root),quiescent(root):
  plan=preflight(root,scope)
  try:
   for name in plan:remove(root,name);deleted.append(name)
   if defaults is not None:
    (root/'identity').mkdir(mode=0o700,exist_ok=True)
    directory=os.open(root/'identity',os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
     for name,content in defaults.items():
      fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=directory)
      with os.fdopen(fd,'wb') as f:f.write(content);f.flush();os.fsync(f.fileno())
     os.fsync(directory)
    finally:os.close(directory)
   if scope=='all':
    (root/'workspace').mkdir(mode=0o700,exist_ok=True);plain_directory(root/'workspace')
  except Exception as error:
   print(json.dumps({'ok':False,'scope':scope,'deleted':deleted,'error':'Reset incomplete; inspect the listed paths before retrying. '+type(error).__name__}),file=sys.stderr);raise
 print(json.dumps({'ok':True,'scope':scope,'deleted':deleted,'settings_retained':True,'credentials_retained':True,'fresh_session_required':True}))
if __name__=='__main__':
 try:main()
 except (Exception,KeyboardInterrupt) as e:print('Reset failed: '+str(e),file=sys.stderr);sys.exit(1)
