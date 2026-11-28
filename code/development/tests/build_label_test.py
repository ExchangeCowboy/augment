"""Archive naming accepts an optional stage without widening unsafe filename inputs."""
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('prepare', Path(__file__).parents[1] / 'distribution/prepare.py')
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)


class BuildLabelTests(unittest.TestCase):
    def test_optional_and_named_stages(self):
        for stage in (None, '', 'Alpha'):
            with self.subTest(stage=stage), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                info = dict(schema=1, build=1, marketingVersion='v1')
                if stage is not None:
                    info['stage'] = stage
                archive = root / 'release.tar.gz'
                with tarfile.open(archive, 'w:gz') as tar:
                    data = json.dumps(info).encode()
                    member = tarfile.TarInfo('augment/app/build-info.json')
                    member.size = len(data)
                    tar.addfile(member, io.BytesIO(data))
                result = prepare.prepare(archive, root / 'payload', 'http://127.0.0.1:9007')
                label = 'v1-alpha' if stage else 'v1'
                self.assertEqual(result['archive'], f'augment-linux-{label}-build-1-{result["sha256"][:16]}.tar.gz')
                self.assertEqual(result['buildIdentity'], info)

    def test_unsafe_stages_still_refused(self):
        for stage in (' ', '../Alpha', 'Alpha/Beta', 1, False):
            with self.subTest(stage=stage), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                archive = root / 'release.tar.gz'
                with tarfile.open(archive, 'w:gz') as tar:
                    data = json.dumps(dict(build=1, marketingVersion='v1', stage=stage)).encode()
                    member = tarfile.TarInfo('augment/app/build-info.json')
                    member.size = len(data)
                    tar.addfile(member, io.BytesIO(data))
                with self.assertRaisesRegex(ValueError, 'Invalid archive build identity'):
                    prepare.prepare(archive, root / 'payload', 'http://127.0.0.1:9007')
                self.assertFalse((root / 'payload').exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
