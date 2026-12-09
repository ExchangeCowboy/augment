"""Focused filesystem recovery regressions; all data is synthetic and isolated."""
import contextlib
import errno
import importlib.util
import json
import os
import pty
from pathlib import Path
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

APP = Path(os.environ['AUGMENT_TEST_PRODUCT']) / 'app' if os.environ.get('AUGMENT_TEST_PRODUCT') else Path(__file__).resolve().parents[2] / 'app'
sys.path.insert(0, str(APP))
spec = importlib.util.spec_from_file_location('augment_backup', APP / 'backup.py')
b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)


class Recovery(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix='augment-recovery-test-', dir=os.environ['TMPDIR']))
        self.home = self.work / 'home'; self.home.mkdir(mode=0o700)
        self.env = patch.dict(os.environ, {'HOME': str(self.home), 'PYTHONDONTWRITEBYTECODE': '1'})
        self.env.start(); self.root = self.home / '.augment'
        for folder in ['app/node_modules/test','app/temp','identity','config','memory','workspace','mods/custom','skills/custom/example/assets','data/password-vault']:
            (self.root / folder).mkdir(mode=0o700, parents=True, exist_ok=True)
        for name, content in {'app/cli.ts':'old code', 'app/node_modules/test/index.js':'dependency', 'config/augment.toml':'[access]\nlevel=5\n', 'identity/augment.md':'# Augment\n', 'identity/soul.md':'Name: FixtureAgent\n', 'workspace/owner':'owner data', 'mods/custom/code.py':'custom mod', 'skills/custom/example/assets/guide.txt':'supporting asset', 'data/password-vault/key':'synthetic-secret-key'}.items():
            (self.root/name).write_text(content); (self.root/name).chmod(0o600)
        executable = self.root/'workspace/execute'; executable.write_text('#!/bin/sh\nexit 0\n'); executable.chmod(0o751)
        db=sqlite3.connect(self.root/'memory/mainmemory.db');db.execute('pragma journal_mode=wal');db.execute('create table facts(v)');db.execute('insert into facts values(42)');db.commit();db.close()
        b.AGENT_NAME='FixtureAgent'

    def tearDown(self):
        self.env.stop();shutil.rmtree(self.work)

    def request(self, operation='backup', location=None, **extra):
        request=dict(root=str(self.root),operation=operation,name='FixtureAgent');request.update(extra)
        if location is not None: request['location']=str(location)
        done=subprocess.run(['/usr/bin/python3',str(APP/'backup.py')],input=json.dumps(request)+'\n',capture_output=True,text=True,timeout=25,cwd='/')
        self.assertNotIn('synthetic-secret-key',done.stdout+done.stderr)
        return done,json.loads(done.stdout.strip().split('\n')[-1])

    def save(self, parent=None):
        done,result=self.request(location=parent);self.assertEqual(done.returncode,0,result)
        return Path(result['path'])

    def test_live_capture_guards_snapshot_acquisition_before_initial_stamp(self):
        self.snapshot_acquisition_race(write_before_stamp=True)

    def test_live_capture_refuses_wal_commit_between_guard_and_snapshot_pin(self):
        self.snapshot_acquisition_race(write_before_stamp=False)

    def snapshot_acquisition_race(self,write_before_stamp):
        path=self.root/'memory/generation.db';text=self.root/'workspace/generation'
        with contextlib.closing(sqlite3.connect(path)) as writer:
            writer.execute('pragma journal_mode=wal');writer.execute('pragma wal_autocheckpoint=0')
            writer.execute('create table generation(v)');writer.execute('insert into generation values(1)');writer.commit()
            text.write_text('1')
            original=b.source_stamp;calls=0
            def scheduled_stamp(root):
                nonlocal calls
                calls+=1
                if calls==1:
                    baseline=None if write_before_stamp else original(root)
                    # Only schedule a real separate-connection commit at the reviewer's
                    # exact boundary; snapshot, copy, stamps and validation stay real.
                    with contextlib.closing(sqlite3.connect(path)) as concurrent:
                        concurrent.execute('update generation set v=2');concurrent.commit()
                    if write_before_stamp:text.write_text('2')
                    if baseline is not None:return baseline
                return original(root)
            result=None;refusal=None
            with patch.object(b,'source_stamp',side_effect=scheduled_stamp):
                try:result=b.backup(self.root,None,0,live=True)
                except ValueError as error:refusal=str(error)
            with contextlib.closing(sqlite3.connect(path)) as current:
                self.assertEqual(current.execute('select v from generation').fetchone()[0],2)
            self.assertEqual(text.read_text(),'2' if write_before_stamp else '1');self.assertGreaterEqual(calls,1)
            if not write_before_stamp:self.assertIsNotNone(refusal,'WAL commit after the guard must refuse publication')
            if refusal is not None:
                self.assertIn('changed during snapshot capture',refusal)
                self.assertEqual(list((self.root/'backup').iterdir()),[])
                print('snapshot-acquisition regression: real generation-2 commit refused; no snapshot published',flush=True)
            else:
                self.assertTrue(result['ok']);folder=Path(result['path']);b.validate(folder)
                with contextlib.closing(sqlite3.connect(folder/'memory/generation.db')) as copied:
                    generation=copied.execute('select v from generation').fetchone()[0]
                file_generation=(folder/'workspace/generation').read_text()
                print(json.dumps({'ok':result['ok'],'published':True,'validate':'passed','backup_db':generation,'backup_file':file_generation,'live_db':2,'source_stamp_calls':calls}),flush=True)
                self.assertEqual(str(generation),file_generation,'published mixed DB/file generations after snapshot acquisition race')

    def test_live_capture_initializes_sidecars_without_losing_committed_wal(self):
        # Cold mainmemory.db has no sidecars; an orphaned WAL and an open writer
        # exercise both other real SQLite layouts in the same stable capture.
        cold=self.root/'memory/mainmemory.db';self.assertFalse(Path(str(cold)+'-wal').exists())
        orphan=self.root/'memory/orphan.db'
        producer='import sqlite3,os,sys;c=sqlite3.connect(sys.argv[1]);c.executescript("pragma journal_mode=wal; pragma wal_autocheckpoint=0; create table x(v); insert into x values(73);");c.commit();os._exit(0)'
        subprocess.run([sys.executable,'-c',producer,str(orphan)],check=True)
        self.assertTrue(Path(str(orphan)+'-wal').exists())
        active=self.root/'memory/active.db'
        with contextlib.closing(sqlite3.connect(active)) as writer:
            writer.executescript('pragma journal_mode=wal; pragma wal_autocheckpoint=0; create table x(v); insert into x values(91);');writer.commit()
            with patch.object(b,'frozen',side_effect=AssertionError('live backup must not suspend chat')):
                result=b.backup(self.root,None,0,live=True)
            folder=Path(result['path']);b.validate(folder)
            for name,value in [('orphan.db',73),('active.db',91)]:
                with contextlib.closing(sqlite3.connect(folder/'memory'/name)) as copied:
                    self.assertEqual(copied.execute('select v from x').fetchone()[0],value)
                self.assertFalse((folder/'memory'/(name+'-wal')).exists())
            with contextlib.closing(sqlite3.connect(folder/'memory/mainmemory.db')) as copied:
                self.assertEqual(copied.execute('select v from facts').fetchone()[0],42)

    def test_live_capture_refuses_concurrent_mutation_even_with_restored_mtime(self):
        original=b.capture
        target=self.root/'workspace/owner'
        before=target.stat()
        def changed(root,stage,readers=None):
            result=original(root,stage,readers)
            target.write_text('changed!!!')
            os.utime(target,ns=(before.st_atime_ns,before.st_mtime_ns))
            return result
        with patch.object(b,'capture',side_effect=changed):
            with self.assertRaisesRegex(ValueError,'changed during snapshot capture'):
                b.backup(self.root,None,0,live=True)
        self.assertFalse(list((self.root/'backup').iterdir()),'uncertain capture published an archive or left a stage')

    def test_live_capture_verifies_sqlite_without_freezing_and_omits_process_receipts(self):
        jobs=self.root/'app/temp/command-jobs';jobs.mkdir();(jobs/'synthetic.json').write_text('runtime-only receipt')
        with patch.object(b,'frozen',side_effect=AssertionError('live backup must not suspend chat')):
            result=b.backup(self.root,None,0,live=True)
        folder=Path(result['path']);b.validate(folder)
        self.assertFalse((folder/'app/temp/command-jobs').exists())
        with sqlite3.connect(folder/'memory/mainmemory.db') as db:
            self.assertEqual(db.execute('select * from facts').fetchall(),[(42,)])

    def test_whole_installation_round_trip_preserves_collection_modes_and_version(self):
        folder=self.save();m=b.validate(folder)
        self.assertRegex(folder.name,r'^FixtureAgent-\d{8}-\d{4}$')
        self.assertEqual(folder.stat().st_mode&0o777,0o700)
        self.assertFalse((folder/'backup').exists())
        self.assertEqual((folder/'workspace/execute').stat().st_mode&0o777,0o751)
        for name in ['app/node_modules/test/index.js','mods/custom/code.py','skills/custom/example/assets/guide.txt','data/password-vault/key']:
            self.assertEqual((folder/name).read_bytes(),(self.root/name).read_bytes())
        (self.root/'app/cli.ts').write_text('new code');(self.root/'workspace/owner').write_text('new data')
        done,result=self.request('restore',folder);self.assertEqual(done.returncode,0,result)
        self.assertTrue(result['freshChatRequired']);self.assertEqual((self.root/'app/cli.ts').read_text(),'old code')
        self.assertTrue(folder.is_dir());self.assertEqual((Path(result['rollback'])/'workspace/owner').read_text(),'new data')
        db=sqlite3.connect(self.root/'memory/mainmemory.db');self.assertEqual(db.execute('pragma integrity_check').fetchone(),('ok',));self.assertEqual(db.execute('select * from facts').fetchall(),[(42,)]);db.close()

    def test_skill_learning_wal_migration_backup_restore_and_pending_records(self):
        from mod_data import migrate_skill_learning
        old=self.root/'private/skill-learning/changes.db';old.parent.mkdir(parents=True,mode=0o700);(self.root/'private').chmod(0o700)
        producer="""import sqlite3,os,sys
c=sqlite3.connect(sys.argv[1]);c.executescript('pragma journal_mode=wal; pragma wal_autocheckpoint=0; create table changes(id,delivered); insert into changes values("receipt",0); create table coverage(session,reviewed,plan); insert into coverage values("origin",0,"pending plan"); create table evidence(seq,entry); insert into evidence values(1,"pending correction"); create table prepared(id,receipt); insert into prepared values("prepared","recover me"); create table reviews(id,usage); insert into reviews values("review","usage"); create table counters(session,iterations); insert into counters values("origin",7);');c.commit();os._exit(0)
"""
        subprocess.run([sys.executable,'-c',producer,str(old)],check=True)
        paths=[old,Path(str(old)+'-wal'),Path(str(old)+'-shm')];before=[p.read_bytes() for p in paths]
        (old.parent/'owner-note').write_text('retain unknown files')
        current=Path(migrate_skill_learning(self.root));self.assertEqual(current,self.root/'memory/skill-learning.db')
        self.assertEqual([Path(str(current)+s).read_bytes() for s in ('','-wal','-shm')],before)
        self.assertEqual((old.parent/'owner-note').read_text(),'retain unknown files')
        self.assertFalse(old.exists());self.assertEqual(migrate_skill_learning(self.root),str(current))
        folder=self.save();self.assertFalse((folder/'memory/skill-learning.db-wal').exists())
        tables=['changes','coverage','evidence','prepared','reviews','counters']
        def rows(path):
            with contextlib.closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('pragma integrity_check').fetchall(),[('ok',)])
                return {t:db.execute('select * from '+t).fetchall() for t in tables}
        expected=rows(current);self.assertEqual(rows(folder/'memory/skill-learning.db'),expected)
        with contextlib.closing(sqlite3.connect(current)) as db:
            db.execute('delete from evidence');db.commit()
        done,result=self.request('restore',folder);self.assertEqual(done.returncode,0,result)
        self.assertEqual(rows(current),expected);self.assertFalse(old.exists())

    def test_skill_learning_live_orphan_conflict_and_handled_move_failure(self):
        from mod_data import migrate_skill_learning
        old=self.root/'private/skill-learning/changes.db';old.parent.mkdir(parents=True,mode=0o700);(self.root/'private').chmod(0o700)
        db=sqlite3.connect(old);db.execute('pragma journal_mode=wal');db.execute('create table marker(v)');db.commit()
        with self.assertRaisesRegex(ValueError,'live writer'):migrate_skill_learning(self.root)
        db.close()
        # Deterministic sidecar bytes prove all-family preflight and handled rollback.
        wal=Path(str(old)+'-wal');wal.write_bytes(b'fixture sidecar');before=old.read_bytes()
        original=Path.rename
        def fail_sidecar(source,target):
            if source==wal:raise OSError(errno.ENOSPC,'synthetic migration fault')
            return original(source,target)
        with patch.object(Path,'rename',fail_sidecar):
            with self.assertRaises(OSError):migrate_skill_learning(self.root)
        self.assertEqual(old.read_bytes(),before);self.assertEqual(wal.read_bytes(),b'fixture sidecar');self.assertFalse((self.root/'memory/skill-learning.db').exists())
        old.unlink()
        with self.assertRaisesRegex(ValueError,'Orphaned'):migrate_skill_learning(self.root)
        self.assertEqual(wal.read_bytes(),b'fixture sidecar')

    def test_explicit_parent_and_safe_fallback_name(self):
        parent=self.work/'external';parent.mkdir(mode=0o755)
        done,result=self.request(location=parent,name='../../ unsafe / name');self.assertEqual(done.returncode,0,result)
        self.assertEqual(Path(result['path']).parent,parent)
        self.assertNotIn('..',Path(result['path']).name)

    def test_busy_recent_and_collision_never_overwrite(self):
        folder=self.save();done,result=self.request();self.assertNotEqual(done.returncode,0);self.assertEqual(result['error'],b.BUSY)
        for recent in (self.home/'.cache/augment-bootstrap').glob('backup-*.json'):recent.write_text('{"time":0}')
        done,result=self.request();self.assertNotEqual(done.returncode,0);self.assertEqual(result['error'],b.BUSY);self.assertTrue(folder.is_dir())
        with b.admission(self.root):
            done,result=self.request();self.assertNotEqual(done.returncode,0);self.assertEqual(result['error'],b.BUSY)
            self.assertTrue((self.home/'.cache/augment-bootstrap/updating.json').exists())

    def test_recursive_and_linked_destination_refused(self):
        for parent in [self.root,self.root/'workspace/backups']:
            done,result=self.request(location=parent);self.assertNotEqual(done.returncode,0)
        alias=self.work/'alias';alias.symlink_to(self.work,target_is_directory=True)
        done,result=self.request(location=alias/'backups');self.assertNotEqual(done.returncode,0)

    def test_external_links_are_links_and_sockets_locks_not_restored(self):
        outside=self.work/'outside';outside.write_text('outside content');(self.root/'workspace/link').symlink_to(outside)
        (self.root/'app/temp/skill-review-lock.db').write_text('active runtime coordination')
        import socket
        sock=socket.socket(socket.AF_UNIX)
        try:
            # AF_UNIX limits the address string, not the fixture's filesystem path.
            # Bind relative to its owned directory, then restore cwd before the backup.
            cwd=os.open('.',os.O_RDONLY)
            try:
                os.chdir(self.root/'app/temp');sock.bind('control.sock')
            finally:os.fchdir(cwd);os.close(cwd)
            folder=self.save()
        finally:sock.close()
        self.assertTrue((folder/'workspace/link').is_symlink());self.assertEqual(os.readlink(folder/'workspace/link'),str(outside))
        self.assertEqual(b.validate(folder)['externalLinks'],['workspace/link'])
        self.assertFalse((folder/'app/temp/control.sock').exists());self.assertFalse((folder/'app/temp/skill-review-lock.db').exists())

    def test_committed_uncheckpointed_wal_uses_sqlite_snapshot(self):
        path=self.root/'memory/wal.db'
        producer='import sqlite3,os,sys;c=sqlite3.connect(sys.argv[1]);c.execute("pragma journal_mode=wal");c.execute("pragma wal_autocheckpoint=0");c.execute("create table x(v)");c.execute("insert into x values(73)");c.commit();os._exit(0)'
        subprocess.run(['/usr/bin/python3','-c',producer,str(path)],check=True)
        self.assertTrue(Path(str(path)+'-wal').exists());folder=self.save();self.assertFalse((folder/'memory/wal.db-wal').exists())
        db=sqlite3.connect(folder/'memory/wal.db');self.assertEqual(db.execute('select * from x').fetchall(),[(73,)]);self.assertEqual(db.execute('pragma integrity_check').fetchone(),('ok',));db.close()

    def test_corruption_traversal_and_symlink_ancestor_are_rejected_before_replacement(self):
        folder=self.save();(folder/'workspace/owner').write_text('corrupt')
        done,result=self.request('restore',folder);self.assertNotEqual(done.returncode,0);self.assertEqual((self.root/'workspace/owner').read_text(),'owner data')
        manifest=json.loads((folder/b.MANIFEST).read_text());manifest['entries'][0]['path']='../escape';(folder/b.MANIFEST).write_text(json.dumps(manifest))
        with self.assertRaises(ValueError):b.validate(folder)

    def test_copy_disk_exhaustion_never_publishes_and_installation_survives(self):
        with patch.object(b.shutil,'copyfile',side_effect=OSError(errno.ENOSPC,'No space left on device')):
            with self.assertRaises(OSError):b.backup(self.root,None,0)
        self.assertEqual(list((self.root/'backup').iterdir()),[])
        self.assertEqual((self.root/'workspace/owner').read_text(),'owner data')

    def test_admission_full_disk_preserves_valid_previous_record_and_cli_readiness(self):
        cache=self.home/'.cache/augment-bootstrap';cache.mkdir(mode=0o700,parents=True)
        record=cache/'updating.json';previous=json.dumps(dict(root=str(self.root),pid=999999999,start='0'));record.write_text(previous)
        def full_disk(path,value):
            path.write_text('{');raise OSError(errno.ENOSPC,'No space left on device')
        with patch.object(b,'json_write',side_effect=full_disk):
            with self.assertRaises(OSError):
                with b.admission(self.root,True):pass
        self.assertEqual(record.read_text(),previous);self.assertEqual(list(cache.glob('.*.tmp')),[]);self.save()

    def test_killed_admission_temporary_write_cannot_publish_malformed_lock(self):
        script='import sys,time;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import backup\ndef slow(path,value):\n path.write_text("{");print("writing",flush=True);time.sleep(60)\nbackup.json_write=slow\nwith backup.admission(Path(sys.argv[2]),True):pass'
        worker=subprocess.Popen(['/usr/bin/python3','-c',script,str(APP),str(self.root)],cwd='/',stdout=subprocess.PIPE,text=True)
        try:
            self.assertEqual(worker.stdout.readline().strip(),'writing');worker.kill();worker.wait();self.assertFalse((self.home/'.cache/augment-bootstrap/updating.json').exists());self.save()
        finally:
            if worker.poll() is None:worker.kill();worker.wait()
            worker.stdout.close()

    def test_concurrent_registered_sqlite_writer_is_paused_and_resumed(self):
        path=self.root/'memory/concurrent.db'
        script='import sqlite3,time,sys;c=sqlite3.connect(sys.argv[1]);c.execute("pragma journal_mode=wal");c.execute("create table x(v)");c.commit();print("ready",flush=True);\nwhile True:\n c.execute("insert into x values(1)");c.commit();time.sleep(.005)'
        writer=subprocess.Popen(['/usr/bin/python3','-c',script,str(path)],cwd='/',stdout=subprocess.PIPE,text=True)
        try:
            self.assertEqual(writer.stdout.readline().strip(),'ready')
            cache=self.home/'.cache/augment-bootstrap';cache.mkdir(mode=0o700,parents=True)
            directory=cache/'consumers';directory.mkdir(mode=0o700)
            (directory/f'{writer.pid}.json').write_text(json.dumps(dict(root=str(self.root),pid=writer.pid,start=b.start_time(Path('/proc')/str(writer.pid)))))
            folder=self.save();db=sqlite3.connect(folder/'memory/concurrent.db');self.assertEqual(db.execute('pragma integrity_check').fetchone(),('ok',));count=db.execute('select count(*) from x').fetchone()[0];db.close();time.sleep(.1)
            db=sqlite3.connect(path);self.assertGreater(db.execute('select count(*) from x').fetchone()[0],count);db.close()
        finally:writer.send_signal(signal.SIGCONT);writer.terminate();writer.wait();writer.stdout.close()

    def test_unknown_writer_refuses_without_signalling_it(self):
        writer=subprocess.Popen(['/usr/bin/python3','-c','import sys,time;f=open(sys.argv[1]);print("ready",flush=True);time.sleep(60)',str(self.root/'workspace/owner')],cwd='/',stdout=subprocess.PIPE,text=True)
        try:
            self.assertEqual(writer.stdout.readline().strip(),'ready');done,result=self.request();self.assertNotEqual(done.returncode,0);self.assertIn('Unknown installation writer',result['error']);self.assertNotEqual(Path(f'/proc/{writer.pid}/stat').read_text().split(') ',1)[1].split()[0],'T')
        finally:writer.terminate();writer.wait();writer.stdout.close()

    def test_sigkill_after_atomic_exchange_keeps_runnable_root_and_rollback(self):
        folder=self.save();(self.root/'app/cli.ts').write_text('new code')
        script='import sys,os,signal;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import backup,update;original=update.exchange\ndef crash(a,b):\n original(a,b);os.kill(os.getpid(),signal.SIGKILL)\nupdate.exchange=crash\nbackup.restore(Path(sys.argv[2]),sys.argv[3],True)'
        done=subprocess.run(['/usr/bin/python3','-c',script,str(APP),str(self.root),str(folder)],cwd='/',capture_output=True,text=True,timeout=20)
        self.assertEqual(done.returncode,-signal.SIGKILL);self.assertEqual((self.root/'app/cli.ts').read_text(),'old code');self.assertTrue(folder.is_dir())
        leftovers=list(self.home.glob('.augment-restore-*/product/app/cli.ts'));self.assertEqual(len(leftovers),1);self.assertEqual(leftovers[0].read_text(),'new code')
        done,result=self.request('validate',folder);self.assertEqual(done.returncode,0,result);self.assertFalse((self.root/'backup').is_symlink());self.assertTrue(folder.is_dir())

    def test_atomic_exchange_failure_keeps_root_and_collection(self):
        folder=self.save();import update
        with patch.object(update,'exchange',side_effect=OSError(errno.ENOSPC,'synthetic exchange failure')):
            with self.assertRaises(OSError):b.restore(self.root,str(folder),True)
        self.assertTrue(folder.exists());self.assertEqual((self.root/'workspace/owner').read_text(),'owner data')

    def test_sigkill_during_copy_never_publishes_partial_backup(self):
        script='import sys,time;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import backup;backup.AGENT_NAME="FixtureAgent";original=backup.shutil.copyfile\ndef slow(*a,**k):\n print("copying",flush=True);time.sleep(60);return original(*a,**k)\nbackup.shutil.copyfile=slow\nbackup.backup(Path(sys.argv[2]),None,0)'
        worker=subprocess.Popen(['/usr/bin/python3','-c',script,str(APP),str(self.root)],cwd='/',stdout=subprocess.PIPE,text=True)
        try:
            self.assertEqual(worker.stdout.readline().strip(),'copying');worker.kill();worker.wait()
            paths=list((self.root/'backup').iterdir());self.assertTrue(paths);self.assertTrue(all(p.name.startswith('.augment-backup-') for p in paths));self.assertTrue(all(p.stat().st_mode&0o777==0o700 for p in paths));self.assertEqual((self.root/'workspace/owner').read_text(),'owner data')
        finally:
            if worker.poll() is None:worker.kill();worker.wait()
            worker.stdout.close()

    def test_restore_rejects_symlink_ancestor_without_touching_external_target(self):
        folder=self.save();outside=self.work/'outside';outside.mkdir();(outside/'sentinel').write_text('outside intact');shutil.rmtree(folder/'workspace');(folder/'workspace').symlink_to(outside,target_is_directory=True)
        done,result=self.request('restore',folder);self.assertNotEqual(done.returncode,0);self.assertIn('traverses a link',result['error']);self.assertEqual((outside/'sentinel').read_text(),'outside intact');self.assertEqual((self.root/'workspace/owner').read_text(),'owner data')

    def test_other_controlling_terminal_is_refused_without_suspension(self):
        pid, master = pty.fork()
        if pid == 0:
            os.execl('/usr/bin/python3', 'python3', '-c', 'import time,sys;f=open(sys.argv[1]);print("ready",flush=True);time.sleep(60)', str(self.root/'workspace/owner'))
        try:
            self.assertIn(b'ready',os.read(master,1024))
            directory=self.home/'.cache/augment-bootstrap/consumers';directory.mkdir(mode=0o700,parents=True);directory.parent.chmod(0o700)
            (directory/f'{pid}.json').write_text(json.dumps(dict(root=str(self.root),pid=pid,start=b.start_time(Path('/proc')/str(pid)))))
            before=os.tcgetpgrp(master);done,result=self.request()
            self.assertNotEqual(done.returncode,0);self.assertIn('Another terminal is using Augment',result['error'])
            self.assertEqual(os.tcgetpgrp(master),before)
            self.assertNotIn(Path(f'/proc/{pid}/stat').read_text().split(') ',1)[1].split()[0],('T','t'))
            self.assertFalse((self.home/'.cache/augment-bootstrap/updating.json').exists())
        finally:
            os.kill(pid,signal.SIGKILL);os.waitpid(pid,0);os.close(master)

    def test_guardian_resumes_requester_after_worker_sigkill(self):
        writer=subprocess.Popen(['/usr/bin/python3','-c','import time;time.sleep(60)'],cwd='/')
        script='import sys,time;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import backup;\nwith backup.frozen(Path(sys.argv[2]),int(sys.argv[3])):\n print("paused",flush=True);time.sleep(60)'
        # Give the writer an installation fd, so it is discovered by the real scanner.
        writer.terminate();writer.wait()
        writer=subprocess.Popen(['/usr/bin/python3','-c','import sys,time;f=open(sys.argv[1]);time.sleep(60)',str(self.root/'workspace/owner')],cwd='/')
        worker=subprocess.Popen(['/usr/bin/python3','-c',script,str(APP),str(self.root),str(writer.pid)],cwd='/',stdout=subprocess.PIPE,text=True)
        try:
            self.assertEqual(worker.stdout.readline().strip(),'paused');self.assertIn('T',Path(f'/proc/{writer.pid}/stat').read_text().split(') ',1)[1].split()[0])
            worker.kill();worker.wait()
            end=time.time()+5
            while time.time()<end and Path(f'/proc/{writer.pid}/stat').read_text().split(') ',1)[1].split()[0]=='T':time.sleep(.02)
            self.assertNotEqual(Path(f'/proc/{writer.pid}/stat').read_text().split(') ',1)[1].split()[0],'T')
        finally:
            worker.kill() if worker.poll() is None else None;worker.wait();worker.stdout.close();writer.send_signal(signal.SIGCONT);writer.terminate();writer.wait()


if __name__=='__main__':unittest.main(verbosity=2)
