"""Stopped-installation mod state migration, shared by updater and runtime.

The data-directory inode is the OS-released migration lock. Conflict means refuse,
never merge. State directories move atomically; a SQLite main/sidecar family is
preflighted together and rolled back on handled errors. Core memory stays put.
"""
import fcntl
import json
import os
from pathlib import Path
import stat
import sys

DIRECTORIES={'password-vault':'private/password-vault','diagnostics':'diagnostics','cortex':'memory/cortex'}
FILES={'a2a':['a2a.db','backchatter.db'],'teach-agent':['teach.db']}


def safe_directory(path):
    if path.is_symlink() or not path.is_dir() or path.stat().st_uid != os.getuid(): raise ValueError('Unsafe mod data directory.')


def migrate(root, name):
    root=Path(root)
    safe_directory(root)
    base=root/'data';base.mkdir(mode=0o700,exist_ok=True);safe_directory(base)
    fd=os.open(base,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        target=base/name
        moves=[]
        legacy=DIRECTORIES.get(name)
        if legacy:
            source=root/legacy
            if source.exists() or source.is_symlink():
                if source.parent.is_symlink():raise ValueError('Unsafe legacy mod data parent.')
                safe_directory(source)
                if target.exists() or target.is_symlink():raise ValueError('Both legacy and current '+name+' data exist; no automatic merge performed.')
                moves.append((source,target))
        else:
            for file in FILES.get(name,[]):
                source=root/'memory'/file;dest=target/file
                family=['','-wal','-shm','-journal']
                if not any(Path(str(source)+s).exists() for s in family):continue
                if source.parent.is_symlink():raise ValueError('Unsafe legacy memory directory.')
                if any(Path(str(dest)+s).exists() or Path(str(dest)+s).is_symlink() for s in family):raise ValueError('Conflicting legacy/current '+name+' database; no merge performed.')
                for suffix in family:
                    src=Path(str(source)+suffix)
                    if not src.exists() and not src.is_symlink():continue
                    if src.is_symlink() or not src.is_file():raise ValueError('Unsafe legacy mod database.')
                    moves.append((src,Path(str(dest)+suffix)))
        # Never move a store still held open by older loaded code. New code uses
        # this same flock; normal native updates migrate their quiescent stage.
        from update_processes import consumers
        for pid in consumers(root) if moves else []:
            proc=Path('/proc')/str(pid)
            try:
                for link in (proc/'fd').iterdir():
                    try:value=os.readlink(link)
                    except FileNotFoundError:continue
                    if any(value==str(src) or value.startswith(str(src)+'/') for src,_ in moves):raise ValueError('Legacy mod data has a live writer; close it normally before migration.')
            except (FileNotFoundError,ProcessLookupError):continue
        completed=[]
        try:
            if not legacy or not moves:
                target.mkdir(mode=0o700,exist_ok=True);safe_directory(target)
            for source,dest in moves:
                source.rename(dest);completed.append((source,dest))
        except BaseException:
            for source,dest in reversed(completed):dest.rename(source)
            raise
        safe_directory(target)
        return str(target)
    finally:os.close(fd)


def migrate_skill_learning(root):
    """Move the complete SQLite family, never combine two histories."""
    root=Path(root);safe_directory(root)
    fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX)
        source=root/'private/skill-learning/changes.db';target=root/'memory/skill-learning.db'
        family=['','-wal','-shm','-journal']
        sources=[Path(str(source)+s) for s in family]
        present=lambda p:p.exists() or p.is_symlink()
        if not any(map(present,sources)):return str(target)
        for parent in (root/'private',source.parent):safe_directory(parent)
        if any(present(Path(str(target)+s)) for s in family):raise ValueError('Conflicting legacy/current skill-learning database; no merge performed.')
        if not present(source):raise ValueError('Orphaned legacy skill-learning SQLite sidecar; original state retained.')
        for path in filter(present,sources):
            if path.is_symlink() or not path.is_file():raise ValueError('Unsafe legacy skill-learning database.')
        from update_processes import consumers
        for pid in {*consumers(root),os.getpid()}:
            try:
                for link in (Path('/proc')/str(pid)/'fd').iterdir():
                    try:value=os.readlink(link)
                    except FileNotFoundError:continue
                    if value in map(str,sources):raise ValueError('Legacy skill-learning database has a live writer; close it normally before migration.')
            except (FileNotFoundError,ProcessLookupError):continue
        target.parent.mkdir(mode=0o700,exist_ok=True);safe_directory(target.parent)
        completed=[]
        try:
            for suffix,path in zip(family,sources):
                if present(path):
                    dest=Path(str(target)+suffix);path.rename(dest);completed.append((path,dest))
            for folder in (source.parent,target.parent):
                directory=os.open(folder,os.O_RDONLY|os.O_DIRECTORY)
                try:os.fsync(directory)
                finally:os.close(directory)
        except BaseException:
            for path,dest in reversed(completed):dest.rename(path)
            raise
        # Retain unknown owner files; remove only the now-empty legacy directory.
        if not any(source.parent.iterdir()):source.parent.rmdir()
        return str(target)
    finally:os.close(fd)


def migrate_existing(root):
    root=Path(root)
    migrate_skill_learning(root)
    for name,legacy in DIRECTORIES.items():
        if (root/legacy).exists() or (root/legacy).is_symlink():migrate(root,name)
    for name,files in FILES.items():
        if any((root/'memory'/file).exists() for file in files):migrate(root,name)


if __name__=='__main__':
    try:
        name=sys.argv[2]
        if name not in {*DIRECTORIES,*FILES,'skill-learning'}:raise ValueError('Unknown legacy mod migration.')
        path=migrate_skill_learning(Path(sys.argv[1])) if name=='skill-learning' else migrate(Path(sys.argv[1]),name)
        print(json.dumps(dict(ok=True,path=path)))
    except Exception as error:print(json.dumps(dict(ok=False,error=str(error))));sys.exit(1)
