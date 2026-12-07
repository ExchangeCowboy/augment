"""Exercise the real builder, source parity and guarded digest reuse."""
import importlib.util
import io
from contextlib import redirect_stdout
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from package_fixture import workspace

spec=importlib.util.spec_from_file_location('build_release',Path(__file__).resolve().parents[1]/'build-release.py')
assert spec is not None and spec.loader is not None
builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)

class Builder(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=workspace(Path(self.temp.name));self.output=self.root/'release'

    def test_source_runtime_digest_is_computed_once(self):
        original=builder.sha;calls=[]
        def observed(path):calls.append(path);return original(path)
        with patch.object(builder,'sha',side_effect=observed),redirect_stdout(io.StringIO()):builder.build(self.root,self.output)
        self.assertEqual(calls.count(self.root/'code/app/cli.ts'),1)
        self.assertTrue((self.output/'release.tar.gz').is_file())

    def test_generated_input_change_during_copy_is_refused(self):
        original=builder.shutil.copy2
        def change(source,target):
            if source==self.root/'augment/app/cli.ts':source.write_text('concurrent generated change')
            return original(source,target)
        with patch.object(builder.shutil,'copy2',side_effect=change),self.assertRaisesRegex(ValueError,'changed during build'):
            builder.build(self.root,self.output)
        self.assertFalse((self.output/'release.tar.gz').exists())

    def test_source_change_during_parity_is_refused(self):
        original=builder.sha
        def change(path):
            value=original(path)
            if path==self.root/'augment/app/cli.ts':(self.root/'code/app/cli.ts').write_text('concurrent source change')
            return value
        with patch.object(builder,'sha',side_effect=change),self.assertRaisesRegex(ValueError,'changed during build'):
            builder.build(self.root,self.output)
        self.assertFalse((self.output/'release.tar.gz').exists())

if __name__=='__main__':unittest.main()
