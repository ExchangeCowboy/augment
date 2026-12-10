"""Recognized-stock identity through the native transactional updater fixture."""
import hashlib
import json
import subprocess
from test_update import UpdateTests, PRODUCT, HERE, u

OLD = subprocess.check_output(['git', 'show', '789021db:code/identity/augment.md'], cwd=HERE)
NEW = (PRODUCT / 'identity/augment.md').read_bytes()
BLOCKS = [f'<!-- augment:{name}:start -->\r\nSynthetic {name} bytes\r\n<!-- augment:{name}:end -->'.encode() for name in ('name', 'access', 'clock')]

class IdentityMigrationTests(UpdateTests):
    # Inherit fixture lifecycle, not unrelated test cases.
    def incoming_identity(self):
        path = self.incoming / 'identity/augment.md'
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(NEW)
        entries = json.loads((self.incoming / u.SHIPPED).read_text())
        entries.append(dict(path='identity/augment.md', sha256=hashlib.sha256(NEW).hexdigest()))
        (self.incoming / u.SHIPPED).write_text(json.dumps(entries))
        (self.root / 'identity').mkdir(exist_ok=True)
        return self.root / 'identity/augment.md'

    def test_identity_stock_blocks_repeat(self):
        path = self.incoming_identity()
        for blocks in ([], *[[b] for b in BLOCKS], BLOCKS):
            with self.subTest(blocks=len(blocks)):
                path.write_bytes(OLD + b'\n\n' + b'\n\n'.join(blocks))
                u.update(self.root, self.incoming)
                result = path.read_bytes()
                self.assertTrue(result.startswith(NEW))
                for block in blocks: self.assertIn(block, result)
                u.update(self.root, self.incoming)
                self.assertEqual(path.read_bytes(), result)

    def test_identity_custom_new_missing(self):
        path = self.incoming_identity()
        for content in (b'Owner custom identity\n' + BLOCKS[0], NEW):
            path.write_bytes(content)
            u.update(self.root, self.incoming)
            self.assertEqual(path.read_bytes(), content)
        path.unlink()
        u.update(self.root, self.incoming)
        self.assertEqual(path.read_bytes(), NEW)

    def test_identity_malformed_refuses(self):
        path = self.incoming_identity()
        for block in (b'<!-- augment:clock:start -->', BLOCKS[0]+BLOCKS[0], b'<!-- augment:name:start -->'+BLOCKS[1]+b'<!-- augment:name:end -->'):
            content = OLD + block
            path.write_bytes(content)
            with self.assertRaisesRegex(ValueError, 'managed identity'):
                u.update(self.root, self.incoming)
            self.assertEqual(path.read_bytes(), content)
            self.unchanged()

    def test_identity_symlink_refuses(self):
        path = self.incoming_identity()
        outside = self.home / 'outside'; outside.write_bytes(OLD)
        path.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, 'Symlink'):
            u.update(self.root, self.incoming)
        self.assertEqual(outside.read_bytes(), OLD)

    def test_identity_concurrent_edit_refuses(self):
        path = self.incoming_identity(); path.write_bytes(OLD)
        def edit(*args, **kwargs): path.write_bytes(b'Concurrent owner edit\n')
        self.runner.side_effect = edit
        with self.assertRaisesRegex(ValueError, 'changed during update'):
            u.update(self.root, self.incoming)
        self.assertEqual(path.read_bytes(), b'Concurrent owner edit\n')
        self.unchanged()

# Only the new focused cases; existing updater tests remain independently selectable.
for name in list(dir(IdentityMigrationTests)):
    if name.startswith('test_') and not name.startswith('test_identity_'):
        setattr(IdentityMigrationTests, name, None)
del UpdateTests

if __name__ == '__main__':
    import unittest
    unittest.main()
