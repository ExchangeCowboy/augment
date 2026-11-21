# Internal Linux download distribution

`bootstrap.sh` downloads the pinned immutable Linux archive, verifies SHA256,
asks for a new destination (default `~/augment`), and starts the native installer.
Existing files, directories and dangling symlinks are refused. Parent must exist.
Download the script to a private temporary file before running it with bash, so
terminal stdin remains available. No additional alpha approval step is used.

`serve.py` exposes only `/bootstrap.sh` and
`/augment-linux-0.12.0-alpha-917763f2e4be6285.tar.gz` over GET/HEAD.
No listing, arbitrary file, query, decoded path or repository exposure.

Extraction accepts bounded regular files/directories only. Private same-filesystem
staging is atomically published with Linux renameat2 NOREPLACE. A root-inode/file
hash inventory identifies this invocation's fresh installation. Failed or cancelled
setup removes that owned tree only when no added/externally changed files are found.
Completed setup is marked after login/service setup, before chat; later chat errors
keep the installation. Existing extracted installations are never auto-deleted.
INT/TERM traps handle ordinary interruption; SIGKILL/power loss cannot run cleanup.
An interrupted/ambiguous owned-service operation preserves the destination for review.

Native setup asks URL first for HTTP providers, discovers `/models`, offers exact
IDs by number, and falls back to a manual ID. Both setup and runtime support private
LAN HTTP IPs and conventional private hostnames; HTTPS certificate checks are unchanged.

Run from workspace root:

```sh
python3 code/development/distribution/test_distribution.py
python3 code/development/distribution/acceptance.py
```

The optional acceptance helper uses a configured download endpoint and an isolated
offline LAN model fixture. Source URLs are examples: configure the intended server
before use. The example systemd unit binds loopback until explicitly configured.
Service-manager commands in fixtures are seams, not real host-service tests.
Source/deployed paths, hashes and rollback: [design contract](../../../design/WEB01-DISTRIBUTION.md).
Machine-specific historical evidence is retained locally, not published as source.

The bootstrap requires Linux, Bash, curl, Python3 and libc renameat2. The runtime
requires Node>=24/npm; ordinary missing-dependency approval is retained. Native
platform dependencies are packaged for this Linux build. No reboot/real inference
or real optional Augment service boot/logout acceptance is implied.
