"""Focused package gate and exact-artifact promotion regressions."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'distribution'))
from package_audit import audit_tree
from promote import accepted


class Pipeline(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.lock = self.root / 'lock.json'
        self.lock.write_text('{"packages":{}}')
        self.stage = self.root / 'stage'
        self.stage.mkdir()

    def test_clean_package(self):
        (self.stage / 'README.md').write_text('Stock defaults only.')
        self.assertTrue(audit_tree(self.stage, self.lock)['passed'])

    def test_dependency_local_paths_refuse_without_disclosing_match(self):
        p = self.stage / 'app/node_modules/optional/build/Makefile'
        p.parent.mkdir(parents=True)
        p.write_text('BUILD=/home/synthetic-private-owner/source')
        with self.assertRaises(ValueError) as error:
            audit_tree(self.stage, self.lock)
        self.assertIn('machine-path', str(error.exception))
        self.assertNotIn('synthetic-private-owner', str(error.exception))

    def test_private_state_and_native_output_refuse(self):
        for name in ('memory/history.db', 'app/node_modules/optional/build/acceleration.node', 'config/webui-auth/account.json'):
            with self.subTest(name=name):
                p = self.stage / name
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(b'synthetic')
                with self.assertRaises(ValueError):
                    audit_tree(self.stage, self.lock)
                p.unlink()

    def fixture(self):
        data = b'stock runtime'
        manifest = [{'path': 'app/cli.ts', 'sha256': hashlib.sha256(data).hexdigest()}]
        archive = self.root / 'release.tar.gz'
        with tarfile.open(archive, 'w:gz') as tar:
            for name, value in {'augment/app/cli.ts': data,
                'augment/app/build-info.json': json.dumps({'build': 30}).encode(),
                'manifest.json': json.dumps(manifest + [{'path': 'app/build-info.json', 'sha256': hashlib.sha256(json.dumps({'build': 30}).encode()).hexdigest()}]).encode(),
                'augment/.augment-shipped.json': json.dumps(manifest + [{'path': 'app/build-info.json', 'sha256': hashlib.sha256(json.dumps({'build': 30}).encode()).hexdigest()}]).encode()}.items():
                member = tarfile.TarInfo(name)
                member.size = len(value)
                tar.addfile(member, io.BytesIO(value))
        review = {'archiveSha256': hashlib.sha256(archive.read_bytes()).hexdigest(), 'build': 30,
            'selectedChecks': [{'name': 'affected pipeline', 'passed': True, 'evidence': 'local test output'}],
            'reusedEvidence': [], 'privacyReviewed': True, 'notes': 'Synthetic test release notes.'}
        return archive, review

    def test_accepts_exact_archive_with_review(self):
        archive, review = self.fixture()
        self.assertEqual(accepted(archive, review)['build'], 30)

    def test_upstream_exception_requires_exact_lock_integrity_and_bytes(self):
        import base64
        from unittest.mock import patch
        body = b'Published example /home/example/project/file'
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w:gz') as package:
            member = tarfile.TarInfo('upstream-root/example.txt')
            member.size = len(body)
            package.addfile(member, io.BytesIO(body))
        blob = buffer.getvalue()
        self.lock.write_text(json.dumps({'packages': {'node_modules/vendor': {
            'resolved': 'https://registry.npmjs.org/vendor/-/vendor.tgz',
            'integrity': 'sha512-' + base64.b64encode(hashlib.sha512(blob).digest()).decode()}}}))
        p = self.stage / 'app/node_modules/vendor/example.txt'
        p.parent.mkdir(parents=True)
        p.write_bytes(body)
        with patch('package_audit.urllib.request.urlopen', return_value=io.BytesIO(blob)):
            result = audit_tree(self.stage, self.lock)
        self.assertTrue(result['passed'])
        self.assertEqual(len(result['upstream_explanations']), 1)
        p.write_bytes(body + b' local modification')
        with patch('package_audit.urllib.request.urlopen', return_value=io.BytesIO(blob)), self.assertRaises(ValueError):
            audit_tree(self.stage, self.lock)
        p.write_bytes(body)
        with patch('package_audit.urllib.request.urlopen', return_value=io.BytesIO(blob + b'changed')), self.assertRaisesRegex(ValueError, 'integrity mismatch'):
            audit_tree(self.stage, self.lock)

    def test_verified_upstream_index_is_reused_across_members_and_categories(self):
        import base64
        from unittest.mock import patch
        body = b'Published /home/example/project -----BEGIN PRIVATE KEY-----'
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
            for name in ['first.node','second.txt']:
                member = tarfile.TarInfo('package/'+name);member.size=len(body);archive.addfile(member,io.BytesIO(body))
        blob=buffer.getvalue()
        self.lock.write_text(json.dumps({'packages':{'node_modules/vendor':{'resolved':'https://registry.npmjs.org/vendor/-/vendor.tgz','integrity':'sha512-'+base64.b64encode(hashlib.sha512(blob).digest()).decode()}}}))
        for name in ['first.node','second.txt']:
            path=self.stage/'app/node_modules/vendor'/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(body)
        with patch('package_audit.urllib.request.urlopen',return_value=io.BytesIO(blob)) as download, patch('package_audit.tarfile.open',wraps=tarfile.open) as opened:
            result=audit_tree(self.stage,self.lock)
        self.assertTrue(result['passed']);self.assertEqual(len(result['upstream_explanations']),5)
        self.assertEqual(download.call_count,1);self.assertEqual(opened.call_count,1)

    def test_upstream_index_budget_fallback_and_duplicate_member_refusal(self):
        import base64
        from unittest.mock import patch
        from package_audit import upstream_bytes
        body=b'Published /home/example/project'
        for duplicate in (False,True):
            buffer=io.BytesIO()
            with tarfile.open(fileobj=buffer,mode='w:gz') as archive:
                for name in (['a/example.txt','b/example.txt'] if duplicate else ['a/example.txt']):
                    member=tarfile.TarInfo(name);member.size=len(body);archive.addfile(member,io.BytesIO(body))
            blob=buffer.getvalue();lock={'packages':{'node_modules/vendor':{'resolved':'https://registry.npmjs.org/vendor/-/vendor.tgz','integrity':'sha512-'+base64.b64encode(hashlib.sha512(blob).digest()).decode()}}}
            cache={}
            with patch('package_audit.INDEX_CACHE_BYTES',1),patch('package_audit.urllib.request.urlopen',side_effect=lambda *a,**k:io.BytesIO(blob)):
                self.assertEqual(upstream_bytes('app/node_modules/vendor/example.txt',body,lock,cache),not duplicate)
                self.assertFalse(cache,'oversize indexes must not be retained')
            with patch('package_audit.urllib.request.urlopen',side_effect=lambda *a,**k:io.BytesIO(blob)):
                self.assertEqual(upstream_bytes('app/node_modules/vendor/example.txt',body,lock,cache),not duplicate)
                self.assertFalse(upstream_bytes('app/node_modules/vendor/example.txt',body+b'changed',lock,cache))

    def test_archive_metadata_normalized_and_unreviewed_owners_refused(self):
        spec = importlib.util.spec_from_file_location('build_release', Path(__file__).resolve().parents[1] / 'build-release.py')
        builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(builder)
        member = tarfile.TarInfo('synthetic.txt')
        member.uid, member.gid = 1234, 5678
        member.uname, member.gname = 'synthetic-builder', 'synthetic-group'
        normalized = builder.public_metadata(member)
        self.assertEqual((normalized.uid, normalized.gid, normalized.uname, normalized.gname), (0, 0, '', ''))
        archive, review = self.fixture()
        changed = self.root / 'metadata.tar.gz'
        with tarfile.open(archive) as original, tarfile.open(changed, 'w:gz') as output:
            for item in original.getmembers():
                value = original.extractfile(item).read()
                item.uname = 'synthetic-builder'
                output.addfile(item, io.BytesIO(value))
        review['archiveSha256'] = hashlib.sha256(changed.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, 'build-account metadata'):
            accepted(changed, review)

    def test_rejects_manifest_tampering(self):
        archive, review = self.fixture()
        # Write a separate archive retaining reviewed metadata but changed code.
        changed = self.root / 'changed.tar.gz'
        with tarfile.open(archive) as original, tarfile.open(changed, 'w:gz') as output:
            for member in original.getmembers():
                value = original.extractfile(member).read()
                if member.name == 'augment/app/cli.ts':
                    value = b'tampered runtime'
                member.size = len(value)
                output.addfile(member, io.BytesIO(value))
        review['archiveSha256'] = hashlib.sha256(changed.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, 'manifest mismatch'):
            accepted(changed, review)

    def test_rejects_changed_bytes(self):
        archive, review = self.fixture()
        archive.write_bytes(archive.read_bytes() + b'changed')
        with self.assertRaisesRegex(ValueError, 'exact archive'):
            accepted(archive, review)

    def test_rejects_failed_missing_tests_notes_privacy_or_wrong_build(self):
        archive, review = self.fixture()
        for key, value in [('selectedChecks', []), ('selectedChecks', [{'name': 'failed', 'passed': False, 'evidence': 'failure'}]), ('notes', ''), ('privacyReviewed', False), ('build', 29)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                accepted(archive, {**review, key: value})


if __name__ == '__main__':
    unittest.main()
