#!/usr/bin/env python3
"""Focused isolated package provisioning seams; never invokes host apt/sudo."""
import os, pathlib, subprocess, tempfile, unittest
HERE = pathlib.Path(__file__).resolve()
CODE = HERE.parents[2]

class Prerequisites(unittest.TestCase):
    def run_case(self, operation='update', answer='y', failure=False, broken=False, missing=('bubblewrap',), sudo=True):
        with tempfile.TemporaryDirectory(prefix='augment-prerequisites-') as temp:
            root = pathlib.Path(temp); bin = root/'bin'; bin.mkdir()
            bwrap = root/'bwrap'; flock = root/'flock'
            if 'bubblewrap' not in missing: bwrap.symlink_to('/bin/true')
            if 'util-linux' not in missing: flock.symlink_to('/usr/bin/flock')
            helper = (CODE/'app/linux-prerequisites.sh').read_text().replace('/usr/bin/bwrap',str(bwrap)).replace('/usr/bin/flock',str(flock))
            # Provisioning seam deliberately supplies a successful sandbox stand-in.
            # Real distro/user-namespace execution remains a separate capability check.
            apt = bin/'apt-get'; apt.write_text('#!/bin/bash\nprintf "%s\\n" "$@" > "$FIXTURE/argv"\n'+('exit 42\n' if failure else f'/bin/ln -sf /bin/true {bwrap}\n/bin/ln -sf /usr/bin/flock {flock}\n'))
            apt.chmod(0o700)
            if sudo:
                p=bin/'sudo';p.write_text('#!/bin/bash\nexec "$@"\n');p.chmod(0o700)
            else:
                # force command discovery to fail without depending on host sudo
                helper=helper.replace('command -v sudo >/dev/null','false')
            if broken:
                bwrap.unlink(missing_ok=True); bwrap.write_text('#!/bin/sh\necho "user namespace blocked by host policy" >&2\nexit 1\n');bwrap.chmod(0o700)
            home=root/'home';(home/'.local/bin').mkdir(parents=True)
            launcher=home/'.local/bin/augment';launcher.write_text('#!/bin/sh\nexit 0\n');launcher.chmod(0o700)
            script=root/'driver.sh';script.write_text('set -euo pipefail\n'+helper+'\n'+(CODE/'app/install-ui.sh').read_text()+f'\noperation={operation}\ninstaller_ui /bin/true\n')
            env=dict(os.environ,HOME=str(home),FIXTURE=str(root),PATH=str(bin)+':'+os.environ['PATH'])
            p=subprocess.run(['/bin/bash',str(script)],input=answer+'\n',capture_output=True,text=True,env=env,timeout=15)
            argv=(root/'argv').read_text().splitlines() if (root/'argv').exists() else []
            output=p.stdout+p.stderr
            self.assertEqual(output.count('Would you like to '),1,output)
            if answer != 'y': self.assertEqual(argv,[]); self.assertEqual(p.returncode,0)
            elif broken: self.assertNotEqual(p.returncode,0); self.assertIn('AppArmor',output); self.assertEqual(argv,[])
            elif failure: self.assertNotEqual(p.returncode,0); self.assertIn('administrator access',output)
            elif not sudo and missing: self.assertNotEqual(p.returncode,0); self.assertIn('sudo missing',output);self.assertEqual(argv,[])
            else:
                self.assertEqual(p.returncode,0,output)
                self.assertEqual(argv,['install','-y','--',*missing] if missing else [])
            if missing and not broken:self.assertIn('Required system packages to install (administrator access): '+' '.join(missing),output)
    def test_fresh_one_consent(self): self.run_case(operation='install')
    def test_update_one_consent(self): self.run_case()
    def test_cancel_no_mutation(self): self.run_case(answer='n')
    def test_privilege_failure(self): self.run_case(failure=True)
    def test_missing_sudo(self): self.run_case(sudo=False)
    def test_both_missing_exact_disclosure(self): self.run_case(missing=('bubblewrap','util-linux'))
    def test_flock_only(self): self.run_case(missing=('util-linux',))
    def test_complete_no_apt(self): self.run_case(missing=())
    def test_policy_blocker(self): self.run_case(missing=(),broken=True)
    def test_level5_without_bwrap_and_restricted_fail_closed(self):
        with tempfile.TemporaryDirectory(prefix='level5-prerequisites-') as temp:
            home=pathlib.Path(temp); config=home/'.augment/config/augment.toml'; config.parent.mkdir(parents=True)
            helper=(CODE/'app/linux-prerequisites.sh').read_text().replace('/usr/bin/bwrap',str(home/'missing-bwrap'))
            for value,requires in [('',True),('[access]\nlevel=1',True),('[access]\nlevel=2',True),('[access]\nlevel=3',True),('[access]\nlevel=4',True),('[access]\nlevel=5',False),('[access]\nlevel="5"',True),('[access]\nlevel=5\nunknown=true',True),('[access]\nlevel=5\nexclude=[]',True),('malformed',True)]:
                config.write_text(value)
                script=helper+'\nlinux_missing_packages; printf "%s\\n" "${linux_packages[*]}"; linux_verify_prerequisites\n'
                result=subprocess.run(['/bin/bash','-c',script],env=dict(os.environ,HOME=str(home)),capture_output=True,text=True)
                self.assertEqual(result.returncode!=0,requires,result.stdout+result.stderr)
                self.assertEqual('bubblewrap' in result.stdout,requires,result.stdout)
    def test_embedded_sources_match(self):
        bootstrap=(HERE.parent/'bootstrap.sh').read_text()
        for name in ('linux-prerequisites.sh','install-ui.sh'):self.assertIn((CODE/'app'/name).read_text(),bootstrap)
    def test_real_distro_sandbox(self):
        if not pathlib.Path('/usr/bin/bwrap').is_file():self.skipTest('capability: distro /usr/bin/bwrap unavailable')
        probe=subprocess.run(['/usr/bin/bwrap','--die-with-parent','--new-session','--unshare-all','--unshare-user','--share-net','--disable-userns','--cap-drop','ALL','--ro-bind','/','/','--proc','/proc','--dev','/dev','--tmpfs','/tmp','/bin/sh','-c',':'],text=True,capture_output=True,timeout=10)
        if probe.returncode:self.skipTest('capability: real distro sandbox unavailable: '+probe.stderr.strip()[:300])
        with tempfile.TemporaryDirectory(prefix='augment-native-sandbox-') as home:
            subprocess.run(['/bin/bash',str(CODE/'app/linux-prerequisites.sh'),'--check'],check=True,env=dict(os.environ,HOME=home),timeout=10)

if __name__=='__main__': unittest.main()
