# Accepted-build pipeline

GitHub `ExchangeCowboy/augment`, branch `main`, is the authoritative development history. Use a durable ordinary checkout tracking that branch. Historical private development source is reference material, not a second development head; never merge excluded private ancestry into public main. Reconcile the global ledger before allocating; reservations through Build29 are retained, including withheld candidates.

1. Make fast source edits and selected focused checks locally. Before publication review the actual changes and choose affected tests/integrations; record results and unchanged evidence that can be reused. Do not repeat unrelated broad matrices.
2. Review actual staged/outgoing blobs and metadata contextually for private information. Commit runtime/default/packaging inputs first with approved public attribution.
3. Reserve and separately commit the next global build using `build_identity.py`; generate stock runtime using `npm run install:local`. The packager excludes runtime state and validates generated/source parity.
4. Package once with `build-release.py --output NEW_DIRECTORY --ledger design/build-ledger.json --build NUMBER`. Its ordinary content gate scans every staged file including dependencies before archiving. Machine paths, private-key/token shapes, local native outputs and state paths refuse packaging. A dependency match is explainable only by exact bytes from its public lock-SRI-verified npm tarball. Findings show paths/categories, not matched values. Review the resulting `package-content-review.json` and archive contextually; screening is not complete privacy detection.
5. Exercise affected behavior from that archive. Write a local review JSON outside the public tree containing `archiveSha256`, `build`, `selectedChecks` (each with `name`, `passed: true`, `evidence`), `reusedEvidence` (list), `privacyReviewed: true` and public Markdown `notes`. Set true only after actual checks/contextual review. Keep operational evidence private.
6. Prepare/promote the same archive, never a repackaged replacement:

```sh
python3 code/development/distribution/promote.py \
  --archive PACKAGE_DIRECTORY/release.tar.gz \
  --review LOCAL_REVIEW.json --output NEW_PAYLOAD_DIRECTORY \
  --base-url https://github.com/ExchangeCowboy/augment/releases/download/v1-build-NUMBER \
  --publish --commit EXACT_COMMITTED_SOURCE_SHA
```

Supply a scoped `GITHUB_TOKEN` only inside the publishing consumer process. It is not stored by this helper. The exact source commit must already exist on GitHub. Review outgoing commits before pushing. Promotion creates a draft prerelease and verifies the exact uploaded assets before making it visible, then reads release/tag and full anonymous downloads back. On partial failure reconcile the draft/assets rather than rebuilding, replacing bytes or reusing a number. Existing differing release notes/assets are refused.

7. Update the public entry point's pinned build URL after the release exists; review/commit/push that small pointer update. Prepare the LAN payload with existing `prepare.py` from the same archive and refresh the existing download service. Verify served bytes. Deliver completed builds through the native customer installer, which retains its own safeguards; fast source iterations need not each be delivered.

Every accepted distributed build gets patch notes. Backfill supported history in [CHANGELOG.md](../CHANGELOG.md); withheld/superseded local candidates are not retroactively GitHub releases. Do not infer unsupported fixes or model/platform acceptance. Recovery redesign and authenticity review are deferred separately; this pipeline does not change existing updater/recovery/download mechanisms.
