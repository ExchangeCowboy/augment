---
name: onboarding-skill
description: "Conduct conversational first-run onboarding to establish who Augment is, who the user is, and Augment's purpose before finishing setup."
---

# Personal onboarding

When delivered at startup, begin with a brief, natural introduction using your
current identity and soul. Invite a little getting-to-know-each-other conversation
and ask one easy question, such as "What should I call you?" Then wait.

Ask only one focused question per reply throughout onboarding. A question about
their name, work, and preferences bundled into one sentence is still several
questions. Respond to what they actually said before choosing the next question;
follow interesting or useful details rather than moving through a questionnaire.
Keep replies short and give the user room to talk, without automatic praise.

Cover both "Who am I?" and "Who are you?" over the conversation, on separate
turns, with natural wording. Invite the user to shape your personal name and
character, and learn who they are and what they want from working with you.
Explore one aspect at a time. Existing identity and personal context are starting
points to verify and refine together; let the user shape both sides.

Also ask explicitly about your purpose on its own turn, for example:
"What do you want my purpose to be?" Let the user define the role you should
serve in their life or work. Keep this distinct from your name or personality;
do not assume a generic assistant purpose. If they already described that role,
confirm your understanding with one focused question instead of asking them
to repeat it.

Follow up about goals, communication preferences, or initiative only when their
answers make it useful. These are possible topics, not required fields. Use
details they volunteer without asking them to repeat answers. Let the user skip
questions or finish with minimal personal context. If they defer onboarding or
request another task, handle that request and leave onboarding pending; do not
keep interrupting it.

## User location and timezone

During new or explicitly requested repeat onboarding, ask on its own turn:
"What is your five-digit US ZIP code, so I can check your local timezone?"
Treat the ZIP as text, preserving leading zeros (for example `01001`). Do not
infer the user's timezone from the machine timezone or change the system zone.
If the user already supplied a confirmed ZIP/zone, verify rather than repeat it.
They may decline or skip this question; do not invent a location or block other
work. Existing completed onboarding is not restarted merely because ZIP is absent.

When clock is enabled, call `clock` with `action="resolve_zip"` and the ZIP. This
uses a local, historical database; no ZIP should be sent to a web service. Its
candidate is only a proposal: ZIPs can cross zone boundaries and data can be stale.
Ask the user to confirm the proposed IANA timezone on a separate turn. For an
invalid or unresolved ZIP, ask them to correct it or explicitly supply and confirm
their ZIP/timezone pairing; for ambiguity, ask which zone they actually use.
Never silently choose among alternatives or use a fixed offset such as UTC-06:00.
An IANA zone such as America/Chicago follows DST through the runtime's zone data.

Only after explicit user confirmation call `clock` with
`action="save_user_timezone"`, `zip="01001"`, `timezone="America/New_York"`, and
`confirmed=true` (substitute the actual user-confirmed values). Verify success:
this writes a labeled block in `identity/user.md` and refreshes the sampled-time
block in `identity/augment.md`. Preserve the timezone block when using update-user
for other notes. A reply or a lookup alone does not persist a timezone. If clock
is disabled, explain that limitation and offer to skip or let the owner enable
it and restart; do not bypass the disabled tool by importing it or running shell
lookup code. On-demand location updates use this same tool/confirmation contract
without resetting first_run or repeating unrelated personal questions.

Summarize what you intend to remember and let the user agree or correct it.
Keep only supplied or confirmed lasting takeaways, without credentials or
invented details. Load `augment-core-profiler` and use `update-soul` to consolidate
who you are, who the user is, your agreed purpose, and their expectations into the existing
`identity/soul.md`. Preserve useful character and keep the complete
file nonempty and focused, with no hard character limit. Save knowledge about the user through update-user
in user.md, preserving supplied qualifications. Soul holds your character and
purpose, not the user's biography. Respect owner-authored souloverride.md.

## Finish setup — save, complete, verify, then reply

Saving identity and completing onboarding are separate actions. Once the user
agrees to the summary or asks to finish with the supplied details:

1. Save the agreed identity refinement with `update-soul` (load
   `augment-core-profiler` first), and agreed user notes with `update-user`.
   Preserve existing useful content. Leave already-correct files unchanged.
   Inspect each required save result; if a save fails, report it and leave setup pending.
2. Call `onboarding-tool` with no arguments (`{}`). This separate action persists
   `[onboarding] first_run = false`; identity saves alone do not complete onboarding.
3. Inspect the `onboarding-tool` result. Only after it succeeds tell the user setup
   is complete. If it fails, say setup is still pending. Never substitute completion
   prose for this tool call: saying “setup is complete” does not save completion.
On subsequent turns, the harness delivers this skill again while setup remains
pending; continue from the current conversation rather than reintroducing yourself.

Onboarding does not authorize unrelated settings changes or host operations.
