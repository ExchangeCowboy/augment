import { lstat, realpath, readFile, writeFile, mkdir, rm, access } from 'node:fs/promises';
import { join, resolve, dirname, sep } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

export const UNINSTALL_CONFIRMATION = 'Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)';
const marker = '.augment-installation.json';
const pathBlock = '\n# >>> Augment PATH >>>\nexport PATH="$HOME/.local/bin:$PATH"\n# <<< Augment PATH <<<\n';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const exists = async (path: string) => lstat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
const quote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";
type Service = { path: string; sha256: string };
type Ownership = { version: number; root: string; home: string; dev: number; ino: number; launcher: string; launcherText: string; profiles: string[]; services: Service[] };
export type ServiceRunner = (args: string[]) => string;
const runService: ServiceRunner = args => {
  const p = spawnSync('systemctl', ['--user', '--no-pager', ...args], { encoding: 'utf8', timeout: 30_000 });
  if (p.error || p.status !== 0) throw new Error(`Service operation failed: ${p.error?.message ?? p.stderr}`);
  return p.stdout;
};
async function safeRoot(root: string, home: string) {
  if (root !== resolve(root) || await realpath(root) !== root || !(await lstat(root)).isDirectory()) throw new Error('Installation root must be a real directory, not a symlink.');
  if (root === home || home.startsWith(root + sep) || root === sep) throw new Error('Unsafe installation root.');
  if (await exists(join(root, 'development')) || !await exists(join(root, 'app/cli.ts'))) throw new Error('Use an extracted installation, not the source tree.');
}
async function ownership(root: string): Promise<Ownership> {
  const file = join(root, marker);
  if (!(await lstat(file)).isFile()) throw new Error('Missing regular installation ownership record.');
  const o: Ownership = JSON.parse(await readFile(file, 'utf8'));
  const home = resolve(homedir());
  await safeRoot(root, home);
  const info = await lstat(root);
  if (o.version !== 1 || o.root !== root || o.home !== home || o.dev !== info.dev || o.ino !== info.ino || o.launcher !== join(home, '.local/bin/augment') || !Array.isArray(o.profiles) || !Array.isArray(o.services)) throw new Error('Installation ownership mismatch; nothing deleted.');
  if (o.profiles.some(p => !['.profile', '.bashrc', '.zshrc'].map(n => join(home, n)).includes(p))) throw new Error('Invalid PATH ownership record.');
  return o;
}
async function regularParent(path: string) {
  await mkdir(dirname(path), { recursive: true });
  if (await realpath(dirname(path)) !== dirname(path)) throw new Error(`Symlink parent refused: ${path}`);
  if (await exists(path) && !(await lstat(path)).isFile()) throw new Error(`Non-regular file refused: ${path}`);
}
export async function installHarness(root: string): Promise<void> {
  const home = resolve(homedir());
  await safeRoot(root, home);
  if (process.env.AUGMENT_DATA_DIR && resolve(process.env.AUGMENT_DATA_DIR) !== root) throw new Error('Installer does not own external AUGMENT_DATA_DIR; unset it before installing.');
  const old = await exists(join(root, marker)) ? await ownership(root) : undefined;
  const launcher = join(home, '.local/bin/augment');
  const launcherText = `#!/bin/sh\n# Augment owned launcher: ${root}\nexec ${quote(process.execPath)} ${quote(join(root, 'app/cli.ts'))} "$@"\n`;
  await regularParent(launcher);
  if (await exists(launcher) && (!old || await readFile(launcher, 'utf8') !== old.launcherText)) throw new Error(`Existing launcher is not owned: ${launcher}`);
  const profiles = ['.profile', '.bashrc', '.zshrc'].map(n => join(home, n));
  for (const p of profiles) {
    await regularParent(p);
    const text = await exists(p) ? await readFile(p, 'utf8') : '';
    if (text.includes('# >>> Augment PATH >>>') && !(old?.profiles.includes(p) && text.includes(pathBlock))) throw new Error(`Conflicting Augment PATH entry: ${p}`);
  }
  // Record intent before creating external artifacts; a failed install remains removable.
  const info = await lstat(root);
  const o: Ownership = { version: 1, root, home, dev: info.dev, ino: info.ino, launcher, launcherText, profiles, services: old?.services ?? [] };
  await writeFile(join(root, marker), JSON.stringify(o, null, 2) + '\n', { mode: 0o600 });
  await writeFile(launcher, launcherText, { mode: 0o700 });
  for (const p of profiles) {
    const text = await exists(p) ? await readFile(p, 'utf8') : '';
    if (!text.includes(pathBlock)) await writeFile(p, text + pathBlock, { mode: 0o600 });
  }
  await writeFile(join(root, 'config/installer-complete'), `Augment harness installed v1\n${process.env.AUGMENT_INSTALL_TOKEN ?? ''}\n`, { mode: 0o600 });
}
/** Called only by explicit, separate service commissioning; never by installation. */
export async function registerOwnedService(root: string, path: string, text: string) {
  if (!await exists(join(root, marker))) return; // Legacy installs have no deletion authority.
  const o = await ownership(root);
  const allowed = join(resolve(process.env.XDG_CONFIG_HOME ?? join(o.home, '.config')), 'systemd/user/augment.service');
  if (path !== allowed || await realpath(dirname(path)) !== dirname(path) || !(await lstat(path)).isFile() || await readFile(path, 'utf8') !== text) throw new Error('Service ownership mismatch.');
  o.services = [...o.services.filter(s => s.path !== path), { path, sha256: sha(text) }];
  await writeFile(join(root, marker), JSON.stringify(o, null, 2) + '\n', { mode: 0o600 });
}
/** Verify an existing registered service without acquiring ownership of legacy units. */
export async function ownedService(root:string,path:string,text:string):Promise<boolean>{
 try{const o=await ownership(root);const allowed=join(resolve(process.env.XDG_CONFIG_HOME??join(o.home,'.config')),'systemd/user/augment.service');return path===allowed&&await realpath(dirname(path))===dirname(path)&&(await lstat(path)).isFile()&&await readFile(path,'utf8')===text&&o.services.some(s=>s.path===path&&s.sha256===sha(text));}catch{return false;}
}
export async function uninstallHarness(root: string, run: ServiceRunner = runService): Promise<void> {
  const o = await ownership(root);
  if (await exists(o.launcher) && (!(await lstat(o.launcher)).isFile() || await realpath(dirname(o.launcher)) !== dirname(o.launcher) || await readFile(o.launcher, 'utf8') !== o.launcherText)) throw new Error('Launcher changed; refusing to remove unrelated files.');
  const profileTexts = new Map<string, string>();
  for (const p of o.profiles) {
    if (!await exists(p)) continue;
    if (!(await lstat(p)).isFile() || await realpath(dirname(p)) !== dirname(p)) throw new Error(`Unsafe profile: ${p}`);
    const text = await readFile(p, 'utf8');
    if (text.includes('# >>> Augment PATH >>>') && !text.includes(pathBlock)) throw new Error(`PATH block changed: ${p}`);
    profileTexts.set(p, text);
  }
  const serviceCheck = async (s: Service) => {
    const base = resolve(process.env.XDG_CONFIG_HOME ?? join(o.home, '.config'));
    if (s.path !== join(base, 'systemd/user/augment.service') || await realpath(dirname(s.path)) !== dirname(s.path) || !(await lstat(s.path)).isFile() || sha(await readFile(s.path, 'utf8')) !== s.sha256) throw new Error('Service registration changed; nothing removed.');
    const state = run(['show', '--property=FragmentPath', '--property=Transient', 'augment.service']);
    if (!state.split('\n').includes(`FragmentPath=${s.path}`) || !state.split('\n').includes('Transient=no')) throw new Error('Foreign or unverifiable manager service; nothing removed.');
  };
  for (const s of o.services) await serviceCheck(s);
  for (const s of o.services) {
    await serviceCheck(s);
    run(['disable', '--now', 'augment.service']);
    await serviceCheck(s);
    const state = run(['show', '--property=ActiveState', '--property=UnitFileState', 'augment.service']);
    if (!/^ActiveState=inactive$/m.test(state) || !/^UnitFileState=disabled$/m.test(state)) throw new Error('Service stop/disable not verified; installation retained.');
    await rm(s.path);
    run(['daemon-reload']);
  }
  for (const [p, text] of profileTexts) {
    if (await readFile(p, 'utf8') !== text) throw new Error('Profile changed during uninstall; installation retained.');
    if (text.includes(pathBlock)) await writeFile(p, text.replace(pathBlock, ''));
  }
  if (await exists(o.launcher)) {
    if (await readFile(o.launcher, 'utf8') !== o.launcherText) throw new Error('Launcher changed during uninstall.');
    await rm(o.launcher);
  }
  await ownership(root); // Recheck root inode immediately before recursive removal.
  await rm(root, { recursive: true }); // rm does not follow nested symlinks.
  console.log('Augment uninstalled. Shared dependencies, credentials outside the installation and user linger settings were not removed.');
}
export async function uninstallCommand(root: string) {
  process.stdout.write(UNINSTALL_CONFIRMATION);
  const terminal = createInterface({ input: process.stdin, terminal: false });
  let answer = '';
  try { for await (const line of terminal) { answer = line; break; } }
  finally { terminal.close(); }
  process.stdout.write('\n');
  if (!/^(y|yes)$/i.test(answer.trim())) { console.log('Uninstall cancelled.'); return; }
  await uninstallHarness(root);
}
