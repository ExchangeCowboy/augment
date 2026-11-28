# Linux Frontier access policy and owner setup

`config/augment.toml` is the source of filesystem policy. Fresh installations use:

```toml
[access]
level = 3
paths = ""
exclude = ""
```

| Level | Model data scope |
|---|---|
| 1 — Locked Down | `<Augment>/workspace` only |
| 2 | Augment root, with identity and config read-only |
| 3 (default) | Augment root, with config read-only |
| 4 — Custom Advanced | Only explicit comma-separated `paths` grants |
| 5 — I paid for the whole computer | Existing OS-account scope; no privilege elevation |

Relative Custom paths resolve against the Augment root; absolute paths are accepted.
There is no wizard or implicit outside-path read grant. Include `workspace` if shell
commands should start in the normal working directory. An empty Custom list grants
no model-data paths. `exclude` is a comma-separated list of read-only paths, not a
read-deny list. At levels 1–4 protection is applied after all grants.

At levels 1–4, `identity/augment.md` and `identity/souloverride.md` are never
generic agent-write targets, including deletion, rename, replacement, symlink
redirects and replacing parents. Restricted Linux shells mount the whole identity
directory read-only, surviving trusted Clock atomic replacement.
**Level 5 is full OS-account access:** no Bubblewrap, path exclusions, protected
identity/configuration exceptions or symlink restriction. Existing OS permissions
still apply; Augment adds no sudo or privilege elevation. Tool schemas, mod/skill
prerequisites and owner-command entrypoint validation still apply.
Dedicated `update-soul`/`update-user` remain checked against the selected level and
normal mod/skill prerequisites: no writes at Level 1/2; Level 3/5 permit them;
Custom requires the corresponding explicit grant. The setup exception below is
not granted to these ordinary tools. Clock's validated `[user_timezone]` writer is
another fixed-setting exception at readable, non-excluded, non-aliased config
paths; it never grants arbitrary config writes. See CLOCK.md.

## Enforcement boundary

At levels 1–4, `run-command` uses existing Linux bubblewrap mount/user/PID namespaces, dropped
capabilities and disabled nested user namespaces. Child shells, interpreters and
absolute paths see the same mounts; there is no command-string allow/deny parser
and no unsandboxed fallback. Restricted modes separately expose runtime binary/
library directories and the minimum DNS/CA files read-only, isolated `/proc` and
`/dev`, and an ephemeral `/tmp`. These are runtime dependencies, not global
model-data read grants. Networking is retained; the provider remains outside the
shell child. Missing/unsupported bubblewrap is an actionable tool failure, not a
pretend protected execution. No dependency is installed automatically by this work.

The editor, identity tools, Cortex, model-directed Remember/Dream mutations,
teaching imports and restricted task file operations use the shared canonical
path policy. Trusted transcripts, configuration selection, Clock composition and
setup bookkeeping are separate. Generic files do not acquire write permission
merely because bookkeeping is permitted. A kernel lock on the stable root-directory
inode serializes owner policy changes against admitted ordinary tool calls;
selection waits for admitted work to finish, then current/future dispatch rereads
policy. Shell timeout kills its process group and PID namespace descendants.

This is a boundary for the built-in shell child and checked shipped mutations,
not a sandbox for trusted host-side engine/extension code, a model provider's own
native capabilities, local network services, or remote hosts. OS-account access is
not root. Owner modifications to trusted engine/mod executable code retain that
trust boundary; this feature is not a tamper-proof host/runtime security product.

## Restricted nested runner status

Nested-sandbox support is not implemented. Levels 1–4 retain their existing
namespace restrictions. No AppArmor exceptions or host policy changes are part
of this change. Level 5 is direct shell execution, not a nested sandbox feature.

## Owner commands

- `/permission` displays the selected level, all five choices and the manual
  Custom hint without saving or calling a provider.
- `/permission 1` through `/permission 5` save the selected policy and replace one
  owned `augment:access` explanation block in `identity/augment.md`, preserving
  owner/Clock text. Invalid commands do not mutate anything. Open Tools instances
  reread policy at dispatch; future instances use the same saved file.
- `/onboarding` explicitly starts/restarts bounded personal setup. No startup or
  `/new` onboarding. The original conversational one-question-at-a-time guide and
  confirmed-timezone process are internal harness instructions, not a public skill.
- When the model proposes agreed complete soul/user documents in a bounded
  `augment-onboarding` reply block, the harness stages them and shows them for
  review. No save or completion is inferred from prose. Ordinary identity tools
  cannot save setup while this mode is active.
- `/onboarding confirm` is a **separate explicit owner input**: save exactly the
  reviewed fixed-destination soul/user proposal, optional confirmed `user_timezone`
  table and durable `first_run=false`, then
  verify the actual saved state. It does not require any mod to be enabled and
  does not broaden normal shell/file/identity tool permissions at restrictive levels.
  It never saves augment.md or souloverride.md. Concurrent owner edits or handled
  later-write failures preserve/restore previous files rather than claiming success.
- `/onboarding cancel`, session reset, expiration (32 model decisions / 30 minutes)
  or failure do not turn incomplete setup into completed setup. Existing completed
  state survives updates and cancelled repeat setup. `/new` does not restart it.

Only owner-input handlers call these commands. Model replies, tool text and peer
messages do not pass through owner slash dispatch. Normal chat works with all mods
off. Former onboarding model tools/skills are retired from fresh packages and both
update paths. Exact obsolete executables are removed; edited guides are retained
as inert `SKILL.pre-mod.md`, while settings and saved/completed state are preserved.

## Focused local verification

`code/development/tests/access-levels.test.ts` is reusable against source or a
specific extracted/installed product via `AUGMENT_ACCESS_PRODUCT`. The distribution
scripts `exercise_access_cli.py` and `exercise_access_installer.py` exercise real
sized terminal command flow and exact loopback-downloaded fresh/genuine old updates
without live inference, authentication, host services or guest access. Current
executed artifacts and delivery scope are in `testing/results/access-levels/REPORT.md`.
