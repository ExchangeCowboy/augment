# Linux download distribution

The public entry point is root `install-public.sh`, served from GitHub over HTTPS.
It obtains interactive stdin from `/dev/tty`, downloads and syntax-checks a rendered
native bootstrap release asset, then invokes the unchanged native consent/config/update
pipeline. `prepare.py --base-url` accepts an HTTPS GitHub release directory in addition
to the internal HTTP-origin layout. Archive URLs and SHA256 remain pinned together.
The template itself is not the piped public entry point.

The bootstrap installs the **harness** and registers `augment` on PATH, then invokes
the installed `augment config` on terminal stdin. Config returns to shell; no
automatic chat or feature/tool prompts. Source
`bootstrap.sh` is a template; render it before serving. Never pipe it into Bash.
See [installer contract](../../../design/INSTALLER.md).

## Build, pin and exercise

The commands below are available test tools, not a mandatory checklist for every update. Follow [the development workflow](../../../design/SELF-DEVELOPMENT.md) and [accepted-build pipeline](../../../design/PIPELINE.md): retain package integrity/privacy checks and verify published bytes, but exercise only affected behavior on the final package. Run broad installer fresh/update/repeat and failure-path checks when installer/update/dependency/state-preservation paths change or a concrete concern warrants them, not just because a Linux preview is published. Reuse unchanged results; do not repeat the same suite on unnumbered and numbered copies.

Distributed builds require an explicit committed-source reservation in the
[global build ledger](../../../design/BUILD-VERSIONING.md). Pass `--ledger` and
`--build` to build-release.py below. Do not allocate again for repeat packaging,
testing, reinstallation or another guest. Unstamped packages honestly report an
unknown build and are not the numbered distribution candidate.

Use an isolated stock build workspace: copy `code/` (its `node_modules/` can be a
symlink to the source dependency tree), plus root LICENSE and RELEASE_NOTES.md.
Run `node <isolated>/code/development/install-local.ts` with Node >=24, then:

```sh
python3 code/development/build-release.py --workspace <isolated> --output <new-release-dir>
python3 code/development/distribution/prepare.py \
  --archive <new-release-dir>/release.tar.gz --output <new-payload-dir> \
  --base-url http://<approved-download-host>:9007
python3 code/development/distribution/exercise_config_installer.py \
  --work <new-isolated-test-dir> --payload <new-payload-dir>
python3 code/development/distribution/exercise_config.py \
  --product <new-release-dir>/augment --node <node24-path> --work <new-pty-test-dir>
AUGMENT_TEST_RELEASE=<new-release-dir>/release.tar.gz \
  python3 code/development/distribution/test_distribution.py
```

The exercise serves a locally generated payload on loopback, downloads its real
bootstrap (or the exact supplied `--payload` bytes, curl-routing only its pinned
LAN archive host to loopback so it never contacts that host),
uses a sized PTY and an isolated HOME, verifies every archive manifest
hash before chat, checks automatic terminal config, configuration cancellation and
installed config retry, exact authenticated model selection, a subsequent offline
model/tool turn, shell return, completed-install retention and uninstall. Default
service Yes uses guarded executable manager injection (`injected_manager.py`),
with actual native unit parsing; the final installed daemon is separately launched
as a real foreground process for idle/single-owner/task/shutdown/restart checks.
Service No verifies zero manager access. Installed restart and owned uninstall use
the same injected manager. It records logs and `result.json`. On a host with Node
<24 it also exercises the real pinned private Node download. No host manager is
used for mutations; this is not real service boot/logout acceptance.

Generated payload: immutable hash-named archive, rendered `bootstrap.sh`, exact-
allowlist `serve.py`, and local metadata `payload.json`. Only `/bootstrap.sh` and
that exact archive are served over GET/HEAD; no listings/repository/query paths.
Keep server code/metadata out of the public root where practical.

## Focused exercise selections

- `exercise_installer.py --selection registration|uninstall|repair|all` retains actual launcher/fresh-shell resolution, uninstall consent/outside-root containment, and genuine missing-dependency `npm ci` through the native extracted installer. It no longer expects deferred configuration or refusal of a recognized update. Consent/animation/signal cases remain in `test_installer_ux.py`; current update admission stays in `exercise_update.py` and the filesystem/process suites.
- `exercise_config_installer.py --selection config|daemon|native|all` shares exact downloaded installation and integrity setup. Config covers success/cancel/retry and service Yes/No without launching a daemon or native image probe. Daemon retains WebUI, task, drain/restart and ownership boundaries; native independently resolves the installed sharp dependency and verifies real pixels. Managers remain injected, never host services.
- `exercise_update.py --selection preservation|service|admission|drain|fresh|recovery|all` keeps the real eight-second busy-turn fixture only in drain/all. Existing recovery-only/boundary flags remain supported. Fresh needs no old archive; other selections require an explicit real previous archive. Filesystem rollback and process policy remain separate Python suites. Long-soul validation moved to `exercise_identity.py --product ... --node ... --work ...`.
- Skill migration and remaining-mod exercises share only `migration_harness.py` loopback/curl/environment/PTY lifecycle. Their separate catalog/reader versus SDK/dispatch/onboarding assertions remain intact. Explicit old package inputs are still required.

The retired `linux-apt-fixture.py` used a missing historical results harness and obsolete host Node/npm provisioning path. Current OS-package consent/failure/policy boundaries remain in `test_linux_prerequisites.py`; private Node/bootstrap qualification and genuine dependency repair remain in current installer tests/exercises. Historical `acceptance.py` no longer launches LAN operations.

## Existing server cutover (operator performs; tooling never deploys)

First inspect the existing service's ExecStart/root/bind; retain its verified LAN
bind, port and hardening. The supplied example unit uses loopback intentionally,
not a request to replace the deployed service. For an existing layout of
`/opt/augment-download/serve.py` and `/opt/augment-download/public`, perform:

1. Copy the generated payload to a private staging directory on the server.
2. Verify its archive SHA256 against `payload.json` and the release SHA256. Check
   the rendered script contains the intended public origin and same digest.
3. Stop the existing download unit for the brief cutover (the server has an exact
   one-archive allowlist, so mismatched old/new scripts must not be served).
4. Install the new archive and `bootstrap.sh` mode 0644 into the existing public
   root, and the generated `serve.py` mode 0644 at the existing ExecStart path.
   Keep directory ownership/read permissions suitable for the existing service.
5. Start that same unit. Verify active status, GET `/bootstrap.sh` exact hash,
   HEAD the new archive (length), and rejection of `/`, `/secret` and query paths.
   Verify the new bootstrap's URL/digest by downloading it from the public LAN URL.
   Do not run it on the download server. Existing recognized installations now
   use the same bootstrap to update, with scoped automatic shutdown (see below).
6. Leave guest testing to the owner; no publishing, release/push or provisioning.

If the current deployment uses different paths/unit names, use those discovered
values, not the example. Roll back by restoring the prior coherent script/server/
archive set; do not serve a mixed allowlist and bootstrap. Old archives may remain
on disk but are not served by the new two-endpoint server.

Both installers target `~/.augment` only. The bootstrap asks one default-Yes
install or update question, based on native inode/registration ownership. Extracted
`app/install.sh` remains fresh-only. Never uninstall to update. Updates preserve
belongings and registrations, add missing defaults, replace shipped code/locked
dependencies, and do not rerun config/login/onboarding. Normal update consent
includes scoped graceful chat shutdown and stopping/restoring the recorded native
service. Current turns save before exit; no chat relaunch or unfinished-work replay.
Stopped services stay stopped. Ownership/unsupported legacy consumers and bounded
drain failures refuse safely, without forced killing (see installer contract).
Full staging/hash checks precede atomic Linux root exchange with handled-error
rollback. Crash leftovers and cooperative concurrency limits are described in
[the installer contract](../../../design/INSTALLER.md#downloaded-bootstrap-updates).

Exercise exact final payload and genuine old registered installations offline:

```sh
python3 code/development/distribution/test_update.py
python3 code/development/distribution/exercise_update.py \
  --payload <new-payload-dir> --old-archive <older-stock-release.tar.gz> \
  --node <node24-path> --work <new-isolated-update-test-dir>
```

This covers downloaded fresh -> seeded SQLite/WAL/SHM and owner belongings ->
update -> repeat -> uninstall, actual idle/busy CLI shutdown, default consent/cancel,
unsafe extraction, missing-dependency failure and injected manager-only service
policy. Transaction tests inject dependency/cutover/readback/signal/rollback
failures against real filesystem exchanges. Final config lifecycle acceptance
remains `exercise_config_installer.py`; `exercise_config.py` covers PTY and offline
provider behavior. Fresh completed installs survive config cancellation/failure;
run `augment config` to retry.

Focused skill conversion acceptance (no live model, no service mutations):

```sh
python3 code/development/distribution/exercise_skill_migration.py \
  --payload <new-payload-dir> --old-archive <pre-migration-stock-release.tar.gz> \
  --node <node24-path> --work <new-isolated-test-dir>
```

This exercises exact downloaded fresh and registered old-overlay updates, with/without old shipped inventory, actual installed tool registry dispatch, legacy reader disable retention, custom contents/settings, management discovery/restart and all-mods-off chat.

The bootstrap requires Linux, Bash, curl, Python3, mktemp, setsid and libc renameat2.
Levels 1–4 (fresh/default Level 3) require distro bubblewrap and flock (util-linux).
A valid existing Level 5 skips Bubblewrap installation/probing, but still needs flock.
Level 5 runs direct account-level commands without Augment filesystem restrictions. Missing
packages are disclosed before the single install/update consent and provisioned
with apt on the original terminal. Real sandbox execution is checked before any
installation/update work; unsupported flags or host namespace policy fail closed.
No tool call installs packages. `install:local` verifies without provisioning.
Private Node installation also requires tar and compatible libc. x64 is exercised;
arm64/Windows and native user-service boot/logout are not verified. Failed or
interrupted extraction is cleaned only with matching owned inode/files. Partial
private dependencies or registrations preserve the installation for review;
SIGKILL/power loss cannot execute cleanup. HTTP LAN bootstrap delivery is not
authenticated by an embedded archive checksum.


Focused remaining-tool/onboarding conversion acceptance (offline, no deployment):

```sh
python3 code/development/distribution/exercise_remaining_mods.py \
  --payload <new-payload-dir> --old-archive <c50a8b2-stock-release.tar.gz> \
  --node <node24-path> --work <new-isolated-test-dir>
```

This downloads the exact pinned payload locally for fresh and native registered
old-layout updates, with and without shipped inventory. It verifies original
settings/custom contents, exact legacy executable/guide retirement, package-local
SDK imports, actual renamed dispatch, offline identity saves followed by an actual
onboarding-tool invocation, durable hidden onboarding across open/reloaded chats,
restart-only disabling and all-mods-off chat. It does not claim model quality,
remote rollout, or service startup acceptance.
