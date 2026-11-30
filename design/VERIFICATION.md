# Checks and releases

Use the smallest useful real checks for changed behavior and affected integrations. Keep useful tests; select them before publication, not by copying the previous release's command list. Record what changed, selected checks and actual outcomes, known issues and applicable unchanged evidence. Full suites/typechecking/demo and installer matrices are available when affected boundaries justify them, not automatic gates on every Linux preview.

Development source iterations need not allocate a build. Each accepted distributable build is published as a GitHub Linux preview with patch notes and the exact tested archive. Failed candidates retain their reservations but are not released. Workflow-only edits wait for the next code delivery.

## Every publication

- Commit reviewed source inputs, reserve the next global build and build once. Ordinary packaging runs the package-content gate over the actual runtime and dependencies before producing an archive.
- Review outgoing history, full changed blobs, commit metadata, notes and actual package contents contextually for private information. Automated screening does not replace this review.
- Verify the exact archive's manifest, inventory and identity. Exercise affected packaged behavior once. Record checks that passed and unchanged evidence reused in the local promotion review.
- Promote that archive with `distribution/promote.py`, never rebuild between acceptance and upload. It refuses mismatched hashes, failed/missing check selections, missing privacy approval or patch notes; creates a draft Linux preview, verifies uploaded sizes/digests, publishes, then downloads assets anonymously for full-byte readback.
- Refresh the LAN installer from the same accepted archive. Deliver through the customer installer, not a code-copy shortcut. The installer owns admission/refusal and service handling; never kill an owner session to force delivery.
- On disposable development guests read installation receipts/build stamps only; Tim owns feature, model and actual-client acceptance. No remote feature/startup/model/browser tests, guest backups, snapshots or state inventories.
- Keep one handoff with source/build/package/URLs, selected tests and results, privacy scope, destination receipts and actual blockers. Parent review inspects evidence and discrepancies instead of repeating unchanged suites.

See [PIPELINE.md](PIPELINE.md) for commands. The manual GitHub Actions workflow remains an optional broader check, not a publisher. Offline checks never establish live-model quality, untested platforms or real service boot/logout behavior. Keep generated results and private operational records out of Git.
