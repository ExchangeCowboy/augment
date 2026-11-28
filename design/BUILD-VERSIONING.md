# Build identity

`design/build-ledger.json` preserves the globally increasing build reservations, including withheld builds. Never reuse a number for changed inputs. Historical source hashes may refer to private development commits, which are intentionally not in public history.

Commit runtime, defaults, dependencies and packaging inputs before reserving the next unused build:

```sh
python3 code/development/build_identity.py --workspace . --ledger design/build-ledger.json --build NEXT --reserve
```

Replace NEXT with the next unused integer. Repeat packaging of identical inputs reuses its reservation. Changed inputs must receive the next number. Commit the reservation separately.

Build from an isolated stock workspace using `install-local.ts`, then `build-release.py --workspace WORKSPACE --output NEW_DIRECTORY --ledger design/build-ledger.json --build NUMBER`. The packager validates canonical inputs, generated/runtime parity, defaults and dependency locks. It emits a persisted build stamp, a source manifest, an installed ownership manifest and an archive SHA256.

Installed `augment --version`, help, startup and owner `/version` read the same local stamp without consulting Git. Source runs display Source/dev and an unassigned build; malformed or missing installed stamps display an unknown build. A stamp records provenance, not attestation of owner-modified code.

The initial Build 1 branding correction is retained as historical metadata, not general permission to amend reservations. Public release verification is separate from development delivery. See [VERIFICATION.md](VERIFICATION.md).
