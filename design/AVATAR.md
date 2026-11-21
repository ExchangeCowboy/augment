# Augment pattern

## Choose a voice mode

Right-click the B tray icon → **Voice mode**:

- **Local voice + Augment** preserves Whisper/Kokoro and the existing streaming
  replies through Augment's configured provider. This is the shipped default.
- **OpenAI GPT-Live + Augment** uses gpt-live-1 for live conversation and delegates
  tools, remembered facts and substantial work to the same Augment backend. It
  does not replace Augment's model, skills, tools or memories.

Use **GPT-Live settings…** for a project API key. It is stored with Windows
safeStorage encryption under augment/app/runtime/gpt-live-key.bin, tied to the avatar
profile. The key stays out of models, transcripts and logs. Alternatively use the
environment variable named by live_api_key_env (default OPENAI_API_KEY).
The dialog also asks the owner to confirm the API-credit and Auto Recharge setup;
this is an acknowledgment, not a programmatic billing-account verification.

The owner activated subscription API credits and showed no paid API billing plan.
GPT-Live consumes API credits; delegated Augment tasks still use his configured
Codex subscription. No purchase/recharge API, automatic reconnect or billable
provider fallback is implemented. Purchased account credits, if added separately,
could still be consumed by the platform. Credit exhaustion stops the cloud voice.

Say the wake phrase to start a cloud session. Dismissal closes it and returns to
local wake-only listening. Switching modes also dismisses the current session.
live_max_session_seconds defaults to 600 (10 minutes), then closes the session;
wake again to start another. Active Live sessions are billed by duration, including
quiet time. No cloud audio is sent while dismissed. Initial connection buffers
up to three seconds; a failed/slow connection stops rather than silently losing
audio or switching providers. Backend actions already dispatched may finish.

The pattern stays minimal in either mode. Errors/status remain in the tray tooltip.
live_voice defaults to marin; the frontend prompt can be customized by adding
augment/app/avatar/live-voice.md.
Live spoken transcripts use fresh avatar-live-* history files; audio isn't saved
by normal use and server session recording is disabled (store=false).

Verification includes mocked Live protocol/bridge tests, the existing local UI
checks, secure settings-window checks, and a real 20-second API session with
synthetic audio plus a harmless fake backend. That session produced audio and one
delegation without API errors. It does not establish real-room latency/accuracy.
See testing/results/avatar/live-smoke-results.json. Full pre-change snapshot and
restore: testing/work/self-development-backups/20261102-optional-cloud-voice/RESTORE.md.

## Local pattern and voice

Implemented November 2, 2026. Augment appears as an ethereal smoke presence: cyan
and silver wisps with violet highlights and rare, fast-moving gold wisps.
The face has been replaced with procedural strands and vapor in a rotating 3D
field, projected onto a lightweight canvas. No additional inference model is used.
Idle motion drifts slowly; listening gathers the wisps; thinking changes their
flow. Actual speech waveform energy drives the light and expansion, using the
same Web Audio graph as playback. Hidden windows pause drawing; reduced-motion
preferences slow the drift. The strands loosely trace a augment chess piece, with
extra vapor outside the silhouette. Gold highlights travel roughly ten times
faster than the main flow. A feathered shadow provides contrast on bright desktops.
The pattern fills the transparent window: no title bar, logo, captions, text box,
instructions or buttons. Diagnostics appear in the tray tooltip.

Run `augment voice` (`augment avatar` remains an alias). The compact 320 × 320 logical-pixel window is centered at
80% across and 20% down the primary display's usable area. Its two horizontal
edges separate vertically to reveal the window; dismiss reverses this animation.
Drag the pattern to reposition it during a run. Escape dismisses it;
right-click the system tray icon and choose **Close Augment** to quit entirely.
No startup task is installed.
Say **You are dismissed** or **Dismissed** by itself to fold the window and stop
speech, leaving wake listening enabled. Set `dismiss_phrases` in
`augment/config/avatar.toml` to a list of phrases and restart to change it. The older
single `dismiss_phrase` setting is still read when the list is absent.
Matching ignores capitalization and punctuation, but
requires the complete utterance (optionally preceded by the wake phrase).
It works during conversation and after the follow-up timer expires. The phrase
is handled locally without sending it to GPT; it does not cancel dispatched tools.
After dismissal only the configured wake phrase reveals him again. Late playback,
transcripts and replies cannot reopen him; unsent queued messages are discarded.
Tray clicks and launching a second instance do not reveal a dismissed window.

## Conversation

Say **Hey Augment**, then your question. After a reply, he accepts follow-up speech
for 20 seconds before returning to wake-only listening. Dismiss stops playback,
discards pending recognition and returns immediately to wake-only listening.
The microphone remains on to detect the wake phrase. Phrase-biased Vosk decoding
proposes a completed wake utterance; unrestricted Whisper independently verifies that it begins
with the configured wake phrase before revealing Augment or sending a question.
Wake listening now finalizes and clears the preceding utterance after a short
pause (wake_silence_ms, default 300 ms), instead of relying only on Vosk's longer
endpoint. This keeps previous conversation from becoming a prefix before Hey
Augment. The setting is independent of the 450 ms active-conversation pause.
Ordinary speech and partial recognition cannot wake him. This confirmation adds
some wake latency; recognition still depends on the room and microphone.

The UI requests Chromium echo cancellation, noise suppression and gain control.
Microphone capture continues during playback. Sustained detected speech stops
queued voice audio and records the interruption for recognition. This implements
barge-in; performance with the owner's real speakers, room and mic still needs
confirmation. Echo cancellation being enabled is not proof of acoustic quality.
Already-dispatched Augment tools are not cancelled or rolled back by barge-in.
An interruption during a model/tool turn queues the next message sequentially.

Replies stream into speech as complete sentences arrive; long plain clauses can
start at a word boundary around 180 characters. The final reply only supplies the
unspoken remainder. Code/links wait for complete text cleanup. One synthesis chunk
is in flight at a time, avoiding worker queue overflow. Dismissal, interruption,
provider failure or a changed already-queued prefix stops the rest of that reply.
Tool activity/JSON is never voiced. Streamed words precede full reply validation
and cannot be taken back if generation later fails; final tools/history remain
validated. Memory clarification guards suppress previews. Incoming speech still
waits for the end-of-turn pause before becoming an actionable request.

Streaming reduces waiting for a complete answer, not the delay before GPT's first
words. A synthetic local-worker check produced the first audio in 70 ms after
receiving the first sentence; this excludes GPT, endpoint detection and playback.
See testing/results/avatar/stream-audio-results.json.

Augment's existing configured provider, personality, memory, skill prerequisites,
tools and transcript storage are reused through private JSONL child-process pipes.
Every launch creates a fresh conversation; no automatic transcript replay.
The owner's installation continues using Codex/ChatGPT and gpt-6-astra. No voice
API, API-key fallback, recurring API charge, or separate OAuth client was added.

## Local speech

- Whisper large-v3-turbo (Transformers/PyTorch) transcribes after speech ends.
- Kokoro generates speech on the GPU, using am_michael initially. The worker's
  phoneme timing remains in its transport; the smoke responds to audio energy.
  Startup warms speech inference before voice-ready. Long sentences are split
  into at most 180-character word-preserving chunks (an individual longer word
  remains intact); each generated audio result is sent immediately. GPU locking
  ends between results so recognition can run between synthesis chunks.
- Vosk small English proposes wake candidates on the CPU; Whisper verifies them.
- WebRTC VAD gates utterances and interruptions. The window uses Electron.

On the owner's RTX 5080: one 4.6-second generated sample took 1.05 seconds to
synthesize and 0.22 seconds to transcribe, with the expected words. This is one
warm-model synthetic sample, not end-to-end conversation latency or a quality
comparison. GPT response time is additional. Real microphone recognition and
speakerphone echo/interruption behavior are not verified by that sample.

The conversational end-of-turn pause is now 450 ms (previously 750 ms), including
the owner's current setting. Increase silence_ms if natural pauses get cut off.
November 2 warm-model benchmarks (three runs, median time to first audio) measured
short speech at 47 ms before / 39 ms after, and a long sentence at 140 / 78 ms.
These are synthesis-only samples. Recent actual avatar GPT calls took 3.50 and
4.45 seconds, dominating the wait; no GPT model was changed for this optimization.
Results: testing/results/avatar/voice-latency-results.json.

Settings are in `augment/config/avatar.toml`: wake phrase, voice, speed, recognition
model, CUDA/CPU device, placement, size, VAD threshold, interruption delay and
follow-up interval. Existing settings are never overwritten; restart to apply.
Wake phrases currently use English words in Vosk's vocabulary; arbitrary names
may need a different wake engine or vocabulary work. Language defaults to English.

Python 3.12 and NVIDIA CUDA 13.0 PyTorch wheels are used. The installed driver
supports this configuration. Setup is explicit:

```powershell
powershell -File augment/app/avatar/setup.ps1 -DataDirectory "$PWD/data"
```

Pass `-Python C:/path/to/python.exe` if the existing bundled Python is unavailable.
The Python environment lives under `augment/app/runtime/avatar`, Electron's profile under
`augment/app/runtime/avatar-electron`, and model downloads under `data/models/avatar`.
They survive installation refreshes. Setup downloads dependencies and model files;
speech inference is local. Audio stays in memory and is not saved by normal use.
Recognized text is sent to Augment and saved under the existing transcript policy.
Model libraries can check for/download assets from their upstream hosts.

## Verification and recovery

`augment voice --demo` previews the UI without a microphone or model connection.
Standard tests include a fake-provider bridge test with real harmless tool execution,
session saving/reset and input validation. Python state tests are in
`code/development/tests/avatar_voice_test.py`; run with the speech environment.
Playwright UI checks use a fake mic and muted playback, including AEC constraint
confirmation and clearing scheduled audio. Synthetic speech checks cover
actual wake recognition, transcription, and interruption without using a real mic.
Results/samples live in `testing/results/avatar/`; UI scratch checks/screenshots are
in `testing/work/avatar-tooling/` and are not runtime code.

Backups and direct restore instructions:
`testing/work/self-development-backups/20261102-augment-pattern/RESTORE.md`.
The local installer retains the previous installed product. Personal settings,
instructions and memories are preserved. No publication or license choice is made.
