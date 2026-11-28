# Clock and user timezone

Implemented locally in the clock phase. No remote deployment is included.
The single-root layout is deployed and independently accepted (2026-11-17);
older handoff entries describing pending layout deployment are historical.

## Module and settings

`mods/clock/mod.toml` declares the exact `AugmentVersion = "1.0"` package and
enables only its Tools component. `mods/clock/tools/clock/tool.json` is inert tool
metadata; its lazy executable is `mods/clock/tools/clock/clock.ts`. The shipped
package is the sole mod that seeds enabled for existing-install compatibility.
Discovery creates only missing `config/clock.toml`:

```toml
enabled = true
refresh_on_new = true
```

Existing settings are not reset. Setup leaves unchanged tool TOML byte-for-byte;
changing a switch retains its other parsed values. Legacy `[tools]` switches
follow installed tool folder names rather than a second hardcoded capability list.
A disabled clock tool, a legacy main `[tools].clock = false`, or a disabled clock
package prevents clock execution; disabled package code and generic lifecycle hooks
are not imported. ZIP data loads lazily only when resolving a ZIP.

## Sampled time

After provider readiness, before loading launch personality, both CLI transports
sample the actual host clock. `Intl.DateTimeFormat().resolvedOptions().timeZone`
detects the machine timezone. Local calendar/time and offset are formatted for
that zone, not serialized as a UTC timestamp. Milliseconds since epoch accompany
the result as instant evidence. The detected machine zone is never replaced by
the owner's zone and the operating-system timezone is never changed.

Successful clock actions refresh one marked block in `identity/augment.md`.
It explicitly says **Sampled time (not a ticking clock)** and labels machine-local
time and timezone. With a confirmed user zone it also labels user-local time and
zone, even if equal; different zones therefore always remain distinguishable.
Both are formatted from the same instant using runtime IANA/DST rules.
Before a user zone is confirmed it is labeled unknown, not inferred from the host.
The model receives this identity through the normal personality refresh.

Generic mod `onNewSession` lifecycle dispatch refreshes console, avatar-stdio and
WebUI new-session paths when
`refresh_on_new = true` (default). False leaves the sample untouched until the
next launch or explicit clock call. No timer, daemon, polling, inference request
or claim of a continuously advancing clock is added. Help/setup/dream do not
launch a chat; a failed provider prerequisite does not write identity.

Both `/new` paths save the existing conversation and complete the fallible clock
refresh before allocating or switching the session. A marker failure therefore
preserves the existing session/history and identity bytes, without a new transcript.
Console reports the failure and can continue in the existing conversation;
avatar-stdio reports it and exits nonzero, saving only under the existing session.

Replacement preserves all bytes outside its owned markers, including BOM,
CRLF, suffix text and absent final newline. New blocks append without trimming
existing content. Duplicate/incomplete markers fail visibly without overwriting
identity. Writes stage a private temporary file, recheck the original text and
rename; this is a bounded edit-race check, not filesystem isolation.

## ZIP confirmation and persistence contract

`clock {}` or `action="sample"` returns a fresh reading.
`clock {action:"resolve_zip",zip:"01001"}` proposes a zone using an offline
US ZIP database. ZIP must be exactly five decimal digits **as text**; leading
zeros are retained. Invalid format fails and requests correction. A well-formed
but missing ZIP returns no candidates and requests clarification.

The pinned dependency is `zipcode-to-timezone@0.0.9` (MIT), whose package includes
`zipcodes.json`. Its README attributes the data to
<https://sourceforge.net/projects/zip2timezone/files/>. This is historical data,
not a current postal authority or a polygon-level ambiguity detector. The module
maps each known ZIP to one IANA proposal. Because ZIPs may span boundaries and the
data may be stale, **every proposal requires explicit user confirmation**, not
only known boundary cases. No owner ZIP is transmitted to a lookup service.
Runtime timezone/DST rules come from Node/ICU, not the historical ZIP dataset.

After the user confirms the actual pairing, call:

```json
{"action":"save_user_timezone","zip":"01001","timezone":"America/New_York","confirmed":true}
```

This requires a valid five-digit ZIP string, a runtime-recognized IANA zone, and
`confirmed: true`. Explicitly confirmed corrections/manual zones are permitted
when the historical proposal is ambiguous or unresolved. The tool does not
pretend to verify the user's speech: the model must obtain real confirmation
before setting the flag. Fixed UTC-offset strings are rejected. The schema-2 memory build stores
`[user_timezone]` in `config/augment.toml`: `zip` is text, `timezone` is an IANA
zone, `confirmed = true`. No default location is seeded. Identity prose and
`memory/mainmemory.db` are independent: rewriting user.md or resetting memory
cannot erase the saved setting.

Clock has a narrow validated writer for only that table at its fixed destination;
it cannot change access/provider/other config values. Parsed unrelated fields
survive, including quoted/indented TOML. General config writes remain denied at
access levels 2/3. Explicit grants, exclusions and symlink rejection still apply.
An exact old confirmed profile block is relocated transactionally only when the
selected access policy permits removing it, preserving all other profile bytes;
malformed/conflicting blocks refuse without overwrite. The default level 3 allows
this relocation; restrictive policies can require owner adjustment. No generic
config-write capability is exposed. The config/profile relocation recovers handled
I/O failures, not a process crash. Sample refresh is separate: if it fails after
save, report the error and retry the sample.

Owner-invoked `/onboarding` uses the internal `app/prompts/onboarding.md` guide,
not the retired public onboarding skill/tool. It asks ZIP and confirmation on
separate turns, permits skipping and handles Clock disabled. An optional validated
`user_timezone` field in the reviewed soul/user proposal saves only with the
separate owner `/onboarding confirm`; without that field an existing config zone
survives unchanged. No mod is required for this owner command. Stale timezone
edits cause refusal; later I/O failure restores handled writes. Missing ZIP never
restarts completed onboarding. On-demand Clock saves still require confirmation.
Ordinary `update-user` need not carry a timezone block: the setting is separate.

## Verification

Automated tests exercise source startup and both `/new` transports offline,
including completed DemoProvider turns followed by corrupted clock markers,
visible failure, preserved session/transcript identity and safe continuation/exit;
new-chat true/false, disabled import sentinel, real clock dispatch, single-block
replacement and unrelated UTF-8/CRLF preservation, different zones and winter/
summer DST, invalid/unresolved/leading-zero ZIP and confirmation overrides,
setup/discovery/install preservation and stock-only onboarding upgrades.
A separate isolated-root packaged check exercises the installed real handler and
its app-owned offline dependency. No live inference, paid APIs or system timezone
changes are needed. Execution logs, pre-change SHA-256 snapshot, restore
instructions and changed-file manifest are in the clock backup directory named
in HANDOFF.md.
