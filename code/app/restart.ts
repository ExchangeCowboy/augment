import { spawnSync } from 'node:child_process';

// Exact deployed user-service names, including the native installer's unit.
// Do not glob augment*: fixtures, other installations and providers are not ours.
const units = ['augment-a2a-forward.service', 'augment-basalt-forward.service', 'augment-a2a.service', 'augment-webui.service', 'augment.service'];
type Run = (args: string[]) => string;
const systemctl: Run = args => {
  const result = spawnSync('systemctl', ['--user', '--no-pager', ...args], {
    encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) throw new Error(`systemctl unavailable: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`systemctl ${args[0]} failed (${result.status ?? result.signal}): ${result.stderr.trim()}`);
  return result.stdout;
};
function inspect(run: Run, unit: string): Record<string, string> {
  const text = run(['show', '--property=LoadState', '--property=ActiveState', '--property=InvocationID', unit]);
  const properties = Object.fromEntries(text.trim().split('\n').map(line => {
    const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)];
  }));
  if (!['LoadState', 'ActiveState', 'InvocationID'].every(key => Object.hasOwn(properties, key))) {
    throw new Error(`${unit}: incomplete service state; refusing to guess`);
  }
  return properties;
}

/** Restart only already-running, known Augment user services on this machine. */
export function restartCommand(options: { run?: Run; log?: (text: string) => void; platform?: string } = {}): boolean {
  const log = options.log ?? console.log, run = options.run ?? systemctl;
  log('Scope: this machine, current user, installed Augment services only.');
  log('Interactive CLI/voice sessions and other unmanaged or system-level processes are NOT restarted. Close and reopen those Augment sessions to load changes. External inference and provider authentication are untouched.');
  if ((options.platform ?? process.platform) !== 'linux') {
    log('Restart requires Linux systemd user services; reopen unmanaged Augment sessions manually.');
    return false;
  }
  let installed: Set<string>;
  try {
    const files = run(['list-unit-files', '--type=service', '--no-legend']);
    const loaded = run(['list-units', '--type=service', '--all', '--plain', '--no-legend']);
    installed = new Set((files + '\n' + loaded).split('\n').map(line => line.trim().split(/\s+/)[0]));
  } catch (error) {
    log(`Restart failed: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  let restarted = 0, failed = false;
  for (const unit of units.filter(unit => installed.has(unit))) {
    try {
      const before = inspect(run, unit);
      if (before.LoadState !== 'loaded' || !['active', 'reloading'].includes(before.ActiveState)) {
        log(`Skipped ${unit} (${before.LoadState}/${before.ActiveState}); not started or enabled.`);
        continue;
      }
      if (!before.InvocationID) throw new Error('running service invocation is unverifiable');
      // Unlike restart, try-restart cannot start an inactive unit if it stopped
      // between discovery and this call. No enable/start/daemon-reload side effects.
      run(['try-restart', unit]);
      const after = inspect(run, unit);
      if (after.LoadState !== 'loaded' || after.ActiveState !== 'active' || !after.InvocationID || after.InvocationID === before.InvocationID) {
        throw new Error(`restart not verified (${after.LoadState}/${after.ActiveState}, invocation ${after.InvocationID === before.InvocationID ? 'unchanged' : 'unavailable or not active'})`);
      }
      log(`Restarted ${unit} (active, new invocation).`);
      restarted++;
    } catch (error) {
      failed = true;
      log(`Failed ${unit}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  log(`Restarted ${restarted} Augment user service(s). Unmanaged sessions were not restarted.`);
  if (!restarted && !failed) log('No running supported Augment user services found; nothing restarted. Reopen unmanaged sessions manually.');
  return restarted > 0 && !failed;
}
