#!/usr/bin/env python3
"""Focused real-archive repair, registration and uninstall containment.
Config/service and daemon/native branches live in exercise_config_installer.py.
"""
import argparse,hashlib,json,os,shutil,subprocess,tarfile
from pathlib import Path
from migration_harness import MigrationHarness
from prepare import prepare
PROMPT='Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)'

def exercise(archive,work,node,selection='all',payload=None):
    work.mkdir(parents=True,exist_ok=False)
    if payload is None:
        payload=work/'payload';prepare(archive,payload,'http://127.0.0.1:9007')
    info=json.loads((payload/'payload.json').read_text());assert hashlib.sha256(archive.read_bytes()).hexdigest()==info['sha256']
    harness=MigrationHarness(payload,node,work);checks=[]
    try:
        harness.serve(payload)
        if selection in ('all','registration','uninstall'):
            home=work/'home';home.mkdir();(home/'.bashrc').write_text('# owner shell settings\n')
            harness.bootstrap(home);root=home/'.augment';launcher=home/'.local/bin/augment'
            assert (root/'config/installer-complete').is_file() and launcher.is_file()
            def run(args,input='',code=0):
                result=subprocess.run([str(launcher),*args],input=input,env=harness.env(home),text=True,capture_output=True,timeout=30)
                assert result.returncode==code,result.stdout+result.stderr;return result
            if selection in ('all','registration'):
                assert 'augment uninstall' in run(['--help']).stdout
                found=subprocess.run(['bash','-ic','command -v augment; augment --help'],env=harness.env(home),text=True,capture_output=True,timeout=30)
                assert found.returncode==0 and str(launcher) in found.stdout,found.stdout+found.stderr
                config=root/'config/augment.toml';before=config.read_bytes();config.unlink()
                assert 'augment uninstall' in run(['--help']).stdout and not config.exists();config.write_bytes(before)
                checks.append('actual launcher/fresh interactive shell resolution; help does not regenerate missing config')
            if selection in ('all','uninstall'):
                for answer in ('','\n','n\n','no\n','not-yes\n'):
                    result=run(['uninstall'],answer);assert result.stdout.count(PROMPT)==1 and 'Uninstall cancelled.' in result.stdout
                    assert root.is_dir() and launcher.is_file()
                assert PROMPT not in run(['uninstall','--prompt','yes'],code=1).stdout
                outside=home/'unrelated';outside.mkdir();(outside/'keep').write_text('keep');(root/'outside-link').symlink_to(outside,target_is_directory=True)
                result=subprocess.run([str(launcher),'uninstall'],input='yes\n',env=harness.env(home)|{'AUGMENT_DATA_DIR':str(outside)},text=True,capture_output=True,timeout=30)
                assert result.returncode==0,result.stdout+result.stderr
                assert not root.exists() and not launcher.exists() and (outside/'keep').read_text()=='keep'
                assert (home/'.bashrc').read_text()=='# owner shell settings\n'
                checks.append('explicit uninstall consent and argument refusal; symlink/data-root override containment and owner shell preservation')
        if selection in ('all','repair'):
            source=work/'repair-input';source.mkdir()
            with tarfile.open(archive) as package:package.extractall(source,filter='data')
            product=source/'augment';shutil.rmtree(product/'app/node_modules/smol-toml')
            home=work/'repair-home';home.mkdir();harness.bootstrap(home,script=product/'app/install.sh')
            assert (home/'.augment/app/node_modules/smol-toml/package.json').is_file()
            result=subprocess.run([str(home/'.local/bin/augment'),'uninstall'],input='yes\n',env=harness.env(home),text=True,capture_output=True,timeout=30)
            assert result.returncode==0 and not (home/'.augment').exists(),result.stdout+result.stderr
            checks.append('genuine missing-dependency npm ci via native extracted installer; current config cancellation retains harness; owned uninstall')
        result={'status':'passed','selection':selection,'checks':checks,'archive_sha256':info['sha256'],'scope':'Actual archive/installer; loopback downloads, isolated HOME, no host managers, owner credentials or inference.'}
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:harness.close()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--archive',type=Path,required=True);p.add_argument('--work',type=Path,required=True);p.add_argument('--node',type=Path,default=Path(shutil.which('node') or '/missing-node'));p.add_argument('--payload',type=Path)
    p.add_argument('--selection',choices=('all','repair','registration','uninstall'),default='all');p.add_argument('--repair-dependencies',action='store_true',help='Compatibility alias for --selection repair')
    a=p.parse_args();exercise(a.archive.resolve(),a.work.resolve(),a.node.resolve(),'repair' if a.repair_dependencies else a.selection,a.payload.resolve() if a.payload else None)
