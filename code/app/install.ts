import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installHarness } from './uninstall.ts';

// Dependency acquisition belongs to install.sh. Installation never runs setup,
// reads credentials, contacts a provider, starts a service or launches chat.
const product = resolve(dirname(fileURLToPath(import.meta.url)), '..');
try {
  if (process.platform !== 'linux') throw new Error('This installer supports Linux only.');
  if (process.argv.length > 2) throw new Error('Unknown installer option.');
  await installHarness(product);
} catch (error) {
  console.error(`Installation stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
