# Internal Linux downloads

The optional development download server and pinned bootstrap live under `code/development/distribution/`. These are separate from Augment's own WebUI and do not install an agent on the download server.

Configure the server bind and bootstrap URL for the intended network. Source examples use synthetic addresses, not an operating deployment. Download the bootstrap to a private temporary file before running it so terminal setup retains stdin. The bootstrap checks the pinned archive hash and refuses existing destinations.

The normal product installer is `code/install.sh` / `code/app/install.ts`. See [INSTALLATION.md](../INSTALLATION.md) for the supported handoff and setup choices. Numbered releases use the release checklist; this helper is not an automatic release publisher.
