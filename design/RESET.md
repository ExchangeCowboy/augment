# Owner-confirmed resets

Use `augment reset memory`, `augment reset identity`, or `augment reset all` in a direct interactive owner terminal. The command prints the exact selected data root and scope, then requires the exact phrase `reset <scope>`; other answers cancel. There is no unattended `--yes` option and no model-facing reset tool.

All modes retain **all configuration/settings**, including provider selections/authentication, mods, permissions, configured name/location/onboarding, WebUI login credentials and UI preferences. Backups and encrypted password-vault state remain. A reset is not secure erasure: backups can contain prior data.

| Mode | Removed or restored | Specifically retained |
|---|---|---|
| memory | `memory/mainmemory.db` and SQLite companions; `skills/custom/`; Cortex and its revisions (`data/cortex/`, legacy `memory/cortex/`); learning-review database/companions and legacy `private/skill-learning/` so outstanding reviews cannot resurrect cleared skills | Identity, workspace, A2A/teaching history, **WebUI metadata/drafts/media/activity and app metrics** |
| identity | Replace `identity/` (including owner-added files) with immutable release stock defaults | Memory, skills, workspace and all settings; configured identity values in config still apply |
| all | Both scopes above, owned `workspace/` contents including generated web artifacts, core memory/WebUI conversation/draft/media/activity, metrics/logs/temp data, A2A journals/tasks and teaching history, diagnostics | Entire `config/`, `memory/webui/widgets.json`, `memory/webui/effects.json`, `data/password-vault/` and legacy vault state, backups, code, runtime dependencies/authentication, stock skills and unknown/custom mod data |

Reset is admitted through the existing maintenance boundary. It refuses live consumers, active/uncertain owner/worker leases or held runtime locks. Close sessions and stop services normally, then retry; it never kills owners, starts/stops services, clears a lease or bypasses a guard. Maintenance also guards an explicit `AUGMENT_DATA_DIR`. A fresh session is required afterward.

Deletion does not follow symlinks. An external workspace root or mounted deletion subtree is refused before deletion. Symlinks *inside* the owned workspace are unlinked, not followed. SQLite main files and `-wal`, `-shm`, `-journal` companions are removed only after admission. Coordination endpoints remain intact. Partial filesystem failures report the paths already removed and a nonzero exit, never an atomic-success claim.

Installed reset identity uses immutable `app/identity-defaults/`, built from source stock identity, not the owner's editable identity. Development with an explicit isolated data root can use source stock defaults; resetting the source identity itself without a packaged stock snapshot is refused.
