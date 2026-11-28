# Memory and dreaming

Accepted October 30, 2026. Implementation and verification are authorized.

## Contract

Factual precedence: active context > memory.md > today.db > memory.db >
corememory.db > optional Hermes state.db. Interpret actual contradictions with
judgment; recency alone does not turn a hypothetical into a correction.
Harness and owner-only souloverride.md govern behavior, not factual precedence.
Every decision receives harness, soul, override, user profile and compact memory.
Soul is self-authored and nonempty, has no hard character limit, and changes when the agent judges
his approach is falling short. Successful behavior requires no personality edit.
The purpose is to become more useful to this particular user, without prescribing
a generic role. Current tools establish capabilities; historical access does not.

## Implementation sequence

1. Preserve existing work and make verified backups. Migrate memories.sqlite to
   memory.db without deleting the original. Preserve everyday configuration and
   skills; explicitly upgrade the affected guidance with recovery copies.
2. Capture new session entries in today.db. Search recent experience first,
   operating knowledge when useful, core history for deeper recall, and optional
   read-only Hermes state.db last. Never bulk-promote the legacy archive.
3. Add user.md and souloverride.md. Dedicated profile edits; override has no
   agent write API and is excluded from apply_patch. Shell access remains host
   access, not a sandbox; harness explicitly forbids bypassing this boundary.
4. Dream over a fixed, bounded batch of daily experience with tools limited to
   operating-memory lookup. Validate quoted evidence and proposed changes,
   retain reasons and source references, and commit reconciled memories.
5. Preserve dream input, plan, prior file versions, progress and report. Apply
   recoverably, detect newer file/memory edits, then archive processed experience
   and clear only that batch from today.db. New arrivals remain for a later dream.
6. Implement /dream, /dream <id>, standalone dream command, nightly scheduling,
   and morning reports. Reconsideration uses archived input and current context;
   it never replays actions or imports old capabilities.
7. Verify with fake providers and temporary data, run test/check/demo and fresh
   startup, then stop Augment if running and refresh the local installation.

## Recovery and acceptance

Failures must retain unprocessed daily input. Applied plans are resumable without
duplicate memories. Competing dreams cannot publish concurrently. Existing
memory retirements must not be revived by replay. Override conflicts identify
the blocking text and recommend an owner edit plus the exact dream retry command.
Nightly work never scans corememory.db or state.db for new material.
today.db is emptied by committed batch deletion rather than unlinking an open
database; this preserves concurrent writers and gives the same fresh daily queue.
Original timestamps and source identifiers remain available after archival.
Tests must cover precedence guidance, daily capture/search, archival, interrupted
publication, concurrent arrivals, replay, disabled tools, profile validation,
override preservation, and optional legacy schema handling.

## Status

Implemented and verified October 30, 2026. All 149 tests pass, including 13
focused dream/migration tests and a fake-provider standalone CLI run. Type
checking, source/installed offline demos and fresh installed startup pass.
The local installation is refreshed. The Windows nightly task is registered
for 03:00 Central, starting October 31, while the owner is logged in.
No live model dream has been run; model judgment remains to be assessed in use.
See [HANDOFF.md](HANDOFF.md) for recovery and preserved data.
